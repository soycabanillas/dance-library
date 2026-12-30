// Two persistent job queues (ADD-4, SHR-4):
// - network: yt-dlp work, one at a time, spaced out so sites don't block us;
// - process: ffmpeg work, one at a time.
// Jobs survive restarts (running → queued at start). Pause/resume per queue and per job; retry on error.
import type { AppContext } from '../context.ts';
import { errorMessage, notFound, badRequest } from '../errors.ts';
import type { Job, JobStatus, QueueState } from '../../shared/types.ts';

export type QueueName = 'network' | 'process';

export interface JobRow {
  id: number;
  queue: QueueName;
  type: string;
  video_id: string | null;
  payload: string;
  status: JobStatus;
  progress: number;
  attempts: number;
  result: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
}

export interface JobControl {
  signal: AbortSignal;
  progress(fraction: number): void;
  payload<T>(): T;
}

export type JobHandler = (job: JobRow, ctl: JobControl) => Promise<string | void>;

/**
 * Per-site rules for network jobs (phase 2, COL-10): which site a job talks to, whether that site is stopped
 * (its jobs are paused instead of run), extra spacing after a job of that site, and an error observer.
 */
export interface JobPolicy {
  siteOf(job: JobRow): string | null;
  isStopped(site: string): boolean;
  spacingAfterMs(site: string): number;
  onError(job: JobRow, site: string | null, message: string): void;
}

/** `jobs.error` of jobs paused because their site was stopped; Resume puts them back in the queue. */
export const stoppedMarker = (site: string) => `stopped:${site}`;

interface Registered {
  queue: QueueName;
  handler: JobHandler;
  onError?: (job: JobRow, message: string) => void;
}

const QUEUES: QueueName[] = ['network', 'process'];

export function createQueueService(ctx: AppContext) {
  const handlers = new Map<string, Registered>();
  const running = new Map<QueueName, { jobId: number; abort: AbortController } | null>([
    ['network', null],
    ['process', null],
  ]);
  const wakers = new Map<QueueName, () => void>();
  let started = false;
  let stopping = false;
  const loops: Promise<void>[] = [];
  /** Earliest time the next network job may start (download spacing, ADD-4). */
  let nextNetworkAt = 0;
  /** Earliest time the next job of a site may start (COL-10). */
  const nextSiteAt = new Map<string, number>();
  let policy: JobPolicy | null = null;

  const now = () => ctx.adapters.clock.now().toISOString();
  const pausedKey = (q: QueueName) => `queue.${q}.paused` as const;

  function sleep(ms: number, q: QueueName): Promise<void> {
    return new Promise((resolve) => {
      const t = setTimeout(done, ms);
      function done() {
        clearTimeout(t);
        wakers.delete(q);
        resolve();
      }
      wakers.set(q, done);
    });
  }

  /**
   * Oldest runnable job. Jobs of a stopped site are paused on the way (COL-10); jobs of a site that must still
   * wait are passed over for others. Returns the wait (ms) when only waiting jobs are left.
   */
  function nextJob(q: QueueName): { job: JobRow | undefined; waitMs: number } {
    if (!policy || q !== 'network') {
      return {
        job: ctx.db.get<JobRow>(
          "SELECT * FROM jobs WHERE queue = ? AND status = 'queued' ORDER BY id LIMIT 1",
          q,
        ),
        waitMs: 0,
      };
    }
    let waitMs = 0;
    const candidates = ctx.db.all<JobRow>(
      "SELECT * FROM jobs WHERE queue = ? AND status = 'queued' ORDER BY id LIMIT 200",
      q,
    );
    for (const job of candidates) {
      const site = policy.siteOf(job);
      if (site && policy.isStopped(site)) {
        ctx.db.run(
          "UPDATE jobs SET status = 'paused', error = ?, updated_at = ? WHERE id = ? AND status = 'queued'",
          stoppedMarker(site),
          now(),
          job.id,
        );
        continue;
      }
      const at = site ? (nextSiteAt.get(site) ?? 0) : 0;
      if (at > Date.now()) {
        const w = at - Date.now();
        waitMs = waitMs === 0 ? w : Math.min(waitMs, w);
        continue;
      }
      return { job, waitMs: 0 };
    }
    return { job: undefined, waitMs };
  }

  function spacingMs(type: string): number {
    const base = Math.max(0, ctx.services.settings.get('downloadSpacingSeconds')) * 1000;
    if (base === 0) return 0;
    if (type === 'download') return base * (1 + Math.random() * 0.5);
    return Math.min(base, 2000);
  }

  async function runOne(q: QueueName, job: JobRow): Promise<void> {
    const reg = handlers.get(job.type);
    const abort = new AbortController();
    running.set(q, { jobId: job.id, abort });
    ctx.db.run(
      "UPDATE jobs SET status = 'running', attempts = attempts + 1, progress = 0, error = NULL, updated_at = ? WHERE id = ?",
      now(),
      job.id,
    );
    let lastProgressWrite = 0;
    const ctl: JobControl = {
      signal: abort.signal,
      progress(f) {
        const t = Date.now();
        if (t - lastProgressWrite < 250 && f < 1) return;
        lastProgressWrite = t;
        ctx.db.run(
          'UPDATE jobs SET progress = ?, updated_at = ? WHERE id = ?',
          Math.max(0, Math.min(1, f)),
          now(),
          job.id,
        );
      },
      payload<T>() {
        return JSON.parse(job.payload) as T;
      },
    };
    try {
      if (!reg) throw new Error(`No handler for job type ${job.type}`);
      const result = await reg.handler(job, ctl);
      ctx.db.run(
        "UPDATE jobs SET status = 'done', progress = 1, result = ?, updated_at = ?, finished_at = ? WHERE id = ?",
        result ?? null,
        now(),
        now(),
        job.id,
      );
    } catch (e) {
      const current = ctx.db.get<{ status: JobStatus }>(
        'SELECT status FROM jobs WHERE id = ?',
        job.id,
      );
      if (abort.signal.aborted && current?.status === 'paused') {
        // paused by the user while running: leave it paused
      } else if (abort.signal.aborted && stopping) {
        ctx.db.run("UPDATE jobs SET status = 'queued', updated_at = ? WHERE id = ?", now(), job.id);
      } else {
        const message = errorMessage(e);
        ctx.log.warn(
          { jobId: job.id, type: job.type, videoId: job.video_id, err: message },
          'job failed',
        );
        ctx.db.run(
          "UPDATE jobs SET status = 'error', error = ?, updated_at = ? WHERE id = ?",
          message,
          now(),
          job.id,
        );
        try {
          reg?.onError?.(job, message);
          policy?.onError(job, q === 'network' ? policy.siteOf(job) : null, message);
        } catch (err) {
          ctx.log.error({ err: errorMessage(err) }, 'job onError failed');
        }
      }
    } finally {
      running.set(q, null);
      if (q === 'network') {
        nextNetworkAt = Date.now() + spacingMs(job.type);
        const site = policy?.siteOf(job);
        if (site) {
          const extra = policy!.spacingAfterMs(site);
          if (extra > 0) nextSiteAt.set(site, Date.now() + extra);
        }
      }
    }
  }

  async function loop(q: QueueName): Promise<void> {
    while (!stopping) {
      if (ctx.services.settings.get(pausedKey(q))) {
        await sleep(1000, q);
        continue;
      }
      const { job, waitMs } = nextJob(q);
      if (!job) {
        await sleep(waitMs > 0 ? Math.min(waitMs, 2000) : 2000, q);
        continue;
      }
      if (q === 'network' && Date.now() < nextNetworkAt) {
        await sleep(nextNetworkAt - Date.now(), q);
        continue; // re-check pause and pick the next job again
      }
      await runOne(q, job);
    }
  }

  function toJob(r: JobRow & { video_title: string | null }): Job {
    return {
      id: r.id,
      queue: r.queue,
      type: r.type,
      videoId: r.video_id,
      videoTitle: r.video_title,
      status: r.status,
      progress: r.progress,
      attempts: r.attempts,
      error: r.error,
      result: r.result,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  function requireJob(id: number): JobRow {
    const j = ctx.db.get<JobRow>('SELECT * FROM jobs WHERE id = ?', id);
    if (!j) throw notFound('Job');
    return j;
  }

  const service = {
    setPolicy(p: JobPolicy | null): void {
      policy = p;
    },

    /** Puts back in the queue the jobs paused because their site was stopped (COL-10). */
    resumeStopped(site: string): number {
      const n = ctx.db.run(
        "UPDATE jobs SET status = 'queued', error = NULL, updated_at = ? WHERE status = 'paused' AND error = ?",
        now(),
        stoppedMarker(site),
      ).changes;
      nextSiteAt.delete(site);
      service.kick('network');
      return n;
    },

    /** Pauses the waiting jobs of a stopped site (COL-10). */
    pauseSite(site: string): number {
      if (!policy) return 0;
      let n = 0;
      for (const job of ctx.db.all<JobRow>(
        "SELECT * FROM jobs WHERE queue = 'network' AND status = 'queued'",
      )) {
        if (policy.siteOf(job) !== site) continue;
        n += ctx.db.run(
          "UPDATE jobs SET status = 'paused', error = ?, updated_at = ? WHERE id = ? AND status = 'queued'",
          stoppedMarker(site),
          now(),
          job.id,
        ).changes;
      }
      return n;
    },

    register(
      type: string,
      queue: QueueName,
      handler: JobHandler,
      onError?: Registered['onError'],
    ): void {
      handlers.set(type, { queue, handler, ...(onError ? { onError } : {}) });
    },

    enqueue(type: string, videoId: string | null, payload: object = {}): number {
      const reg = handlers.get(type);
      if (!reg) throw new Error(`Unknown job type ${type}`);
      const ts = now();
      const id = ctx.db.run(
        "INSERT INTO jobs (queue, type, video_id, payload, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'queued', ?, ?)",
        reg.queue,
        type,
        videoId,
        JSON.stringify(payload),
        ts,
        ts,
      ).lastInsertRowid;
      service.kick(reg.queue);
      return id;
    },

    kick(q?: QueueName): void {
      for (const name of q ? [q] : QUEUES) wakers.get(name)?.();
    },

    state(opts: { includeDone?: boolean } = {}): QueueState {
      const rows = ctx.db.all<JobRow & { video_title: string | null }>(
        `SELECT j.*, v.title AS video_title FROM jobs j LEFT JOIN videos v ON v.id = j.video_id
         ${opts.includeDone ? '' : "WHERE j.status <> 'done'"}
         ORDER BY CASE j.status WHEN 'running' THEN 0 WHEN 'error' THEN 1 WHEN 'queued' THEN 2 WHEN 'paused' THEN 3 ELSE 4 END, j.id
         LIMIT 500`,
      );
      return {
        jobs: rows.map(toJob),
        paused: {
          network: ctx.services.settings.get('queue.network.paused'),
          process: ctx.services.settings.get('queue.process.paused'),
        },
      };
    },

    errors(): Job[] {
      return ctx.db
        .all<JobRow & { video_title: string | null }>(
          "SELECT j.*, v.title AS video_title FROM jobs j LEFT JOIN videos v ON v.id = j.video_id WHERE j.status = 'error' ORDER BY j.id DESC LIMIT 50",
        )
        .map(toJob);
    },

    pauseQueue(q: QueueName, paused: boolean): void {
      ctx.services.settings.set(pausedKey(q), paused);
      service.kick(q);
    },

    pauseJob(id: number): void {
      const j = requireJob(id);
      if (j.status !== 'queued' && j.status !== 'running')
        throw badRequest('Only waiting or running jobs can be paused');
      ctx.db.run("UPDATE jobs SET status = 'paused', updated_at = ? WHERE id = ?", now(), id);
      const r = running.get(j.queue);
      if (r?.jobId === id) r.abort.abort();
    },

    resumeJob(id: number): void {
      const j = requireJob(id);
      if (j.status !== 'paused') throw badRequest('Job is not paused');
      ctx.db.run("UPDATE jobs SET status = 'queued', updated_at = ? WHERE id = ?", now(), id);
      service.kick(j.queue);
    },

    retry(id: number): void {
      const j = requireJob(id);
      if (j.status !== 'error') throw badRequest('Only failed jobs can be retried');
      ctx.db.run(
        "UPDATE jobs SET status = 'queued', error = NULL, progress = 0, updated_at = ? WHERE id = ?",
        now(),
        id,
      );
      if (j.video_id) {
        const v = ctx.services.videos.get(j.video_id);
        if (v && v.status === 'error') {
          ctx.services.videos.patch(j.video_id, {
            status:
              j.type === 'download'
                ? 'pending'
                : v.kind === 'linked' && !v.has_file
                  ? 'linked'
                  : 'processing',
            error: null,
          });
        }
      }
      if (j.type === 'clip') ctx.services.processing.cutRetried(j);
      service.kick(j.queue);
    },

    clearDone(): number {
      return ctx.db.run("DELETE FROM jobs WHERE status = 'done'").changes;
    },

    /** Cancels waiting/paused jobs for a video (e.g. when it is purged). */
    cancelForVideo(videoId: string): void {
      ctx.db.run(
        "DELETE FROM jobs WHERE video_id = ? AND status IN ('queued', 'paused', 'error')",
        videoId,
      );
    },

    start(): void {
      if (started) return;
      started = true;
      stopping = false;
      ctx.db.run(
        "UPDATE jobs SET status = 'queued', updated_at = ? WHERE status = 'running'",
        now(),
      );
      for (const q of QUEUES) loops.push(loop(q));
    },

    async stop(): Promise<void> {
      if (!started) return;
      stopping = true;
      for (const q of QUEUES) running.get(q)?.abort.abort();
      service.kick();
      await Promise.all(loops.splice(0));
      started = false;
    },

    /** Resolves when no job is waiting or running in un-paused queues (tests). */
    async drain(timeoutMs = 60_000): Promise<void> {
      if (!started) throw new Error('Queue is not running: call start() first');
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const active = QUEUES.filter((q) => !ctx.services.settings.get(pausedKey(q)));
        const pending = active.length
          ? (ctx.db.get<{ n: number }>(
              `SELECT COUNT(*) AS n FROM jobs WHERE status IN ('queued', 'running') AND queue IN (${active.map(() => '?').join(',')})`,
              ...active,
            )?.n ?? 0)
          : 0;
        const busy = QUEUES.some((q) => running.get(q));
        if (pending === 0 && !busy) return;
        if (Date.now() > deadline) throw new Error('Queue did not drain in time');
        service.kick();
        await new Promise((r) => setTimeout(r, 25));
      }
    },
  };
  return service;
}

export type QueueService = ReturnType<typeof createQueueService>;
