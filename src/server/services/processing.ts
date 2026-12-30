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
}

const THUMB_SIDE = 640;
const LINK_THUMB_SIDE = 480;
const FRAME_SIDE = 320;

/** The jobs that read or write a video's own file. */
const FILE_JOBS = "'transcode', 'preview', 'clip'";

export function createProcessingService(ctx: AppContext) {
  /** Videos whose frames are being taken from their file without a job, and for how many requests. */
  const reading = new Map<string, number>();
  async function whileReading<T>(id: string, work: () => Promise<T>): Promise<T> {
    reading.set(id, (reading.get(id) ?? 0) + 1);
    try {
      return await work();
    } finally {
      const others = reading.get(id)! - 1;
      if (others) reading.set(id, others);
      else reading.delete(id);
    }
  }

  const media = () => ctx.adapters.media;
  const videos = () => ctx.services.videos;

  async function makeThumb(id: string, timeMs: number): Promise<void> {
    await media().extractFrame(ctx.paths.videoFile(id), timeMs, ctx.paths.thumb(id), THUMB_SIDE);
    const v = videos().require(id);
    videos().patch(id, {
      thumb_version: videos().nextPictureVersion(v.thumb_version),
      thumb_time_ms: Math.round(timeMs),
    });
  }

  async function makePreview(id: string, startMs: number, durationMs: number): Promise<void> {
    await media().makePreview(ctx.paths.videoFile(id), ctx.paths.preview(id), startMs, durationMs);
    const v = videos().require(id);
    videos().patch(id, {
      preview_version: videos().nextPictureVersion(v.preview_version),
      preview_start_ms: startMs,
      preview_duration_ms: durationMs,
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
    await makeThumb(
      v.id,
      v.thumb_time_ms !== null && v.thumb_time_ms < out.durationMs
        ? v.thumb_time_ms
        : autoThumbTimeMs(out.durationMs),
    );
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
    if (p.thumb) await makeThumb(v.id, v.thumb_time_ms ?? autoThumbTimeMs(v.duration_ms));
    if (p.preview === false) return;
    // A video shorter than the shortest preview has one as long as itself.
    const length = Math.max(PREVIEW_MIN_MS, v.preview_duration_ms);
    const win = clampPreviewWindow(v.duration_ms, v.preview_start_ms ?? 0, length);
    await makePreview(v.id, win.startMs, win.durationMs);
  }

  /** Cuts parts into new videos (CLP-2), trashes the original and fixes the practice list (CLP-3). */
  async function clip(job: JobRow, ctl: JobControl): Promise<string> {
    const { parts } = ctl.payload<ClipPayload>();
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
    const created: string[] = [];
    for (const [i, part] of parts.entries()) {
      const id = newVideoId();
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
      created.push(id);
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
      videos().patch(id, {
        has_file: 1,
        width: out.width,
        height: out.height,
        fps: out.fps,
        duration_ms: out.durationMs,
        file_size: statSync(ctx.paths.videoFile(id)).size,
      });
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
      });
      videos().refreshSearch([id]);
      await makeThumb(id, autoThumbTimeMs(out.durationMs));
      const win = autoPreviewWindow(out.durationMs);
      await makePreview(id, win.startMs, win.durationMs);
      videos().patch(id, { status: 'ready' });
    }
    const inPractice = orig.practice_position !== null;
    if (inPractice) ctx.services.practice.replace(orig.id, created);
    ctx.services.trash.trashVideo(orig.id, 'clipped');
    return created.join(',');
  }

  const service = {
    registerJobs(): void {
      const q = ctx.services.queue;
      q.register('download', 'network', download, failVideo);
      q.register('link-thumb', 'network', linkThumb, failVideo);
      q.register('transcode', 'process', transcode, failVideo);
      q.register('preview', 'process', previewJob, failVideo);
      q.register('clip', 'process', clip, (job, message) => {
        if (job.video_id) videos().patch(job.video_id, { error: message });
      });
    },

    /**
     * Whether the app works with the video's file, or will: moved away then, that work would fail (LNK-5.8). Its status
     * doesn't tell: it may stay 'processing' with no work left, after a restore or a cut that failed.
     */
    usesFile(id: string): boolean {
      if (reading.has(id)) return true;
      const works = (types: string, videoId: string) =>
        !!ctx.db.get(
          `SELECT 1 FROM jobs WHERE video_id = ? AND type IN (${types}) AND status IN ('queued','running','paused')`,
          videoId,
        );
      if (works(FILE_JOBS, id)) return true;
      // A clip being cut has no job of its own: that one is the original's.
      const v = videos().get(id);
      return !!v?.parent_id && v.status === 'processing' && works("'clip'", v.parent_id);
    },

    /** "Use this frame" (THM-1). */
    async thumbnailAt(id: string, timeMs: number): Promise<void> {
      const v = videos().require(id);
      if (!v.has_file || !v.duration_ms) throw badRequest('Video has no file');
      const at = Math.max(0, Math.min(timeMs, v.duration_ms - 1));
      await whileReading(id, () => makeThumb(id, at));
    },

    /** 12 evenly spread frames to choose a thumbnail from (THM-1). */
    async frames(id: string): Promise<{ timeMs: number; url: string }[]> {
      const v = videos().require(id);
      if (!v.has_file || !v.duration_ms) throw badRequest('Video has no file');
      mkdirSync(ctx.paths.framesDir(id), { recursive: true });
      const times = frameTimes(v.duration_ms);
      const stamp = Date.now();
      await whileReading(id, async () => {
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
