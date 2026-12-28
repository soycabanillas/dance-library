// video.json next to every video (BAK-3, ADR 0003). Readable without the app; also used to rebuild the DB.
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { AppContext } from '../context.ts';
import { PATH_SEPARATOR } from './categories.ts';
import type { VideoRow } from './video-rows.ts';

export const SIDECAR_FORMAT = 'dance-library/video';
export const SIDECAR_VERSION = 1;

export interface SidecarV1 {
  format: typeof SIDECAR_FORMAT;
  formatVersion: 1;
  id: string;
  kind: 'local' | 'linked';
  title: string;
  file: string | null;
  /** A restore couldn't read its file, so another backup may have the only copy (BAK-6.14). */
  fileMissing?: true;
  /** Other files of its folder that a restore couldn't read: the backups keep them until the library has them again. */
  missingFiles?: string[];
  /** Kept as a link only, and its file is still in the trash (BAK-6.3): the backup has it next to this video.json. */
  trashedFile?: { trashedAt: string };
  categories: { group: string; path: string[] }[];
  tags: string[];
  notes: string;
  song: { title: string; artist: string };
  markers: { timeMs: number; time: string; label: string; kind: 'user' | 'chapter' }[];
  loops: { name: string; startMs: number; endMs: number }[];
  practicePosition: number | null;
  source: {
    url: string | null;
    site: string | null;
    key: string | null;
    title: string | null;
    channel: string | null;
    uploadDate: string | null;
    description: string | null;
  };
  recordedAt: string | null;
  durationMs: number | null;
  width: number | null;
  height: number | null;
  fps: number | null;
  thumbnailTimeMs: number | null;
  preview: { startMs: number | null; durationMs: number };
  parentId: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

const text = z.string().nullable();
const number = z.number().nullable();
/** What a rebuild uses of a video.json, all of it needed (BAK-4.2). */
const readable = z.object({
  format: z.literal(SIDECAR_FORMAT),
  formatVersion: z.literal(SIDECAR_VERSION),
  id: z.string(),
  title: z.string(),
  categories: z.array(z.object({ group: z.string(), path: z.array(z.string()).min(1) })),
  tags: z.array(z.string()),
  notes: z.string(),
  song: z.object({ title: z.string(), artist: z.string() }),
  markers: z.array(
    z.object({ timeMs: z.number(), label: z.string(), kind: z.enum(['user', 'chapter']) }),
  ),
  loops: z.array(z.object({ name: z.string(), startMs: z.number(), endMs: z.number() })),
  practicePosition: number,
  source: z.object({
    url: text,
    site: text,
    key: text,
    title: text,
    channel: text,
    uploadDate: text,
    description: text,
  }),
  recordedAt: text,
  durationMs: number,
  width: number,
  height: number,
  fps: number,
  thumbnailTimeMs: number,
  preview: z.object({ startMs: number, durationMs: z.number() }),
  parentId: text,
  createdAt: z.string(),
  updatedAt: z.string(),
  deletedAt: text,
});

export function formatTime(ms: number): string {
  const s = ms / 1000;
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return `${m}:${rest.toFixed(1).padStart(4, '0')}`;
}

export function createSidecarService(ctx: AppContext) {
  const service = {
    build(id: string): SidecarV1 | null {
      const r = ctx.db.get<VideoRow>('SELECT * FROM videos WHERE id = ?', id);
      if (!r) return null;
      const cats = ctx.db.all<{
        id: number;
        parent_id: number | null;
        name: string;
        group_name: string;
      }>(
        `SELECT cv.id, cv.parent_id, cv.name, g.name AS group_name FROM video_categories vc
         JOIN category_values cv ON cv.id = vc.value_id JOIN category_groups g ON g.id = cv.group_id
         WHERE vc.video_id = ? ORDER BY g.position, cv.position`,
        id,
      );
      const paths = ctx.services.categories.valuePaths();
      const missing = ctx.services.settings.get('library.missingFiles')[id] ?? [];
      const trashed =
        r.kind === 'linked' && !r.has_file
          ? ctx.db.get<{ trashed_at: string }>(
              "SELECT trashed_at FROM trash_items WHERE video_id = ? AND kind = 'file' ORDER BY trashed_at DESC, id DESC LIMIT 1",
              id,
            )
          : undefined;
      return {
        format: SIDECAR_FORMAT,
        formatVersion: 1,
        id: r.id,
        kind: r.kind,
        title: r.title,
        file: r.has_file ? 'video.mp4' : null,
        ...(r.file_missing ? { fileMissing: true as const } : {}),
        ...(missing.length > 0 ? { missingFiles: missing } : {}),
        ...(trashed ? { trashedFile: { trashedAt: trashed.trashed_at } } : {}),
        categories: cats.map((c) => ({
          group: c.group_name,
          path: (paths.get(c.id) ?? c.name).split(PATH_SEPARATOR),
        })),
        tags: ctx.services.videos.tagNames(id),
        notes: r.notes,
        song: { title: r.song_title, artist: r.song_artist },
        markers: ctx.services.videos.markers(id).map((m) => ({
          timeMs: m.timeMs,
          time: formatTime(m.timeMs),
          label: m.label,
          kind: m.kind,
        })),
        loops: ctx.services.videos
          .loops(id)
          .map((l) => ({ name: l.name, startMs: l.startMs, endMs: l.endMs })),
        practicePosition: r.practice_position,
        source: {
          url: r.source_url,
          site: r.source_site,
          key: r.source_key,
          title: r.source_title,
          channel: r.source_channel,
          uploadDate: r.source_upload_date,
          description: r.source_description,
        },
        recordedAt: r.recorded_at,
        durationMs: r.duration_ms,
        width: r.width,
        height: r.height,
        fps: r.fps,
        thumbnailTimeMs: r.thumb_time_ms,
        preview: { startMs: r.preview_start_ms, durationMs: r.preview_duration_ms },
        parentId: r.parent_id,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        deletedAt: r.deleted_at,
      };
    },

    /** Rewrites videos/<id>/video.json atomically. */
    write(id: string): void {
      const data = service.build(id);
      if (!data) return;
      const dir = ctx.paths.videoDir(id);
      mkdirSync(dir, { recursive: true });
      const file = ctx.paths.sidecar(id);
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n');
      renameSync(tmp, file);
    },

    /**
     * The video.json of the folder of video `id`; null when it's missing, damaged or of another format (BAK-4.12). Throws
     * when the disk can't read it: that may pass, and says nothing about the file.
     */
    read(dir: string, id: string): SidecarV1 | null {
      const file = join(dir, 'video.json');
      if (!statSync(file, { throwIfNoEntry: false })?.isFile()) return null;
      const content = readFileSync(file, 'utf8');
      try {
        const data: unknown = JSON.parse(content);
        const r = readable.safeParse(data);
        return r.success && r.data.id === id ? (data as SidecarV1) : null;
      } catch {
        return null;
      }
    },
  };
  return service;
}

export type SidecarService = ReturnType<typeof createSidecarService>;
