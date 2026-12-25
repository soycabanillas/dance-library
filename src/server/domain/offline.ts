// Which videos devices keep offline (OFF-2): marked ones plus the first N of the practice list, if they can be kept.
import type { OfflineItem, OfflineReason, OfflineWaiting } from '../../shared/offline.ts';
import type { VideoKind, VideoStatus } from '../../shared/types.ts';

export const MAX_PRACTICE_TOP_N = 100;

export interface OfflineCandidate {
  id: string;
  title: string;
  kind: VideoKind;
  status: VideoStatus;
  keepOffline: boolean;
  practicePosition: number | null;
  deleted: boolean;
  /** The library knows that this video's file is missing (a restore couldn't read it, BAK-4.16). */
  fileMissing: boolean;
  size: number | null;
  videoUrl: string | null;
  thumbUrl: string | null;
  previewUrl: string | null;
}

/** Only a downloaded, ready video that isn't in the trash has a file a phone can keep. */
export function canKeepOffline(
  c: Pick<OfflineCandidate, 'kind' | 'status' | 'deleted' | 'videoUrl'>,
): boolean {
  return c.kind === 'local' && c.status === 'ready' && !c.deleted && !!c.videoUrl;
}

/** The automatic set: who has the first `topN` places of the practice list, linked videos included. */
function practiceTop(candidates: OfflineCandidate[], topN: number): Set<string> {
  const n = Math.max(0, Math.min(MAX_PRACTICE_TOP_N, Math.floor(topN)));
  return new Set(
    candidates
      .filter((c) => c.practicePosition !== null && !c.deleted)
      .sort((a, b) => a.practicePosition! - b.practicePosition!)
      .slice(0, n)
      .map((c) => c.id),
  );
}

const reasonOf = (c: OfflineCandidate, top: Set<string>): OfflineReason | null =>
  top.has(c.id) ? (c.keepOffline ? 'both' : 'practice') : c.keepOffline ? 'marked' : null;

/** A downloaded video, not in the trash, that has no file to give right now. */
const withoutFile = (c: OfflineCandidate): boolean =>
  c.kind === 'local' && !c.deleted && !canKeepOffline(c);

/**
 * The videos a device should still keep that have no file to give right now (OFF-2.9): downloaded ones, not in the
 * trash, marked or in the automatic set, whose file is missing, in error, or being downloaded or shrunk. A device
 * leaves its copy of these alone (OFF-4.11): it may be the last copy. A video made a link only isn't one of them.
 */
export function offlineWaiting(candidates: OfflineCandidate[], topN: number): OfflineWaiting[] {
  const top = practiceTop(candidates, topN);
  const waiting: OfflineWaiting[] = [];
  for (const c of candidates) {
    const reason = reasonOf(c, top);
    if (reason && withoutFile(c))
      waiting.push({ id: c.id, reason, practicePosition: c.practicePosition });
  }
  return waiting;
}

/**
 * The videos devices shouldn't keep (OFF-2.9), out of every video of the library: the only copies a device removes
 * (OFF-4.6). In the trash, neither marked nor in the automatic set, or a link. Never a video whose file the Mac is
 * missing, unless it's in the trash: a device's copy may be the last one (OFF-4.15). That is a downloaded video
 * without a file, marked or not, and also one that became a link while the library still knows its file is missing.
 */
export function offlineUnwanted(candidates: OfflineCandidate[], topN: number): string[] {
  const top = practiceTop(candidates, topN);
  const missesFile = (c: OfflineCandidate) => c.fileMissing || (c.kind === 'local' && !c.videoUrl);
  return candidates
    .filter((c) => c.deleted || (!missesFile(c) && (c.kind !== 'local' || !reasonOf(c, top))))
    .map((c) => c.id);
}

/**
 * The list `GET /api/offline` returns. The automatic set is the first `topN` places of the practice list; a linked
 * video in one of those places just isn't kept (the next one doesn't move up). Practice videos come first, in list
 * order, then the other marked ones by title.
 */
export function offlineWanted(candidates: OfflineCandidate[], topN: number): OfflineItem[] {
  const top = practiceTop(candidates, topN);
  const items: OfflineItem[] = [];
  for (const c of candidates) {
    if (!canKeepOffline(c)) continue;
    const reason = reasonOf(c, top);
    if (!reason) continue;
    items.push({
      id: c.id,
      title: c.title,
      reason,
      practicePosition: c.practicePosition,
      size: c.size ?? 0,
      videoUrl: c.videoUrl!,
      thumbUrl: c.thumbUrl,
      previewUrl: c.previewUrl,
    });
  }
  return items.sort((a, b) => {
    const pa = a.reason === 'marked' ? Number.POSITIVE_INFINITY : a.practicePosition!;
    const pb = b.reason === 'marked' ? Number.POSITIVE_INFINITY : b.practicePosition!;
    if (pa !== pb) return pa - pb;
    return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
  });
}
