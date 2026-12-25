// What phones keep offline (OFF-2): marks on videos plus the first N of the practice list.
import type { AppContext } from '../context.ts';
import { badRequest } from '../errors.ts';
import { offlineWaiting, offlineWanted, type OfflineCandidate } from '../domain/offline.ts';
import type { OfflineList } from '../../shared/offline.ts';
import { mediaUrls, type VideoRow } from './video-rows.ts';

export function createOfflineService(ctx: AppContext) {
  return {
    /**
     * `GET /api/offline`: every video devices should keep, with the reason, its size and media URLs, and the ones
     * they should keep their copy of although the Mac has no file to give right now (OFF-4.11).
     */
    list(): OfflineList {
      const practiceTopN = ctx.services.settings.get('offline.practiceTopN');
      const rows = ctx.db.all<VideoRow>(
        'SELECT * FROM videos WHERE deleted_at IS NULL AND (keep_offline = 1 OR practice_position IS NOT NULL)',
      );
      const candidates = rows.map((r): OfflineCandidate => {
        const { videoUrl, thumbUrl, previewUrl } = mediaUrls(r);
        return {
          id: r.id,
          title: r.title,
          kind: r.kind,
          status: r.status,
          keepOffline: r.keep_offline === 1,
          practicePosition: r.practice_position,
          deleted: r.deleted_at !== null,
          size: r.file_size,
          videoUrl,
          thumbUrl,
          previewUrl,
        };
      });
      const items = offlineWanted(candidates, practiceTopN);
      const waiting = offlineWaiting(candidates, practiceTopN);
      return { practiceTopN, items, waiting };
    },

    /** Marks or unmarks videos. Linked videos can't be kept offline: one alone is refused, in bulk they're skipped. */
    setKeep(ids: string[], keep: boolean, opts: { strict?: boolean } = {}): number {
      let n = 0;
      ctx.db.tx(() => {
        for (const id of ids) {
          const r = ctx.services.videos.require(id);
          if (keep && r.kind === 'linked') {
            if (opts.strict) throw badRequest('Only downloaded videos can be kept offline');
            continue;
          }
          ctx.db.run('UPDATE videos SET keep_offline = ? WHERE id = ?', keep ? 1 : 0, id);
          n++;
        }
      });
      return n;
    },
  };
}
