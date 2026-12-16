// Your YouTube and Instagram collections (COL-2…COL-11): saved lists, refresh jobs, item status against the
// library, visits, download / add as link with pre-fill, and cached thumbnails.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../context.ts';
import { SignInError, type ListedItem } from '../adapters/types.ts';
import {
  accountKeyFor,
  classifyToolError,
  isNewItem,
  itemStatus,
  nextVisit,
  planInstagramSync,
  refreshStatusFor,
  sleepRange,
  SyncPlanError,
  type IncomingSavedCollection,
  type LibraryMatch,
} from '../domain/collections.ts';
import { badRequest, conflict, errorMessage, notFound } from '../errors.ts';
import {
  INSTAGRAM_SAVED_URL,
  INSTAGRAM_WEB,
  LIKED_URL,
  parseCollectionUrl,
  WATCH_LATER_URL,
  youtubePlaylist,
} from '../../shared/collection-url.ts';
import type {
  AddMode,
  CollectionAccount,
  CollectionActResult,
  CollectionDetail,
  CollectionItem,
  CollectionItemsPage,
  CollectionKind,
  CollectionsOverview,
  CollectionSite,
  CollectionSummary,
  InstagramSyncRequest,
  InstagramSyncResult,
  ItemStatus,
  Prefill,
  RefreshStatus,
} from '../../shared/types.ts';
import type { ResolvePayload } from './adding.ts';
import type { JobControl, JobRow } from './queue.ts';
import { SignedOutError } from './signin.ts';

export interface RefreshPayload {
  collectionId: number;
  site: CollectionSite;
}

/** Instagram accounts: newest posts read per refresh (COL-3). */
export const INSTAGRAM_ACCOUNT_MAX_POSTS = 300;

interface CollectionRow {
  id: number;
  site: CollectionSite;
  kind: CollectionKind;
  external_id: string;
  name: string;
  custom_name: string | null;
  owner: string | null;
  url: string;
  web_url: string;
  origin: 'account' | 'pasted';
  hidden: number;
  refresh_seq: number;
  refresh_status: RefreshStatus;
  refresh_error: string | null;
  last_refreshed_at: string | null;
  last_visit_at: string | null;
  previous_visit_at: string | null;
  prefill_remember: number;
  prefill_add_tag: number;
  prefill_values: string;
  created_at: string;
  gone_at: string | null;
}

interface ItemRow {
  id: number;
  collection_id: number;
  source_key: string;
  url: string;
  title: string;
  author: string | null;
  account_key: string | null;
  duration_ms: number | null;
  thumbnail_url: string | null;
  description: string | null;
  part: number | null;
  part_count: number | null;
  position: number;
  first_seen_at: string;
  seen_refresh: number;
  removed_at: string | null;
}

interface VideoMatchRow {
  id: string;
  source_key: string;
  has_file: number;
  kind: 'local' | 'linked';
  status: string;
  deleted_at: string | null;
  error: string | null;
}

/** What the library knows about a set of source keys. */
interface LibraryState {
  videos: Map<string, VideoMatchRow>;
  resolveActive: Set<string>;
  resolveErrors: Map<string, string>;
  videoJobs: Set<string>;
}

const ACTIVE = "('queued', 'running', 'paused')";
const KIND_ORDER: Record<CollectionKind, number> = {
  liked: 0,
  watchlater: 1,
  saved: 0,
  playlist: 2,
  collection: 2,
  channel: 3,
  account: 3,
};

const DEFAULTS: {
  site: CollectionSite;
  kind: CollectionKind;
  externalId: string;
  name: string;
  url: string;
  webUrl: string;
}[] = [
  {
    site: 'youtube',
    kind: 'liked',
    externalId: 'LL',
    name: 'Liked videos',
    url: LIKED_URL,
    webUrl: LIKED_URL,
  },
  {
    site: 'youtube',
    kind: 'watchlater',
    externalId: 'WL',
    name: 'Watch later',
    url: WATCH_LATER_URL,
    webUrl: WATCH_LATER_URL,
  },
  {
    site: 'instagram',
    kind: 'saved',
    externalId: 'saved',
    name: 'Saved',
    url: INSTAGRAM_SAVED_URL,
    webUrl: INSTAGRAM_WEB,
  },
];

export function createCollectionsService(ctx: AppContext) {
  const db = () => ctx.db;
  const now = () => ctx.adapters.clock.now().toISOString();
  const s = () => ctx.services;
  let thumbFetches = 0;
  const thumbWaiters: (() => void)[] = [];

  const displayName = (r: CollectionRow) => r.custom_name ?? r.name;
  const thumbDir = () => join(ctx.paths.root, '.cache', 'collection-thumbs');

  function requireCollection(id: number): CollectionRow {
    const r = db().get<CollectionRow>('SELECT * FROM collections WHERE id = ?', id);
    if (!r) throw notFound('Collection');
    return r;
  }

  function ensureDefaults(): void {
    for (const d of DEFAULTS) {
      db().run(
        `INSERT OR IGNORE INTO collections (site, kind, external_id, name, url, web_url, origin, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'account', ?)`,
        d.site,
        d.kind,
        d.externalId,
        d.name,
        d.url,
        d.webUrl,
        now(),
      );
    }
  }

  function activeRefresh(collectionId: number): number | null {
    return (
      db().get<{ id: number }>(
        `SELECT id FROM jobs WHERE type = 'collection-refresh' AND status IN ${ACTIVE}
         AND json_extract(payload, '$.collectionId') = ? ORDER BY id DESC LIMIT 1`,
        collectionId,
      )?.id ?? null
    );
  }

  /** Library videos and jobs for the items of one collection (or all collections). */
  function libraryState(collectionId: number | null): LibraryState {
    const scope = collectionId === null ? '' : 'WHERE collection_id = ?';
    const args = collectionId === null ? [] : [collectionId];
    const videos = new Map<string, VideoMatchRow>();
    for (const v of db().all<VideoMatchRow>(
      `SELECT id, source_key, has_file, kind, status, deleted_at, error FROM videos
       WHERE source_key IN (SELECT source_key FROM collection_items ${scope})
       ORDER BY deleted_at IS NOT NULL DESC, created_at DESC`,
      ...args,
    )) {
      videos.set(v.source_key, v); // later rows win: live videos over trashed, oldest over newest
    }
    const resolveActive = new Set<string>();
    const resolveErrors = new Map<string, string>();
    for (const j of db().all<{ key: string | null; status: string; error: string | null }>(
      `SELECT json_extract(payload, '$.key') AS key, status, error FROM jobs
       WHERE type = 'resolve' AND status IN ('queued', 'running', 'paused', 'error') ORDER BY id`,
    )) {
      if (!j.key) continue;
      if (j.status === 'error') resolveErrors.set(j.key, j.error ?? '');
      else resolveActive.add(j.key);
    }
    const videoJobs = new Set(
      db()
        .all<{ video_id: string }>(
          `SELECT DISTINCT video_id FROM jobs WHERE type IN ('download', 'transcode')
           AND status IN ${ACTIVE} AND video_id IS NOT NULL`,
        )
        .map((r) => r.video_id),
    );
    return { videos, resolveActive, resolveErrors, videoJobs };
  }

  function statusOf(
    key: string,
    lib: LibraryState,
  ): { status: ItemStatus; video: VideoMatchRow | null } {
    const v = lib.videos.get(key) ?? null;
    const match: LibraryMatch | null = v
      ? { hasFile: !!v.has_file, kind: v.kind, status: v.status, deleted: !!v.deleted_at }
      : null;
    return {
      status: itemStatus({
        video: match,
        resolveActive: lib.resolveActive.has(key),
        videoJobActive: v ? lib.videoJobs.has(v.id) : false,
      }),
      video: v,
    };
  }

  function liveItems(collectionId: number): ItemRow[] {
    return db().all<ItemRow>(
      'SELECT * FROM collection_items WHERE collection_id = ? AND removed_at IS NULL ORDER BY position, id',
      collectionId,
    );
  }

  function summary(r: CollectionRow, items: ItemRow[], lib: LibraryState): CollectionSummary {
    let notIn = 0;
    let fresh = 0;
    for (const i of items) {
      if (statusOf(i.source_key, lib).status === 'not-in-library') notIn++;
      if (isNewItem(i.first_seen_at, r.previous_visit_at)) fresh++;
    }
    return {
      id: r.id,
      site: r.site,
      kind: r.kind,
      name: displayName(r),
      owner: r.owner,
      url: r.url,
      webUrl: r.web_url,
      origin: r.origin,
      itemCount: items.length,
      newCount: fresh,
      notInLibraryCount: notIn,
      lastRefreshedAt: r.last_refreshed_at,
      refreshStatus: r.refresh_status,
      refreshError: r.refresh_error,
      goneAt: r.gone_at,
    };
  }

  function prefillOf(r: CollectionRow): Prefill {
    let parsed: unknown = [];
    try {
      parsed = JSON.parse(r.prefill_values);
    } catch {
      // keep []
    }
    const values = Array.isArray(parsed)
      ? parsed.filter((x): x is number => Number.isInteger(x))
      : [];
    return { remember: !!r.prefill_remember, addTag: !!r.prefill_add_tag, valueIds: values };
  }

  function toItem(r: ItemRow, lib: LibraryState, previousVisitAt: string | null): CollectionItem {
    const { status, video } = statusOf(r.source_key, lib);
    const ytId = r.source_key.startsWith('youtube:') ? r.source_key.slice(8) : null;
    return {
      id: r.id,
      key: r.source_key,
      url: r.url,
      title: r.title,
      author: r.author,
      accountKey: r.account_key,
      durationMs: r.duration_ms,
      thumbUrl: `/api/collection-items/${r.id}/thumb`,
      part: r.part,
      partCount: r.part_count,
      status,
      isNew: isNewItem(r.first_seen_at, previousVisitAt),
      videoId: video && !video.deleted_at ? video.id : null,
      error:
        status === 'not-in-library'
          ? (lib.resolveErrors.get(r.source_key) ??
            (video && !video.deleted_at ? video.error : null))
          : null,
      preview: ytId
        ? { kind: 'embed', url: `https://www.youtube-nocookie.com/embed/${ytId}?autoplay=1` }
        : { kind: 'open', url: r.url },
    };
  }

  // ── Refresh jobs ──────────────────────────────────────────────────────────────────────────

  async function refreshJob(_job: JobRow, ctl: JobControl): Promise<string> {
    const p = ctl.payload<RefreshPayload>();
    const c = db().get<CollectionRow>('SELECT * FROM collections WHERE id = ?', p.collectionId);
    if (!c) return 'collection removed';
    const seq = c.refresh_seq + 1;
    db().run(
      "UPDATE collections SET refresh_seq = ?, refresh_status = 'running', refresh_error = NULL WHERE id = ?",
      seq,
      c.id,
    );
    let position = 0;
    let count = 0;
    let listedTitle: string | null = null;
    const upsert = (item: ListedItem) => {
      position++;
      count++;
      db().run(
        `INSERT INTO collection_items (collection_id, source_key, url, title, author, account_key, duration_ms,
           thumbnail_url, description, part, part_count, position, first_seen_at, seen_refresh, removed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT (collection_id, source_key) DO UPDATE SET url = excluded.url, title = excluded.title,
           author = excluded.author, account_key = excluded.account_key, duration_ms = excluded.duration_ms,
           thumbnail_url = excluded.thumbnail_url, description = excluded.description, part = excluded.part,
           part_count = excluded.part_count, position = excluded.position, seen_refresh = excluded.seen_refresh,
           removed_at = NULL`,
        c.id,
        item.key,
        item.url,
        item.title,
        item.author,
        accountKeyFor(c.site, item.accountId),
        item.durationMs,
        item.thumbnailUrl,
        item.description,
        item.part,
        item.partCount,
        position,
        now(),
        seq,
      );
    };
    try {
      if (c.site === 'youtube') {
        await s().signIn.withCookies(
          'youtube',
          async (cookies) => {
            const urls = c.kind === 'channel' ? [`${c.url}/videos`, `${c.url}/shorts`] : [c.url];
            for (const [i, url] of urls.entries()) {
              try {
                const r = await ctx.adapters.lister.youtube(url, { cookies, signal: ctl.signal });
                if (i === 0) listedTitle = r.title;
                r.items.forEach(upsert);
              } catch (e) {
                // A channel without Shorts is fine.
                if (i > 0 && /shorts|does not have|not exist|404/i.test(errorMessage(e))) continue;
                throw e;
              }
            }
          },
          { requireSignedIn: true },
        );
      } else {
        if (s().instagram.stop()) throw new Error('Instagram work is stopped');
        await s().signIn.withCookies(
          'instagram',
          (cookies) =>
            ctx.adapters.lister.instagram(c.url, {
              cookies,
              signal: ctl.signal,
              sleepRequest: sleepRange(
                s().settings.get('instagram.sleepMin'),
                s().settings.get('instagram.sleepMax'),
              ),
              ...(c.kind === 'account' ? { maxPosts: INSTAGRAM_ACCOUNT_MAX_POSTS } : {}),
              onItem: upsert,
            }),
          { requireSignedIn: true },
        );
      }
    } catch (e) {
      const message = errorMessage(e);
      const status: RefreshStatus =
        e instanceof SignedOutError
          ? 'signed-out'
          : e instanceof SignInError
            ? 'not-allowed'
            : s().instagram.stop() &&
                c.site === 'instagram' &&
                classifyToolError(message) === 'other'
              ? 'stopped'
              : refreshStatusFor(classifyToolError(message));
      db().run(
        'UPDATE collections SET refresh_status = ?, refresh_error = ?, last_refreshed_at = CASE WHEN ? > 0 THEN ? ELSE last_refreshed_at END WHERE id = ?',
        status === 'error' && count > 0 ? 'partial' : status,
        message.slice(0, 500),
        count,
        now(),
        c.id,
      );
      throw e;
    }
    // A complete listing: items it didn't see are gone from the site (COL-4).
    db().run(
      'UPDATE collection_items SET removed_at = ? WHERE collection_id = ? AND seen_refresh < ? AND removed_at IS NULL',
      now(),
      c.id,
      seq,
    );
    // Only a playlist takes its name from the listing. Other names are left alone: a sync may have renamed the
    // collection while it was being listed (COL-12).
    const listedName = c.kind === 'playlist' && listedTitle ? listedTitle : null;
    db().run(
      "UPDATE collections SET refresh_status = 'ok', refresh_error = NULL, last_refreshed_at = ?, name = COALESCE(?, name) WHERE id = ?",
      now(),
      listedName,
      c.id,
    );
    return `${count} items`;
  }

  /** "Find my playlists" (COL-2): your playlists from `feed/playlists`, plus Liked and Watch later. */
  async function discoverJob(_job: JobRow, ctl: JobControl): Promise<string> {
    ensureDefaults();
    const playlists = await s().signIn.withCookies(
      'youtube',
      (cookies) => ctx.adapters.lister.youtubePlaylists({ cookies, signal: ctl.signal }),
      { requireSignedIn: true },
    );
    const seen = new Set<string>();
    for (const p of playlists) {
      const parsed = youtubePlaylist(p.id);
      seen.add(parsed.externalId);
      db().run(
        `INSERT INTO collections (site, kind, external_id, name, owner, url, web_url, origin, created_at)
         VALUES ('youtube', ?, ?, ?, ?, ?, ?, 'account', ?)
         ON CONFLICT (site, kind, external_id) DO UPDATE SET name = excluded.name, owner = excluded.owner,
           hidden = CASE WHEN collections.origin = 'account' THEN 0 ELSE collections.hidden END`,
        parsed.kind,
        parsed.externalId,
        p.title,
        p.owner,
        parsed.url,
        parsed.webUrl,
        now(),
      );
    }
    // Playlists you deleted on YouTube disappear from the list (their items stay until you remove them).
    for (const r of db().all<{ id: number; external_id: string }>(
      "SELECT id, external_id FROM collections WHERE site = 'youtube' AND kind = 'playlist' AND origin = 'account' AND hidden = 0",
    )) {
      if (!seen.has(r.external_id))
        db().run('UPDATE collections SET hidden = 1 WHERE id = ?', r.id);
    }
    return `${playlists.length} playlists`;
  }

  // ── Actions ───────────────────────────────────────────────────────────────────────────────

  function validValueIds(ids: number[]): number[] {
    if (!ids.length) return [];
    const known = new Set(
      db()
        .all<{ id: number }>('SELECT id FROM category_values')
        .map((r) => r.id),
    );
    const bad = ids.filter((id) => !known.has(id));
    if (bad.length) throw badRequest(`Unknown category values: ${bad.join(', ')}`);
    return [...new Set(ids)];
  }

  const service = {
    registerJobs(): void {
      s().queue.register('collection-refresh', 'network', refreshJob);
      s().queue.register('collections-discover', 'network', discoverJob);
    },

    overview(): CollectionsOverview {
      ensureDefaults();
      const rows = db()
        .all<CollectionRow>('SELECT * FROM collections WHERE hidden = 0')
        .sort(
          (a, b) =>
            a.site.localeCompare(b.site) ||
            KIND_ORDER[a.kind] - KIND_ORDER[b.kind] ||
            displayName(a).localeCompare(displayName(b), undefined, { sensitivity: 'base' }),
        );
      const lib = libraryState(null);
      const byCollection = new Map<number, ItemRow[]>();
      for (const i of db().all<ItemRow>(
        'SELECT * FROM collection_items WHERE removed_at IS NULL ORDER BY position',
      )) {
        const list = byCollection.get(i.collection_id) ?? [];
        list.push(i);
        byCollection.set(i.collection_id, list);
      }
      return {
        collections: rows.map((r) => summary(r, byCollection.get(r.id) ?? [], lib)),
        signIn: s().signIn.status(),
        instagramStop: s().instagram.stop(),
        discovering: !!db().get(
          `SELECT 1 FROM jobs WHERE type = 'collections-discover' AND status IN ${ACTIVE}`,
        ),
      };
    },

    detail(id: number): CollectionDetail {
      const r = requireCollection(id);
      const lib = libraryState(id);
      return {
        ...summary(r, liveItems(id), lib),
        prefill: prefillOf(r),
        previousVisitAt: r.previous_visit_at,
      };
    },

    items(id: number, filter: 'all' | 'not-in-library' = 'all'): CollectionItemsPage {
      const r = requireCollection(id);
      const lib = libraryState(id);
      const all = liveItems(id).map((i) => toItem(i, lib, r.previous_visit_at));
      return {
        items: filter === 'all' ? all : all.filter((i) => i.status === 'not-in-library'),
        counts: {
          all: all.length,
          notInLibrary: all.filter((i) => i.status === 'not-in-library').length,
          new: all.filter((i) => i.isNew).length,
        },
        refreshStatus: r.refresh_status,
        refreshError: r.refresh_error,
        lastRefreshedAt: r.last_refreshed_at,
      };
    },

    /** Adds a pasted page (COL-2, COL-3); an existing one is returned (and shown again if hidden). */
    add(url: string): { id: number; created: boolean } {
      const p = parseCollectionUrl(url);
      if (!p)
        throw badRequest(
          'Paste a YouTube playlist or channel, or an Instagram account or saved collection',
        );
      const existing = db().get<{ id: number }>(
        'SELECT id FROM collections WHERE site = ? AND kind = ? AND external_id = ?',
        p.site,
        p.kind,
        p.externalId,
      );
      if (existing) {
        db().run('UPDATE collections SET hidden = 0 WHERE id = ?', existing.id);
        return { id: existing.id, created: false };
      }
      const name =
        p.name ??
        (p.kind === 'channel'
          ? p.externalId.replace(/^(c|user)\//, '')
          : p.kind === 'playlist'
            ? 'Playlist'
            : p.externalId);
      const id = db().run(
        `INSERT INTO collections (site, kind, external_id, name, url, web_url, origin, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pasted', ?)`,
        p.site,
        p.kind,
        p.externalId,
        name,
        p.url,
        p.webUrl,
        now(),
      ).lastInsertRowid;
      service.tryRefresh(id);
      return { id, created: true };
    },

    update(id: number, patch: { name?: string | null; prefill?: Prefill }): CollectionDetail {
      const r = requireCollection(id);
      if (patch.name !== undefined) {
        const name = patch.name?.trim() || null;
        db().run(
          'UPDATE collections SET custom_name = ? WHERE id = ?',
          name === r.name ? null : name,
          id,
        );
      }
      if (patch.prefill) service.savePrefill(id, patch.prefill);
      return service.detail(id);
    },

    /** Remembers (or forgets) the pre-fill choices of a collection (COL-7). */
    savePrefill(id: number, prefill: Prefill): void {
      if (prefill.remember) {
        db().run(
          'UPDATE collections SET prefill_remember = 1, prefill_add_tag = ?, prefill_values = ? WHERE id = ?',
          prefill.addTag ? 1 : 0,
          JSON.stringify(validValueIds(prefill.valueIds)),
          id,
        );
      } else {
        db().run(
          "UPDATE collections SET prefill_remember = 0, prefill_add_tag = 0, prefill_values = '[]' WHERE id = ?",
          id,
        );
      }
    },

    /**
     * Pasted collections are deleted; the ones from your account are hidden. Instagram saved collections are always
     * hidden, so a sync doesn't bring them back (COL-3, COL-12).
     */
    remove(id: number): void {
      const r = requireCollection(id);
      const savedCollection = r.site === 'instagram' && r.kind === 'collection';
      if (r.origin === 'pasted' && !savedCollection) {
        db().run('DELETE FROM collections WHERE id = ?', id);
      } else {
        db().run('UPDATE collections SET hidden = 1 WHERE id = ?', id);
      }
    },

    /**
     * Sync of your Instagram saved collections from the list read on your Saved page (COL-12). Adds, renames and
     * marks gone by Instagram collection ID; never deletes, never lists, never calls Instagram.
     */
    instagramSync(req: InstagramSyncRequest): InstagramSyncResult {
      const incoming: IncomingSavedCollection[] = req.collections.map((c, i) => {
        const p = parseCollectionUrl(c.url);
        if (!p || p.site !== 'instagram' || p.kind !== 'collection') {
          throw badRequest(
            `Collection ${i + 1} is not a saved-collection link: ${c.url.slice(0, 200)}`,
          );
        }
        const name = c.name.replace(/\s+/g, ' ').trim();
        if (!name) throw badRequest(`Collection ${i + 1} has no name`);
        const owner =
          /^https:\/\/www\.instagram\.com\/([^/]+)\/saved\//.exec(p.webUrl)?.[1] ?? null;
        return { externalId: p.externalId, name, url: p.url, webUrl: p.webUrl, owner };
      });
      const stored = db()
        .all<CollectionRow>(
          "SELECT * FROM collections WHERE site = 'instagram' AND kind = 'collection' ORDER BY id",
        )
        .map((r) => ({
          rowId: r.id,
          externalId: r.external_id,
          name: r.name,
          customName: r.custom_name,
          goneAt: r.gone_at,
          hidden: !!r.hidden,
        }));
      let plan;
      try {
        plan = planInstagramSync(stored, incoming, req.complete);
      } catch (e) {
        if (e instanceof SyncPlanError) throw badRequest(e.message);
        throw e;
      }
      const at = now();
      db().tx(() => {
        for (const c of plan.add) {
          // Not listed now: like any collection never listed, it's listed when first opened (COL-9).
          db().run(
            `INSERT INTO collections (site, kind, external_id, name, owner, url, web_url, origin, created_at)
             VALUES ('instagram', 'collection', ?, ?, ?, ?, ?, 'account', ?)`,
            c.externalId,
            c.name,
            c.owner,
            c.url,
            c.webUrl,
            at,
          );
        }
        for (const u of plan.update) {
          db().run(
            `UPDATE collections SET name = ?, custom_name = ?, owner = COALESCE(?, owner), url = ?, web_url = ?,
               gone_at = NULL WHERE id = ?`,
            u.name,
            u.customName,
            u.owner,
            u.url,
            u.webUrl,
            u.rowId,
          );
        }
        for (const rowId of plan.gone) {
          db().run('UPDATE collections SET gone_at = ? WHERE id = ?', at, rowId);
        }
      });
      const r = plan.result;
      ctx.log.info(
        {
          added: r.added.length,
          renamed: r.renamed.length,
          gone: r.gone.length,
          back: r.back.length,
          unchanged: r.unchanged,
          complete: req.complete,
        },
        'Instagram saved collections synced',
      );
      return r;
    },

    /** Queues a listing (COL-9). Refused while Instagram work is stopped (COL-10). */
    refresh(id: number): number {
      const r = requireCollection(id);
      if (r.site === 'instagram' && s().instagram.stop()) {
        throw conflict('Instagram work is stopped. Resume it first.');
      }
      const active = activeRefresh(id);
      if (active) return active;
      db().run("UPDATE collections SET refresh_status = 'queued' WHERE id = ?", id);
      return s().queue.enqueue('collection-refresh', null, {
        collectionId: id,
        site: r.site,
      } satisfies RefreshPayload);
    },

    /** Like refresh, but quietly does nothing while Instagram is stopped. */
    tryRefresh(id: number): number | null {
      try {
        return service.refresh(id);
      } catch (e) {
        if (e instanceof Error && /stopped/i.test(e.message)) {
          db().run("UPDATE collections SET refresh_status = 'stopped' WHERE id = ?", id);
          return null;
        }
        throw e;
      }
    },

    /** "Find my playlists" (COL-2). */
    discover(): number {
      ensureDefaults();
      const active = db().get<{ id: number }>(
        `SELECT id FROM jobs WHERE type = 'collections-discover' AND status IN ${ACTIVE}`,
      );
      return active?.id ?? s().queue.enqueue('collections-discover', null, { site: 'youtube' });
    },

    /** Opening a collection (COL-4); a collection never listed is refreshed now (COL-9). */
    visit(id: number): CollectionDetail {
      const r = requireCollection(id);
      const v = nextVisit(
        { lastVisitAt: r.last_visit_at, previousVisitAt: r.previous_visit_at },
        ctx.adapters.clock.now(),
      );
      db().run(
        'UPDATE collections SET last_visit_at = ?, previous_visit_at = ? WHERE id = ?',
        v.lastVisitAt,
        v.previousVisitAt,
        id,
      );
      if (r.refresh_status === 'never' && !activeRefresh(id)) service.tryRefresh(id);
      return service.detail(id);
    },

    /**
     * Download or add as link (COL-6, COL-11) one item, a selection, or all items not in the library, with the
     * pre-fill (COL-7). Linked items are upgraded on download (LNK-5); videos in the app trash are restored.
     */
    act(
      id: number,
      req: {
        mode: AddMode;
        itemIds?: number[] | undefined;
        all?: boolean | undefined;
        prefill: Prefill;
      },
    ): CollectionActResult {
      const c = requireCollection(id);
      const valueIds = validValueIds(req.prefill.valueIds);
      service.savePrefill(id, { ...req.prefill, valueIds });
      const tags = req.prefill.addTag ? [displayName(c)] : [];
      const applyPrefill = (videoId: string) => {
        if (tags.length || valueIds.length) {
          s().videos.bulk({ ids: [videoId], addTags: tags, addValues: valueIds });
        }
      };
      const lib = libraryState(id);
      let items = liveItems(id);
      if (req.all) {
        items = items.filter((i) => statusOf(i.source_key, lib).status === 'not-in-library');
      } else {
        const wanted = new Set(req.itemIds ?? []);
        if (!wanted.size) throw badRequest('Choose items');
        items = items.filter((i) => wanted.has(i.id));
      }
      const result: CollectionActResult = { queued: 0, upgraded: 0, restored: 0, skipped: 0 };
      for (const item of items) {
        const st = statusOf(item.source_key, lib);
        if (st.status === 'queued') {
          result.skipped++;
          continue;
        }
        let videoId = st.video?.id ?? null;
        let restored = false;
        if (st.video?.deleted_at) {
          const t = db().get<{ id: number }>(
            "SELECT id FROM trash_items WHERE video_id = ? AND kind = 'video' ORDER BY id DESC LIMIT 1",
            st.video.id,
          );
          if (t) {
            s().trash.restore(t.id);
            restored = true;
            result.restored++;
          } else {
            videoId = null;
          }
        }
        if (videoId) {
          const row = s().videos.require(videoId);
          if (req.mode === 'download' && !row.has_file && row.source_url) {
            s().processing.startDownload(row.id);
            result.upgraded++;
          } else if (req.mode === 'link' && !row.has_file && row.kind !== 'linked') {
            // A download that failed: keep it as a link instead.
            s().videos.patch(row.id, { kind: 'linked', status: 'linked', error: null });
            s().queue.enqueue('link-thumb', row.id);
            result.upgraded++;
          } else if (!restored) {
            result.skipped++; // already in the library as asked: left as it is (COL-7)
            continue;
          }
          applyPrefill(row.id);
          continue;
        }
        s().queue.enqueue('resolve', null, {
          url: item.url,
          mode: req.mode,
          key: item.source_key,
          site: c.site,
          prefill: { tags, valueIds },
          titleHint: c.site === 'instagram' ? item.title : null,
        } satisfies ResolvePayload);
        lib.resolveActive.add(item.source_key);
        result.queued++;
      }
      return result;
    },

    /** Accounts the items come from, with their teacher link (COL-8). */
    accounts(id: number): CollectionAccount[] {
      const c = requireCollection(id);
      const links = new Map(
        s()
          .accounts.list()
          .map((l) => [l.accountKey, l]),
      );
      return db()
        .all<{ account_key: string; name: string | null; n: number }>(
          `SELECT account_key, MIN(author) AS name, COUNT(*) AS n FROM collection_items
           WHERE collection_id = ? AND removed_at IS NULL AND account_key IS NOT NULL
           GROUP BY account_key ORDER BY n DESC, name LIMIT 50`,
          id,
        )
        .map((r) => ({
          accountKey: r.account_key,
          site: c.site,
          name: r.name ?? r.account_key,
          itemCount: r.n,
          link: links.get(r.account_key) ?? null,
        }));
    },

    /** Cached thumbnail of an item (fetched once, at most 3 at a time). Null when there is none. */
    async thumbnail(itemId: number): Promise<{ file: string; type: string } | null> {
      const item = db().get<{ thumbnail_url: string | null }>(
        'SELECT thumbnail_url FROM collection_items WHERE id = ?',
        itemId,
      );
      if (!item) throw notFound('Item');
      const file = join(thumbDir(), String(itemId));
      if (!existsSync(file)) {
        if (!item.thumbnail_url) return null;
        while (thumbFetches >= 3) await new Promise<void>((r) => thumbWaiters.push(r));
        thumbFetches++;
        try {
          if (!existsSync(file)) {
            mkdirSync(thumbDir(), { recursive: true });
            const tmp = `${file}.part`;
            try {
              await ctx.adapters.images.fetch(item.thumbnail_url, tmp);
              renameSync(tmp, file);
            } catch (e) {
              rmSync(tmp, { force: true });
              ctx.log.debug({ itemId, err: errorMessage(e) }, 'thumbnail not fetched');
              return null;
            }
          }
        } finally {
          thumbFetches--;
          thumbWaiters.shift()?.();
        }
      }
      const head = readFileSync(file).subarray(0, 12);
      const type =
        head[0] === 0x89 && head[1] === 0x50
          ? 'image/png'
          : head.subarray(8, 12).toString('latin1') === 'WEBP'
            ? 'image/webp'
            : 'image/jpeg';
      return { file, type };
    },
  };
  return service;
}

export type CollectionsService = ReturnType<typeof createCollectionsService>;
