// Videos: list/filter/search/sort (BRW), details (ORG-6), categories and tags per video (ORG-2, ORG-5),
// bulk edit (ORG-7). Every change refreshes the search text and rewrites the sidecar.
import type { AppContext } from '../context.ts';
import { inList } from '../db/database.ts';
import { buildOrder, buildWhere, type ValueInfo } from '../domain/filters.ts';
import { buildSearchText } from '../domain/text.ts';
import { badRequest, notFound } from '../errors.ts';
import { newVideoId } from '../paths.ts';
import type {
  CategoryRef,
  Loop,
  Marker,
  VideoCard,
  VideoDetail,
  VideoPage,
  VideoQuery,
} from '../../shared/types.ts';
import { mediaUrls, nextVersion, toCard, type NewVideo, type VideoRow } from './video-rows.ts';

export interface DetailsPatch {
  title?: string;
  notes?: string;
  songTitle?: string;
  songArtist?: string;
  recordedAt?: string | null;
}

export interface BulkRequest {
  ids: string[];
  addValues?: number[];
  removeValues?: number[];
  addTags?: string[];
  removeTags?: string[];
  addToPractice?: boolean;
  /** Keep offline on phones (OFF-2), or stop; linked videos are skipped. */
  keepOffline?: boolean;
  trash?: boolean;
}

const COLUMNS = [
  'kind',
  'status',
  'title',
  'notes',
  'song_title',
  'song_artist',
  'source_url',
  'source_site',
  'source_key',
  'source_title',
  'source_channel',
  'source_account',
  'source_upload_date',
  'source_description',
  'source_thumbnail_url',
  'recorded_at',
  'duration_ms',
  'width',
  'height',
  'fps',
  'file_size',
  'has_file',
  'file_missing',
  'thumb_version',
  'thumb_time_ms',
  'preview_version',
  'preview_start_ms',
  'preview_duration_ms',
  'practice_position',
  'parent_id',
  'error',
  'deleted_at',
] as const;
type Column = (typeof COLUMNS)[number];

export function createVideosService(ctx: AppContext) {
  const now = () => ctx.adapters.clock.now().toISOString();

  function valueInfos(): ValueInfo[] {
    return ctx.db.all<{ id: number; groupId: number; parentId: number | null }>(
      'SELECT id, group_id AS groupId, parent_id AS parentId FROM category_values',
    );
  }

  const card = (r: VideoRow): VideoCard => ({
    ...toCard(r),
    ...(ctx.services.processing.picturesComing(r) ? { picturesComing: true as const } : {}),
  });

  const service = {
    /** The version of the next thumbnail or preview of a video that has this one (`nextVersion`). */
    nextPictureVersion(version: number): number {
      const restored = ctx.services.settings.get('library.restored');
      return nextVersion(version, { restored, now: ctx.adapters.clock.now() });
    },

    get(id: string): VideoRow | undefined {
      return ctx.db.get<VideoRow>('SELECT * FROM videos WHERE id = ?', id);
    },

    require(id: string): VideoRow {
      const v = service.get(id);
      if (!v) throw notFound('Video');
      return v;
    },

    create(fields: NewVideo, id: string = newVideoId()): string {
      const ts = now();
      const cols = Object.keys(fields).filter((k): k is Column =>
        (COLUMNS as readonly string[]).includes(k),
      );
      ctx.db.run(
        `INSERT INTO videos (id, created_at, updated_at, ${cols.join(', ')}) VALUES (?, ?, ?, ${cols.map(() => '?').join(', ')})`,
        id,
        ts,
        ts,
        ...cols.map((c) => fields[c] ?? null),
      );
      service.refreshSearch([id]);
      ctx.services.sidecars.write(id);
      return id;
    },

    /** Sets raw columns (internal use by services), then rewrites the sidecar. */
    patch(id: string, fields: Partial<Pick<VideoRow, Column>>): void {
      const cols = Object.keys(fields).filter((k): k is Column =>
        (COLUMNS as readonly string[]).includes(k),
      );
      if (cols.length) {
        ctx.db.run(
          `UPDATE videos SET ${cols.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`,
          ...cols.map((c) => fields[c] ?? null),
          now(),
          id,
        );
      }
      if (
        cols.some((c) =>
          [
            'title',
            'notes',
            'song_title',
            'song_artist',
            'source_title',
            'source_channel',
          ].includes(c),
        )
      ) {
        service.refreshSearch([id]);
      }
      ctx.services.sidecars.write(id);
    },

    /** Marks videos as changed: bumps updated_at and rewrites their sidecars. */
    touch(ids: string[]): void {
      const ts = now();
      for (const id of ids) {
        ctx.db.run('UPDATE videos SET updated_at = ? WHERE id = ?', ts, id);
        ctx.services.sidecars.write(id);
      }
    },

    list(query: VideoQuery): VideoPage {
      const where = buildWhere(query, valueInfos());
      const limit = Math.max(1, Math.min(query.limit ?? 120, 500));
      const offset = Math.max(0, query.offset ?? 0);
      const total =
        ctx.db.get<{ n: number }>(
          `SELECT COUNT(*) AS n FROM videos v WHERE ${where.sql}`,
          ...where.params,
        )?.n ?? 0;
      const rows = ctx.db.all<VideoRow>(
        `SELECT v.* FROM videos v WHERE ${where.sql} ORDER BY ${buildOrder(query.sort, query.dir)} LIMIT ? OFFSET ?`,
        ...where.params,
        limit,
        offset,
      );
      return { items: rows.map(card), total, offset, limit };
    },

    categoryRefs(id: string): CategoryRef[] {
      const paths = ctx.services.categories.valuePaths();
      return ctx.db
        .all<{ valueId: number; groupId: number }>(
          `SELECT cv.id AS valueId, cv.group_id AS groupId FROM video_categories vc
           JOIN category_values cv ON cv.id = vc.value_id
           JOIN category_groups g ON g.id = cv.group_id
           WHERE vc.video_id = ? ORDER BY g.position, cv.position`,
          id,
        )
        .map((r) => ({ ...r, path: paths.get(r.valueId) ?? '' }));
    },

    tagNames(id: string): string[] {
      return ctx.db
        .all<{ name: string }>(
          'SELECT t.name FROM video_tags vt JOIN tags t ON t.id = vt.tag_id WHERE vt.video_id = ? ORDER BY t.name COLLATE NOCASE',
          id,
        )
        .map((r) => r.name);
    },

    markers(id: string): Marker[] {
      return ctx.db.all<Marker>(
        'SELECT id, video_id AS videoId, time_ms AS timeMs, label, kind FROM markers WHERE video_id = ? ORDER BY time_ms, id',
        id,
      );
    },

    loops(id: string): Loop[] {
      return ctx.db.all<Loop>(
        'SELECT id, video_id AS videoId, name, start_ms AS startMs, end_ms AS endMs FROM loops WHERE video_id = ? ORDER BY start_ms, id',
        id,
      );
    },

    detail(id: string): VideoDetail {
      const r = service.require(id);
      const { videoUrl } = mediaUrls(r);
      return {
        ...card(r),
        notes: r.notes,
        songTitle: r.song_title,
        songArtist: r.song_artist,
        sourceUrl: r.source_url,
        sourceKey: r.source_key,
        sourceTitle: r.source_title,
        sourceChannel: r.source_channel,
        sourceAccount: r.source_account,
        sourceUploadDate: r.source_upload_date,
        sourceDescription: r.source_description,
        fps: r.fps,
        fileSize: r.file_size,
        videoUrl,
        thumbTimeMs: r.thumb_time_ms,
        previewStartMs: r.preview_start_ms,
        previewDurationMs: r.preview_duration_ms,
        categories: service.categoryRefs(id),
        tags: service.tagNames(id),
        markers: service.markers(id),
        loops: service.loops(id),
        parentId: r.parent_id,
        updatedAt: r.updated_at,
        deletedAt: r.deleted_at,
        fileInUse: ctx.services.processing.usesFile(id),
        ...ctx.services.trash.fileOf(id),
        keepOffline: r.keep_offline === 1,
      };
    },

    updateDetails(id: string, p: DetailsPatch): VideoDetail {
      service.require(id);
      if (p.title !== undefined && !p.title.trim()) throw badRequest('Title cannot be empty');
      service.patch(id, {
        ...(p.title !== undefined ? { title: p.title.trim() } : {}),
        ...(p.notes !== undefined ? { notes: p.notes } : {}),
        ...(p.songTitle !== undefined ? { song_title: p.songTitle.trim() } : {}),
        ...(p.songArtist !== undefined ? { song_artist: p.songArtist.trim() } : {}),
        ...(p.recordedAt !== undefined ? { recorded_at: p.recordedAt || null } : {}),
      });
      return service.detail(id);
    },

    setCategories(id: string, valueIds: number[]): void {
      service.require(id);
      ctx.db.tx(() => {
        ctx.db.run('DELETE FROM video_categories WHERE video_id = ?', id);
        for (const v of new Set(valueIds)) {
          ctx.db.run(
            'INSERT OR IGNORE INTO video_categories (video_id, value_id) SELECT ?, id FROM category_values WHERE id = ?',
            id,
            v,
          );
        }
      });
      service.refreshSearch([id]);
      service.touch([id]);
    },

    setTags(id: string, names: string[]): void {
      service.require(id);
      ctx.db.tx(() => {
        ctx.db.run('DELETE FROM video_tags WHERE video_id = ?', id);
        for (const tagId of ctx.services.categories.ensureTags(names)) {
          ctx.db.run(
            'INSERT OR IGNORE INTO video_tags (video_id, tag_id) VALUES (?, ?)',
            id,
            tagId,
          );
        }
      });
      service.refreshSearch([id]);
      service.touch([id]);
    },

    bulk(req: BulkRequest): { updated: number } {
      const ids = [...new Set(req.ids)].filter((id) => service.get(id));
      if (ids.length === 0) return { updated: 0 };
      ctx.db.tx(() => {
        for (const id of ids) {
          for (const v of req.addValues ?? []) {
            ctx.db.run(
              'INSERT OR IGNORE INTO video_categories (video_id, value_id) SELECT ?, id FROM category_values WHERE id = ?',
              id,
              v,
            );
          }
          if (req.removeValues?.length) {
            ctx.db.run(
              `DELETE FROM video_categories WHERE video_id = ? AND value_id IN ${inList(req.removeValues.length)}`,
              id,
              ...req.removeValues,
            );
          }
          if (req.addTags?.length) {
            for (const tagId of ctx.services.categories.ensureTags(req.addTags)) {
              ctx.db.run(
                'INSERT OR IGNORE INTO video_tags (video_id, tag_id) VALUES (?, ?)',
                id,
                tagId,
              );
            }
          }
          if (req.removeTags?.length) {
            ctx.db.run(
              `DELETE FROM video_tags WHERE video_id = ? AND tag_id IN (SELECT id FROM tags WHERE name IN ${inList(req.removeTags.length)})`,
              id,
              ...req.removeTags,
            );
          }
        }
      });
      service.refreshSearch(ids);
      service.touch(ids);
      if (req.addToPractice) ctx.services.practice.add(ids);
      // Linked videos can't be kept offline: they are skipped, so they aren't counted (OFF-2.3).
      const updated =
        req.keepOffline === undefined
          ? ids.length
          : ctx.services.offline.setKeep(ids, req.keepOffline);
      if (req.trash) for (const id of ids) ctx.services.trash.trashVideo(id, 'deleted');
      return { updated };
    },

    /** Rebuilds the stored search text (BRW-3): title, notes, song, tags, teacher values, source title and channel. */
    refreshSearch(ids: string[]): void {
      for (const id of ids) {
        const r = service.get(id);
        if (!r) continue;
        const tags = service.tagNames(id);
        const teachers = ctx.db
          .all<{ name: string }>(
            `SELECT cv.name FROM video_categories vc JOIN category_values cv ON cv.id = vc.value_id
             JOIN category_groups g ON g.id = cv.group_id WHERE vc.video_id = ? AND g.key = 'teacher'`,
            id,
          )
          .map((x) => x.name);
        const text = buildSearchText([
          r.title,
          r.notes,
          r.song_title,
          r.song_artist,
          r.source_title,
          r.source_channel,
          ...tags,
          ...teachers,
        ]);
        ctx.db.run('UPDATE videos SET search_text = ? WHERE id = ?', text, id);
      }
    },

    /** Non-purged video with this source key (LNK-6), including trashed ones. */
    findBySourceKey(key: string): VideoRow | undefined {
      return ctx.db.get<VideoRow>(
        'SELECT * FROM videos WHERE source_key = ? ORDER BY created_at LIMIT 1',
        key,
      );
    },
  };
  return service;
}

export type VideosService = ReturnType<typeof createVideosService>;
