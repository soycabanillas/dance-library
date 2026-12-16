// Pure rules for collections (COL): item status, "new since last visit", tool error classification,
// account keys and Instagram pacing. No I/O; unit-tested in tests/unit/collections.test.ts.
import type { InstagramStopKind, ItemStatus, RefreshStatus } from '../../shared/types.ts';
import type { SourceSite } from '../../shared/source-url.ts';

export interface LibraryMatch {
  hasFile: boolean;
  kind: 'local' | 'linked';
  status: string;
  deleted: boolean;
}

/**
 * Status of a collection item against the library (COL-11):
 * - In queue: a resolve job for its key, or a download/shrink for its video, is waiting, running or paused;
 * - Downloaded: a video with a file;
 * - Linked: a link-only video;
 * - Not in library: no video, a video in the app trash, or a video whose download failed.
 */
export function itemStatus(input: {
  video: LibraryMatch | null;
  resolveActive: boolean;
  videoJobActive: boolean;
}): ItemStatus {
  if (input.resolveActive) return 'queued';
  const v = input.video;
  if (!v || v.deleted) return 'not-in-library';
  if (input.videoJobActive || ['pending', 'downloading', 'processing'].includes(v.status)) {
    return 'queued';
  }
  if (v.hasFile) return 'downloaded';
  if (v.kind === 'linked') return 'linked';
  return 'not-in-library';
}

/** Opening a collection again within this window continues the same visit (COL-4). */
export const SAME_VISIT_MS = 30 * 60 * 1000;

export interface VisitState {
  lastVisitAt: string | null;
  previousVisitAt: string | null;
}

/**
 * Records a visit (COL-4). A visit within SAME_VISIT_MS of the last one continues it (so reloading keeps the
 * badges); otherwise the last visit becomes the previous one.
 */
export function nextVisit(state: VisitState, now: Date): VisitState {
  const nowIso = now.toISOString();
  if (state.lastVisitAt && now.getTime() - new Date(state.lastVisitAt).getTime() < SAME_VISIT_MS) {
    return { lastVisitAt: nowIso, previousVisitAt: state.previousVisitAt };
  }
  return { lastVisitAt: nowIso, previousVisitAt: state.lastVisitAt };
}

/** "New since last visit": first seen after the previous visit; nothing is new on the first visit. */
export function isNewItem(firstSeenAt: string, previousVisitAt: string | null): boolean {
  return previousVisitAt !== null && firstSeenAt > previousVisitAt;
}

export type ToolErrorClass = InstagramStopKind | 'not-found' | 'other';

/**
 * What a tool error means (COL-1, COL-10). Instagram challenges, rate limits and login redirects stop all
 * Instagram work; nothing is retried.
 */
export function classifyToolError(message: string): ToolErrorClass {
  const m = message.toLowerCase();
  if (
    /challenge|checkpoint|verify (it's|its|it is) you|verify your account|suspicious (login|activity)|feedback_required|confirm (it's|its) you/.test(
      m,
    )
  ) {
    return 'challenge';
  }
  if (/\b429\b|too many requests|please wait a few minutes|rate.?limit/.test(m))
    return 'rate-limited';
  if (
    /redirect to login|login page|login required|log in to|not logged in|logged out|sign in to (instagram|continue)|\b401\b/.test(
      m,
    )
  ) {
    return 'signed-out';
  }
  if (/does not exist|not found|404|unavailable|no longer available/.test(m)) return 'not-found';
  return 'other';
}

/** Refresh status code for a failed refresh (shown translated by the client). */
export function refreshStatusFor(cls: ToolErrorClass): RefreshStatus {
  if (cls === 'challenge' || cls === 'rate-limited' || cls === 'signed-out') return cls;
  return 'error';
}

/**
 * YouTube errors that a retry with the sign-in can fix (COL-1): private, age-restricted, members-only.
 * Not the "confirm you're not a bot" check: retrying that with your account risks the account (ADR 0007).
 */
export function needsYouTubeSignIn(message: string): boolean {
  const m = message.toLowerCase();
  if (/not a bot/.test(m)) return false;
  return /private video|sign in to confirm your age|age.?restricted|members.?only|join this channel|available to this channel's members/.test(
    m,
  );
}

/** Account key for teacher links (COL-8): `youtube:channel:<id>`, `instagram:<username>`. */
export function accountKeyFor(
  site: SourceSite | 'file' | null,
  accountId: string | null,
): string | null {
  if (!accountId) return null;
  if (site === 'youtube' && /^UC[\w-]{10,}$/.test(accountId)) return `youtube:channel:${accountId}`;
  if (site === 'instagram' && /^[A-Za-z0-9._]{1,30}$/.test(accountId)) {
    return `instagram:${accountId.toLowerCase()}`;
  }
  return null;
}

/** Wait before the next Instagram job may start (COL-10): base × 1–1.5 at random. */
export function instagramSpacingMs(baseSeconds: number, random: number): number {
  return Math.max(0, baseSeconds) * 1000 * (1 + Math.min(1, Math.max(0, random)) * 0.5);
}

/** Validated gallery-dl sleep range (COL-10): at least 3 s, max ≥ min. */
export function sleepRange(min: number, max: number): [number, number] {
  const lo = Math.max(3, Number.isFinite(min) ? min : 8);
  const hi = Math.max(lo, Number.isFinite(max) ? max : 15);
  return [lo, hi];
}
