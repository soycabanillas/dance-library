// Careful with Instagram (COL-10): spacing between Instagram jobs, and a stop when Instagram asks to verify the
// account, to slow down, or to sign in again. Nothing is retried until you press Resume.
import type { AppContext } from '../context.ts';
import { classifyToolError, instagramSpacingMs } from '../domain/collections.ts';
import { parseSourceUrl } from '../../shared/source-url.ts';
import type { InstagramStop, InstagramStopKind } from '../../shared/types.ts';
import type { JobPolicy, JobRow } from './queue.ts';

const STOP_KINDS = new Set<string>(['challenge', 'rate-limited', 'signed-out']);

export function createInstagramService(ctx: AppContext) {
  /** Site a network job talks to (null when it doesn't call a site's API). */
  function siteOf(job: JobRow): string | null {
    let payload: { site?: string; url?: string } = {};
    try {
      payload = JSON.parse(job.payload) as typeof payload;
    } catch {
      // empty payload
    }
    switch (job.type) {
      case 'collection-refresh':
        return payload.site ?? null;
      case 'collections-discover':
        return 'youtube';
      case 'resolve':
        return payload.site ?? (payload.url ? (parseSourceUrl(payload.url)?.site ?? null) : null);
      case 'download': {
        if (!job.video_id) return null;
        return (
          ctx.db.get<{ s: string | null }>(
            'SELECT source_site AS s FROM videos WHERE id = ?',
            job.video_id,
          )?.s ?? null
        );
      }
      default:
        return null;
    }
  }

  const service = {
    stop(): InstagramStop | null {
      return ctx.services.settings.get('instagram.stop');
    },

    /** Stops all Instagram work (COL-10): waiting jobs are paused, refreshes refused. */
    trigger(kind: InstagramStopKind, message: string): void {
      if (service.stop()) return;
      const stop: InstagramStop = {
        kind,
        message: message.replace(/\s+/g, ' ').trim().slice(0, 300),
        at: ctx.adapters.clock.now().toISOString(),
      };
      ctx.services.settings.set('instagram.stop', stop);
      const paused = ctx.services.queue.pauseSite('instagram');
      ctx.db.run(
        "UPDATE collections SET refresh_status = 'stopped' WHERE site = 'instagram' AND refresh_status IN ('queued', 'running')",
      );
      if (kind === 'signed-out') ctx.services.signIn.markSignedOut('instagram');
      ctx.log.warn({ kind, paused }, 'Instagram work stopped');
    },

    /** "Resume Instagram": clears the stop and puts the paused jobs back (COL-10). */
    resume(): { resumed: number } {
      ctx.services.settings.set('instagram.stop', null);
      ctx.db.run(
        "UPDATE collections SET refresh_status = 'queued' WHERE site = 'instagram' AND refresh_status = 'stopped' AND EXISTS (SELECT 1 FROM jobs j WHERE j.type = 'collection-refresh' AND j.status = 'paused' AND json_extract(j.payload, '$.collectionId') = collections.id)",
      );
      // Lists refused while stopped and never listed: the next visit lists them (COL-9).
      ctx.db.run(
        "UPDATE collections SET refresh_status = 'never' WHERE site = 'instagram' AND refresh_status = 'stopped' AND last_refreshed_at IS NULL",
      );
      const resumed = ctx.services.queue.resumeStopped('instagram');
      ctx.log.info({ resumed }, 'Instagram work resumed');
      return { resumed };
    },

    policy(): JobPolicy {
      return {
        siteOf,
        isStopped: (site) => site === 'instagram' && service.stop() !== null,
        spacingAfterMs: (site) =>
          site === 'instagram'
            ? instagramSpacingMs(
                ctx.services.settings.get('instagram.spacingSeconds'),
                Math.random(),
              )
            : 0,
        onError: (_job, site, message) => {
          if (site !== 'instagram') return;
          const cls = classifyToolError(message);
          if (STOP_KINDS.has(cls)) service.trigger(cls as InstagramStopKind, message);
        },
      };
    },
  };
  return service;
}

export type InstagramService = ReturnType<typeof createInstagramService>;
