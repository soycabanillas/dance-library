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
import type { AddMode, AddResultItem } from '../../shared/types.ts';
import type { JobControl, JobRow } from './queue.ts';

export interface ResolvePayload {
  url: string;
  mode: AddMode;
  /** Source key known before resolving (from the URL), for duplicate checks while queued. */
  key: string | null;
}

export function createAddingService(ctx: AppContext) {
  const videos = () => ctx.services.videos;

  /** Key of a video that is waiting to be resolved, so pasting twice doesn't add twice. */
  function queuedResolveFor(key: string): boolean {
    return !!ctx.db.get(
      "SELECT 1 FROM jobs WHERE type = 'resolve' AND status IN ('queued','running','paused') AND json_extract(payload, '$.key') = ?",
      key,
    );
  }

  function createFromProbe(info: ProbeVideo, mode: AddMode): string {
    const key = sourceKeyFromInfo(info.extractorKey, info.id);
    const id = videos().create({
      kind: mode === 'link' ? 'linked' : 'local',
      status: mode === 'link' ? 'linked' : 'pending',
      title: info.title,
      source_url: info.url,
      source_site: siteFromExtractor(info.extractorKey),
      source_key: key,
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
    if (mode === 'link') ctx.services.queue.enqueue('link-thumb', id);
    else ctx.services.queue.enqueue('download', id);
    return id;
  }

  /** Resolves a link with metadata-only yt-dlp; playlists fan out into one resolve per entry. */
  async function resolve(job: JobRow, ctl: JobControl): Promise<string> {
    const p = ctl.payload<ResolvePayload>();
    const info = await ctx.adapters.downloader.probe(p.url, ctl.signal);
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
        } satisfies ResolvePayload);
        added++;
      }
      return `playlist: ${added} added, ${dupes} already in library`;
    }
    const key = sourceKeyFromInfo(info.extractorKey, info.id);
    const existing = videos().findBySourceKey(key);
    if (existing) return `duplicate of ${existing.id}`;
    const id = createFromProbe(info, p.mode);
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
