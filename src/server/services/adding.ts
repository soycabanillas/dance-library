// Adding videos by link (ADD-1, ADD-2, ADD-3) as downloads or as links only (LNK-1), with duplicate
// detection by source key (ADD-7, LNK-6).
import type { AppContext } from '../context.ts';
import type { ProbeVideo } from '../adapters/types.ts';
import {
  parseSourceUrl,
  siteFromExtractor,
  sourceKeyFromInfo,
  splitPastedLinks,
} from '../../shared/source-url.ts';
import type { AddMode, AddResultItem, CollectionSite } from '../../shared/types.ts';
import { accountKeyFor } from '../domain/collections.ts';
import type { JobControl, JobRow } from './queue.ts';

export interface ResolvePayload {
  url: string;
  mode: AddMode;
  /** Source key known before resolving (from the URL), for duplicate checks while queued. */
  key: string | null;
  /** Phase 2: the collection's site, used by the Instagram stop (COL-10). */
  site?: CollectionSite;
  /** Phase 2: tags and category values to add to the new video (COL-7). */
  prefill?: { tags: string[]; valueIds: number[] };
  /** Phase 2: a better title than yt-dlp's "Video by …" for Instagram posts (the caption's first line). */
  titleHint?: string | null;
}

type Extras = Pick<ResolvePayload, 'prefill' | 'titleHint'>;

export function createAddingService(ctx: AppContext) {
  const videos = () => ctx.services.videos;

  /** Key of a video that is waiting to be resolved, so pasting twice doesn't add twice. */
  function queuedResolveFor(key: string): boolean {
    return !!ctx.db.get(
      "SELECT 1 FROM jobs WHERE type = 'resolve' AND status IN ('queued','running','paused') AND json_extract(payload, '$.key') = ?",
      key,
    );
  }

  function createFromProbe(info: ProbeVideo, mode: AddMode, extras: Extras = {}): string {
    const key = sourceKeyFromInfo(info.extractorKey, info.id);
    const site = siteFromExtractor(info.extractorKey);
    const account = accountKeyFor(site, info.channelId);
    const title =
      extras.titleHint && /^(video|post) by /i.test(info.title) ? extras.titleHint : info.title;
    const id = videos().create({
      kind: mode === 'link' ? 'linked' : 'local',
      status: mode === 'link' ? 'linked' : 'pending',
      title,
      source_url: info.url,
      source_site: site,
      source_key: key,
      source_account: account,
      source_title: info.title,
      source_channel: info.channel,
      source_upload_date: info.uploadDate,
      source_description: info.description,
      source_thumbnail_url: info.thumbnailUrl,
      recorded_at: info.uploadDate,
      duration_ms: info.durationMs,
    });
    // YouTube chapters become markers (ADD-3, LNK-2).
    for (const c of info.chapters) {
      ctx.services.annotations.addMarker(id, c.startMs, c.title, 'chapter');
    }
    // The account's teacher (COL-8) and the collection's pre-fill (COL-7).
    const teacher = ctx.services.accounts.teacherFor(account);
    const valueIds = [...(extras.prefill?.valueIds ?? []), ...(teacher ? [teacher] : [])];
    const tags = extras.prefill?.tags ?? [];
    if (valueIds.length || tags.length) {
      const known = new Set(
        ctx.db.all<{ id: number }>('SELECT id FROM category_values').map((r) => r.id),
      );
      videos().bulk({ ids: [id], addValues: valueIds.filter((v) => known.has(v)), addTags: tags });
    }
    if (mode === 'link') ctx.services.queue.enqueue('link-thumb', id);
    else ctx.services.queue.enqueue('download', id);
    return id;
  }

  /** Resolves a link with metadata-only yt-dlp; playlists fan out into one resolve per entry. */
  async function resolve(job: JobRow, ctl: JobControl): Promise<string> {
    const p = ctl.payload<ResolvePayload>();
    const site = p.site ?? parseSourceUrl(p.url)?.site ?? null;
    const info = await ctx.services.signIn.forSource(site, (opts) =>
      ctx.adapters.downloader.probe(p.url, ctl.signal, opts),
    );
    if (info.kind === 'playlist') {
      let added = 0;
      let dupes = 0;
      for (const e of info.entries) {
        const parsed = parseSourceUrl(e.url);
        const key =
          parsed?.key ?? (e.id && e.extractorKey ? sourceKeyFromInfo(e.extractorKey, e.id) : null);
        if (key && (videos().findBySourceKey(key) || queuedResolveFor(key))) {
          dupes++;
          continue;
        }
        ctx.services.queue.enqueue('resolve', null, {
          url: parsed?.url ?? e.url,
          mode: p.mode,
          key,
          ...(p.site ? { site: p.site } : {}),
          ...(p.prefill ? { prefill: p.prefill } : {}),
        } satisfies ResolvePayload);
        added++;
      }
      return `playlist: ${added} added, ${dupes} already in library`;
    }
    const key = sourceKeyFromInfo(info.extractorKey, info.id);
    const existing = videos().findBySourceKey(key);
    if (existing) return `duplicate of ${existing.id}`;
    const id = createFromProbe(info, p.mode, { prefill: p.prefill, titleHint: p.titleHint });
    ctx.db.run('UPDATE jobs SET video_id = ? WHERE id = ?', id, job.id);
    return id;
  }

  const service = {
    registerJobs(): void {
      ctx.services.queue.register('resolve', 'network', resolve);
    },

    /** Handles pasted text: one result per link. */
    addUrls(text: string, mode: AddMode): AddResultItem[] {
      const results: AddResultItem[] = [];
      const seen = new Set<string>();
      for (const input of splitPastedLinks(text)) {
        const parsed = parseSourceUrl(input);
        if (!parsed) {
          results.push({ input, status: 'invalid' });
          continue;
        }
        if (parsed.key) {
          const existing = videos().findBySourceKey(parsed.key);
          if (existing) {
            results.push({
              input,
              status: 'duplicate',
              videoId: existing.id,
              title: existing.title,
            });
            continue;
          }
          if (seen.has(parsed.key) || queuedResolveFor(parsed.key)) {
            results.push({ input, status: 'duplicate' });
            continue;
          }
          seen.add(parsed.key);
        }
        const jobId = ctx.services.queue.enqueue('resolve', null, {
          url: parsed.url,
          mode,
          key: parsed.key,
        } satisfies ResolvePayload);
        results.push({ input, status: 'queued', jobId });
      }
      return results;
    },
  };
  return service;
}

export type AddingService = ReturnType<typeof createAddingService>;
