// Media work: download → shrink (SHR), thumbnails and previews (THM), link thumbnails (LNK-1), clips (CLP).
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../context.ts';
import { clipTitle, shiftIntoPart, shiftLoopsIntoPart, validateParts } from '../domain/clips.ts';
import {
  autoPreviewWindow,
  autoThumbTimeMs,
  clampPreviewWindow,
  encodePlan,
  frameTimes,
  PREVIEW_MIN_MS,
  type MediaInfo,
} from '../domain/shrink.ts';
import { badRequest, conflict, errorMessage } from '../errors.ts';
import { newVideoId } from '../paths.ts';
import { FILE_NOT_RESTORED, type ClipPart } from '../../shared/types.ts';
import type { SourceSite } from '../../shared/source-url.ts';
import type { JobControl, JobRow } from './queue.ts';
import type { VideoRow } from './video-rows.ts';

export interface TranscodePayload {
  input: string;
  deleteInput: boolean;
}

/** Which pictures a `preview` job makes; without a payload, the preview only. */
export interface PreviewPayload {
  thumb: boolean;
  preview: boolean;
}

export interface ClipPayload {
  parts: ClipPart[];
  /** The video of each part that the cut has begun, in the order of `parts`: a cut that runs again goes on from here. */
  made?: MadePart[];
}

interface MadePart {
  id: string;
  /** It got its file. From then on it's a video like any other, and the cut leaves it alone (CLP-2.3). */
  finished: boolean;
}

const THUMB_SIDE = 640;
const LINK_THUMB_SIDE = 480;
const FRAME_SIDE = 320;

/** The jobs that read or write a video's own file. */
const FILE_JOBS = "'transcode', 'preview', 'clip'";

export function createProcessingService(ctx: AppContext) {
  /**
   * Videos whose file is in use without a job of their own, and by how many: frames taken for a request, and the clips that
   * a cut is making, whose job is the original's and goes with it when that one is deleted for good.
   */
  const inUse = new Map<string, number>();
  /** The part that a cut is making now. */
  const beingCut = new Set<string>();
  async function whileUsing<T>(id: string, work: () => Promise<T>): Promise<T> {
    inUse.set(id, (inUse.get(id) ?? 0) + 1);
    try {
      return await work();
    } finally {
      const others = inUse.get(id)! - 1;
      if (others) inUse.set(id, others);
      else inUse.delete(id);
    }
  }

  const media = () => ctx.adapters.media;
  const videos = () => ctx.services.videos;

  /** The thumbnail being made of each video. The next one of the same video waits, so the last one asked for stays. */
  const thumbs = new Map<string, Promise<void>>();

  /** At `timeMs`, or at the moment the video has, else the automatic one (THM-1.1). */
  async function makeThumb(id: string, timeMs?: number): Promise<void> {
    const before = thumbs.get(id);
    const make = async () => {
      await before?.catch(() => {});
      const was = videos().require(id);
      const at =
        timeMs ??
        (was.thumb_time_ms !== null && was.thumb_time_ms < was.duration_ms!
          ? was.thumb_time_ms
          : autoThumbTimeMs(was.duration_ms!));
      await media().extractFrame(ctx.paths.videoFile(id), at, ctx.paths.thumb(id), THUMB_SIDE);
      const v = videos().require(id);
      videos().patch(id, {
        thumb_version: videos().nextPictureVersion(v.thumb_version),
        thumb_time_ms: Math.round(at),
      });
    };
    const making = make();
    thumbs.set(id, making);
    try {
      await making;
    } finally {
      if (thumbs.get(id) === making) thumbs.delete(id);
    }
  }

  async function makePreview(id: string, startMs: number, durationMs: number): Promise<void> {
    const was = videos().require(id);
    await media().makePreview(ctx.paths.videoFile(id), ctx.paths.preview(id), startMs, durationMs);
    const v = videos().require(id);
    // One chosen meanwhile stays: its own job, which waits, makes it (THM-2.3).
    const same =
      v.preview_start_ms === was.preview_start_ms &&
      v.preview_duration_ms === was.preview_duration_ms;
    videos().patch(id, {
      preview_version: videos().nextPictureVersion(v.preview_version),
      ...(same ? { preview_start_ms: startMs, preview_duration_ms: durationMs } : {}),
    });
  }

  function failVideo(job: JobRow, message: string): void {
    if (!job.video_id) return;
    const v = videos().get(job.video_id);
    if (!v) return;
    if (v.file_missing && v.kind === 'local') {
      // Its page still says so and offers the download (BAK-4.16). The Queue says what went wrong.
      videos().patch(v.id, { status: 'error', error: FILE_NOT_RESTORED });
      // A linked video whose download failed stays a usable link.
    } else if (job.type === 'download' && v.kind === 'linked') {
      videos().patch(v.id, { status: 'linked', error: message });
    } else if (job.type === 'preview' || job.type === 'link-thumb') {
      videos().patch(v.id, { error: message });
    } else {
      videos().patch(v.id, { status: 'error', error: message });
    }
    // The trash left it alone while the shrink ran (BAK-6.3).
    if (job.type === 'transcode') ctx.services.trash.dropGivenUpCopy(v.id);
    // Its older file may be the only one left, and can be restored again (CLP-4.9).
    if ((job.type === 'download' || job.type === 'transcode') && !videos().get(v.id)?.has_file)
      ctx.services.trash.restartDays(v.id);
  }

  /** Deletes a video's work folder. One that can't be deleted, such as a file locked in Finder, fails no job. */
  function clearWork(id: string): void {
    try {
      rmSync(ctx.paths.workDir(id), { recursive: true, force: true });
    } catch (err) {
      ctx.log.warn({ err: errorMessage(err), videoId: id }, 'could not delete the work folder');
    }
  }

  /**
   * Ends a job that failed before 1.10.0 and is tried again, when the video has its file from a newer download (LNK-5.7).
   * An earlier try may have marked the video as an error.
   */
  function alreadyThere(v: VideoRow, job: JobRow): string {
    // What it had left for another try. Another shrink may still read its input in the same folder.
    const shrink = ctx.db.get(
      "SELECT 1 FROM jobs WHERE video_id = ? AND type = 'transcode' AND status <> 'done' AND id <> ?",
      v.id,
      job.id,
    );
    if (!shrink) clearWork(v.id);
    if (v.status !== 'ready') videos().patch(v.id, { status: 'ready', error: null });
    return 'the video already has its file';
  }

  /** Downloads the source with yt-dlp, then queues the shrink (ADD-4). */
  async function download(job: JobRow, ctl: JobControl): Promise<string> {
    const v = videos().require(job.video_id!);
    if (v.has_file) return alreadyThere(v, job);
    if (!v.source_url) throw new Error('Video has no source URL');
    videos().patch(v.id, { status: 'downloading', error: null });
    const workDir = ctx.paths.workDir(v.id);
    rmSync(workDir, { recursive: true, force: true });
    const sourceUrl = v.source_url;
    const file = await ctx.services.signIn.forSource(
      (v.source_site as SourceSite | null) ?? null,
      (opts) =>
        ctx.adapters.downloader.download(
          sourceUrl,
          workDir,
          (f) => ctl.progress(f),
          ctl.signal,
          opts,
        ),
    );
    videos().patch(v.id, { status: 'processing' });
    ctx.services.queue.enqueue('transcode', v.id, {
      input: file,
      deleteInput: true,
    } satisfies TranscodePayload);
    return file;
  }

  /** Shrinks to the quality setting (SHR-1…SHR-5), then makes thumbnail and preview (THM-1, THM-2). */
  async function transcode(job: JobRow, ctl: JobControl): Promise<string> {
    const p = ctl.payload<TranscodePayload>();
    const v = videos().require(job.video_id!);
    if (!existsSync(p.input)) {
      // The newer download removed it. A shrink that still has its input goes on: the video's file is its own.
      if (v.has_file && p.deleteInput) return alreadyThere(v, job);
      throw new Error(`Input file is missing: ${p.input}`);
    }
    videos().patch(v.id, { status: 'processing', error: null });
    const info = await media().probe(p.input);
    const quality = ctx.services.settings.get('quality');
    const plan = encodePlan(info, quality);
    // Nothing is written over a file of the trash (CLP-4.11).
    ctx.services.trash.takeFromVideoFolder(v.id);
    mkdirSync(ctx.paths.videoDir(v.id), { recursive: true });
    // Under another name until it's whole: a shrink that fails or is cut short leaves no `video.mp4` that would pass for
    // the file of a trash item that has none on this Mac (CLP-4.6). The backups skip a `.part` file.
    const shrunk = `${ctx.paths.videoFile(v.id)}.part`;
    await media().transcode(
      p.input,
      shrunk,
      plan,
      info.durationMs,
      (f) => ctl.progress(f * 0.9),
      ctl.signal,
    );
    let out: MediaInfo;
    try {
      out = await media().probe(shrunk);
      renameSync(shrunk, ctx.paths.videoFile(v.id));
    } catch (e) {
      rmSync(shrunk, { force: true });
      throw e;
    }
    const size = statSync(ctx.paths.videoFile(v.id)).size;
    videos().patch(v.id, {
      kind: 'local',
      has_file: 1,
      width: out.width,
      height: out.height,
      fps: out.fps,
      duration_ms: out.durationMs,
      file_size: size,
      recorded_at: v.recorded_at ?? (info.creationTime ? info.creationTime.slice(0, 10) : null),
    });
    await makeThumb(v.id);
    ctl.progress(0.95);
    const custom = v.preview_start_ms !== null && v.preview_start_ms + 500 < out.durationMs;
    const win = custom
      ? clampPreviewWindow(
          out.durationMs,
          v.preview_start_ms!,
          Math.max(2000, v.preview_duration_ms),
        )
      : autoPreviewWindow(out.durationMs);
    await makePreview(v.id, win.startMs, win.durationMs);
    videos().patch(v.id, { status: 'ready', error: null });
    if (p.deleteInput) clearWork(v.id);
    return `${plan.width}x${plan.height}`;
  }

  /** Small local copy of the source thumbnail for linked videos (LNK-1). */
  async function linkThumb(job: JobRow, ctl: JobControl): Promise<void> {
    const v = videos().require(job.video_id!);
    const dir = ctx.paths.workDir(v.id);
    mkdirSync(dir, { recursive: true });
    const raw = join(dir, 'source-thumb');
    try {
      await ctx.adapters.downloader.fetchThumbnail(
        v.source_url ?? '',
        v.source_thumbnail_url,
        raw,
        ctl.signal,
      );
      mkdirSync(ctx.paths.videoDir(v.id), { recursive: true });
      await media().extractFrame(raw, 0, ctx.paths.thumb(v.id), LINK_THUMB_SIDE);
      const cur = videos().require(v.id);
      videos().patch(v.id, { thumb_version: videos().nextPictureVersion(cur.thumb_version) });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  /** Makes the preview again, or the pictures a restore couldn't read, at the moments they had (THM-2, BAK-4.17). */
  async function previewJob(job: JobRow, ctl: JobControl): Promise<void> {
    const p = ctl.payload<Partial<PreviewPayload>>();
    const v = videos().require(job.video_id!);
    if (!v.has_file || !v.duration_ms) throw new Error('Video has no file');
    if (p.thumb) await makeThumb(v.id);
    if (p.preview !== false) await remakePreview(v.id, v.duration_ms);
    // Of an earlier try.
    const { status, error } = videos().require(v.id);
    if (status === 'ready' && error) videos().patch(v.id, { error: null });
  }

  /** At the window the video has now: it may have been chosen while the thumbnail was made. */
  async function remakePreview(id: string, durationMs: number): Promise<void> {
    const v = videos().require(id);
    // A video shorter than the shortest preview has one as long as itself.
    const length = Math.max(PREVIEW_MIN_MS, v.preview_duration_ms);
    const win =
      v.preview_start_ms === null
        ? autoPreviewWindow(durationMs)
        : clampPreviewWindow(durationMs, v.preview_start_ms, length);
    await makePreview(id, win.startMs, win.durationMs);
  }

  /** The unfinished part of a cut that ran before, to cut it again; not one that was deleted or got a file since. */
  function unfinishedPart(made: MadePart | undefined): string | null {
    const v = made && videos().get(made.id);
    return v && !v.deleted_at && !v.has_file && !hasWork(v.id) ? v.id : null;
  }

  /**
   * Cuts parts into new videos (CLP-2), trashes the original and fixes the practice list (CLP-3). When it runs again, the
   * finished parts stay as they are (CLP-2.3).
   */
  async function clip(job: JobRow, ctl: JobControl): Promise<string> {
    const { parts, made = [] } = ctl.payload<ClipPayload>();
    const saveMade = () =>
      ctx.db.run(
        'UPDATE jobs SET payload = ? WHERE id = ?',
        JSON.stringify({ parts, made } satisfies ClipPayload),
        job.id,
      );
    const orig = videos().require(job.video_id!);
    if (!orig.has_file || !orig.duration_ms) throw new Error('Only downloaded videos can be cut');
    const categories = ctx.db
      .all<{ value_id: number }>(
        'SELECT value_id FROM video_categories WHERE video_id = ?',
        orig.id,
      )
      .map((r) => r.value_id);
    const tags = videos().tagNames(orig.id);
    const markers = videos().markers(orig.id);
    const loops = videos().loops(orig.id);
    /** With its place in the job, or not at all. */
    function createPart(id: string, i: number, part: ClipPart): void {
      ctx.db.tx(() => {
        videos().create(
          {
            kind: 'local',
            status: 'processing',
            title: part.title?.trim() || clipTitle(orig.title, i + 1),
            notes: orig.notes,
            song_title: orig.song_title,
            song_artist: orig.song_artist,
            source_url: orig.source_url,
            source_site: orig.source_site,
            // The source key stays with the original only, so duplicate detection keeps pointing at one video.
            source_title: orig.source_title,
            source_channel: orig.source_channel,
            source_upload_date: orig.source_upload_date,
            source_description: orig.source_description,
            recorded_at: orig.recorded_at,
            parent_id: orig.id,
          },
          id,
        );
        made[i] = { id, finished: false };
        saveMade();
      });
    }
    async function cutPart(id: string, i: number, part: ClipPart): Promise<void> {
      mkdirSync(ctx.paths.videoDir(id), { recursive: true });
      await media().cut(
        ctx.paths.videoFile(orig.id),
        ctx.paths.videoFile(id),
        part.startMs,
        part.endMs,
        (f) => ctl.progress((i + f) / parts.length),
        ctl.signal,
      );
      const out = await media().probe(ctx.paths.videoFile(id));
      ctx.db.tx(() => {
        for (const valueId of categories) {
          ctx.db.run(
            'INSERT OR IGNORE INTO video_categories (video_id, value_id) VALUES (?, ?)',
            id,
            valueId,
          );
        }
        for (const tagId of ctx.services.categories.ensureTags(tags)) {
          ctx.db.run(
            'INSERT OR IGNORE INTO video_tags (video_id, tag_id) VALUES (?, ?)',
            id,
            tagId,
          );
        }
        const ts = ctx.adapters.clock.now().toISOString();
        for (const m of shiftIntoPart(markers, part)) {
          ctx.db.run(
            'INSERT INTO markers (video_id, time_ms, label, kind, created_at) VALUES (?, ?, ?, ?, ?)',
            id,
            m.timeMs,
            m.label,
            m.kind,
            ts,
          );
        }
        for (const l of shiftLoopsIntoPart(loops, part)) {
          ctx.db.run(
            'INSERT INTO loops (video_id, name, start_ms, end_ms, created_at) VALUES (?, ?, ?, ?, ?)',
            id,
            l.name,
            l.startMs,
            l.endMs,
            ts,
          );
        }
        videos().patch(id, {
          has_file: 1,
          width: out.width,
          height: out.height,
          fps: out.fps,
          duration_ms: out.durationMs,
          file_size: statSync(ctx.paths.videoFile(id)).size,
        });
        made[i] = { id, finished: true };
        saveMade();
      });
      videos().refreshSearch([id]);
      await makeThumb(id);
      const win = autoPreviewWindow(out.durationMs);
      await makePreview(id, win.startMs, win.durationMs);
      videos().patch(id, { status: 'ready' });
    }
    for (const [i, part] of parts.entries()) {
      if (made[i]?.finished) continue;
      const again = unfinishedPart(made[i]);
      const id = again ?? newVideoId();
      if (again) videos().patch(id, { status: 'processing', error: null });
      else createPart(id, i, part);
      beingCut.add(id);
      try {
        await whileUsing(id, () => cutPart(id, i, part));
      } finally {
        beingCut.delete(id);
      }
    }
    // Not one that was deleted since an earlier run.
    const created = made.map((m) => m.id).filter((id) => videos().get(id)?.deleted_at === null);
    const inPractice = orig.practice_position !== null;
    // One that I put in the list myself keeps its place there (CLP-2.3).
    if (inPractice)
      ctx.services.practice.replace(
        orig.id,
        created.filter((id) => videos().require(id).practice_position === null),
      );
    ctx.services.trash.trashVideo(orig.id, 'clipped');
    return created.join(',');
  }

  /** Whether the video's own download, shrink or cut runs, waits or is paused. */
  function hasWork(id: string): boolean {
    return !!ctx.db.get(
      `SELECT 1 FROM jobs WHERE video_id = ? AND type IN ('download', 'transcode', 'clip')
         AND status IN ('queued', 'running', 'paused')`,
      id,
    );
  }

  /** Whether the cut that began this part still runs, waits or is paused: the job is the original's. */
  function cutGoesOn(id: string): boolean {
    return !!ctx.db.get(
      `SELECT 1 FROM jobs, json_each(jobs.payload, '$.made') AS part
       WHERE jobs.type = 'clip' AND jobs.status IN ('queued', 'running', 'paused')
         AND json_extract(part.value, '$.id') = ?`,
      id,
    );
  }

  /** Queues the pictures that a video lacks, except those that a `preview` job in the Queue makes (SHR-4.5). */
  function makeLacking(v: VideoRow): void {
    const open = ctx.db
      .all<{ payload: string }>(
        "SELECT payload FROM jobs WHERE video_id = ? AND type = 'preview' AND status <> 'done'",
        v.id,
      )
      .map((j) => JSON.parse(j.payload) as Partial<PreviewPayload>);
    const lacks = {
      thumb:
        (v.thumb_version === 0 || !existsSync(ctx.paths.thumb(v.id))) && !open.some((p) => p.thumb),
      preview:
        (v.preview_version === 0 || !existsSync(ctx.paths.preview(v.id))) &&
        !open.some((p) => p.preview !== false),
    } satisfies PreviewPayload;
    if (lacks.thumb || lacks.preview) ctx.services.queue.enqueue('preview', v.id, lacks);
  }

  const service = {
    /**
     * Settles the videos that nothing works on any more and whose status doesn't say so: one with its whole file becomes
     * ready (SHR-4.4), and an unfinished part of a cut an error (CLP-2.3). Never touches a video file. A ready one can lack
     * pictures too: a restore drops the job that was going to make them.
     */
    finishStopped(): void {
      // `has_file` is only set once a file is whole.
      const left = ctx.db.all<VideoRow>(
        `SELECT * FROM videos v WHERE kind = 'local'
           AND ((has_file = 1 AND duration_ms IS NOT NULL
               AND (status <> 'ready' OR thumb_version = 0 OR preview_version = 0))
             OR (has_file = 0 AND status = 'processing'))
           AND NOT EXISTS (SELECT 1 FROM jobs j
             WHERE j.video_id = v.id AND j.type = 'transcode' AND j.status = 'error')`,
      );
      for (const v of left) {
        if (beingCut.has(v.id) || hasWork(v.id)) continue;
        try {
          if (!v.has_file) {
            if (!cutGoesOn(v.id)) videos().patch(v.id, { status: 'error', error: null });
          } else if (existsSync(ctx.paths.videoFile(v.id))) {
            ctx.db.tx(() => {
              makeLacking(v);
              if (v.status !== 'ready') videos().patch(v.id, { status: 'ready', error: null });
            });
          }
        } catch (err) {
          ctx.log.error({ err: errorMessage(err), videoId: v.id }, 'could not settle a video');
        }
      }
    },

    /** The unfinished part of a failed cut waits again, with its cut (CLP-2.3). */
    cutRetried(job: JobRow): void {
      const { made = [] } = JSON.parse(job.payload) as ClipPayload;
      for (const part of made) {
        const id = part.finished ? null : unfinishedPart(part);
        if (id) videos().patch(id, { status: 'processing', error: null });
      }
    },

    registerJobs(): void {
      const q = ctx.services.queue;
      q.register('download', 'network', download, failVideo);
      q.register('link-thumb', 'network', linkThumb, failVideo);
      q.register('transcode', 'process', transcode, failVideo);
      q.register('preview', 'process', previewJob, failVideo);
      const cut: typeof clip = async (job, ctl) => {
        try {
          return await clip(job, ctl);
        } catch (e) {
          // Also when it was paused, or the app stops: the pictures of a finished part aren't the cut's work any more.
          service.finishStopped();
          throw e;
        }
      };
      q.register('clip', 'process', cut, (job, message) => {
        if (job.video_id) videos().patch(job.video_id, { error: message });
        // Now that the job says that it failed.
        service.finishStopped();
      });
    },

    /**
     * Whether the app works with the video's file, or will: moved away then, that work would fail (LNK-5.8). Its status
     * doesn't tell: a ready video may be cut, or get a new preview.
     */
    usesFile(id: string): boolean {
      const job = ctx.db.get(
        `SELECT 1 FROM jobs WHERE video_id = ? AND type IN (${FILE_JOBS}) AND status IN ('queued','running','paused')`,
        id,
      );
      return !!job || inUse.has(id);
    },

    /**
     * Whether pictures that a ready video lacks are on their way, so that a page showing it looks again. Not while they
     * wait in a paused Queue: that may take days.
     */
    picturesComing(v: VideoRow): boolean {
      if (v.status !== 'ready' || !v.has_file || (v.thumb_version > 0 && v.preview_version > 0))
        return false;
      // One that runs already goes on in a paused Queue.
      const paused = ctx.services.settings.get('queue.process.paused');
      return !!ctx.db.get(
        `SELECT 1 FROM jobs WHERE video_id = ? AND type = 'preview' AND status IN (${paused ? "'running'" : "'queued', 'running'"})`,
        v.id,
      );
    },

    /** "Use this frame" (THM-1). */
    async thumbnailAt(id: string, timeMs: number): Promise<void> {
      const v = videos().require(id);
      if (!v.has_file || !v.duration_ms) throw badRequest('Video has no file');
      const at = Math.max(0, Math.min(timeMs, v.duration_ms - 1));
      await whileUsing(id, () => makeThumb(id, at));
    },

    /** 12 evenly spread frames to choose a thumbnail from (THM-1). */
    async frames(id: string): Promise<{ timeMs: number; url: string }[]> {
      const v = videos().require(id);
      if (!v.has_file || !v.duration_ms) throw badRequest('Video has no file');
      mkdirSync(ctx.paths.framesDir(id), { recursive: true });
      const times = frameTimes(v.duration_ms);
      const stamp = Date.now();
      await whileUsing(id, async () => {
        for (const [i, t] of times.entries()) {
          await media().extractFrame(
            ctx.paths.videoFile(id),
            t,
            ctx.paths.frame(id, i + 1),
            FRAME_SIDE,
          );
        }
      });
      return times.map((timeMs, i) => ({
        timeMs,
        url: `/media/${id}/frames/frame-${String(i + 1).padStart(2, '0')}.jpg?v=${stamp}`,
      }));
    },

    /** Custom hover preview window (THM-2); regenerated in the background. */
    setPreview(id: string, startMs: number, lengthMs: number): number {
      const v = videos().require(id);
      if (!v.has_file || !v.duration_ms) throw badRequest('Video has no file');
      let win: { startMs: number; durationMs: number };
      try {
        win = clampPreviewWindow(v.duration_ms, startMs, lengthMs);
      } catch (e) {
        throw badRequest(e instanceof Error ? e.message : String(e));
      }
      videos().patch(id, { preview_start_ms: win.startMs, preview_duration_ms: win.durationMs });
      return ctx.services.queue.enqueue('preview', id);
    },

    /** Queues cutting (CLP-1). */
    cutClips(id: string, parts: ClipPart[]): number {
      const v = videos().require(id);
      if (!v.has_file || !v.duration_ms) throw badRequest('Only downloaded videos can be cut');
      if (v.deleted_at) throw badRequest('Video is in the trash');
      if (!parts.length) throw badRequest('Add at least one part');
      const errors = validateParts(parts, v.duration_ms);
      if (errors.length) {
        throw badRequest(errors.map((e) => `Part ${e.index + 1}: ${e.reason}`).join('; '));
      }
      const pending = ctx.db.get(
        "SELECT 1 FROM jobs WHERE video_id = ? AND type = 'clip' AND status IN ('queued','running')",
        id,
      );
      if (pending) throw conflict('This video is already being cut');
      return ctx.services.queue.enqueue('clip', id, { parts } satisfies ClipPayload);
    },

    /** Linked → downloaded (LNK-5). */
    startDownload(id: string): number {
      const v = videos().require(id);
      if (v.has_file) throw badRequest('Video is already downloaded');
      if (!v.source_url) throw badRequest('Video has no source link');
      const pending = ctx.db.get(
        "SELECT 1 FROM jobs WHERE video_id = ? AND type IN ('download','transcode') AND status IN ('queued','running','paused')",
        id,
      );
      if (pending) throw conflict('Download already queued');
      videos().patch(id, { status: 'pending', error: null });
      // It takes the place of the one that failed, whose files it removes. Tried again, that one would write over the new
      // file (LNK-5.7, BAK-4.16).
      ctx.db.run(
        "DELETE FROM jobs WHERE video_id = ? AND type IN ('download', 'transcode') AND status = 'error'",
        id,
      );
      return ctx.services.queue.enqueue('download', id);
    },
  };
  return service;
}

export type ProcessingService = ReturnType<typeof createProcessingService>;
