// video.json next to every video (BAK-3, ADR 0003). Readable without the app; also used to rebuild the DB.
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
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
      return {
        format: SIDECAR_FORMAT,
        formatVersion: 1,
        id: r.id,
        kind: r.kind,
        title: r.title,
        file: r.has_file ? 'video.mp4' : null,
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

    read(dir: string): SidecarV1 | null {
      const file = join(dir, 'video.json');
      if (!existsSync(file)) return null;
      const data = JSON.parse(readFileSync(file, 'utf8')) as Partial<SidecarV1>;
      if (data.format !== SIDECAR_FORMAT || data.formatVersion !== 1) {
        throw new Error(`Unsupported sidecar format in ${file}`);
      }
      return data as SidecarV1;
    },
  };
  return service;
}

export type SidecarService = ReturnType<typeof createSidecarService>;
