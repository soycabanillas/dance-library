// Clip parts (CLP-1, CLP-2). Pure.
import type { ClipPart } from '../../shared/types.ts';

export const MIN_CLIP_MS = 500;

export interface PartError {
  index: number;
  reason: 'order' | 'range' | 'short';
}

export function validateParts(parts: readonly ClipPart[], durationMs: number): PartError[] {
  const errors: PartError[] = [];
  parts.forEach((p, index) => {
    if (!(p.endMs > p.startMs)) errors.push({ index, reason: 'order' });
    else if (p.startMs < 0 || p.endMs > durationMs + 1) errors.push({ index, reason: 'range' });
    else if (p.endMs - p.startMs < MIN_CLIP_MS) errors.push({ index, reason: 'short' });
  });
  return errors;
}

export function clipTitle(original: string, n: number): string {
  return `${original} – part ${n}`;
}

/** Items (markers or loops) that fall inside a part, with times shifted to the clip's timeline. */
export function shiftIntoPart<T extends { timeMs: number }>(
  items: readonly T[],
  part: ClipPart,
): T[] {
  return items
    .filter((m) => m.timeMs >= part.startMs && m.timeMs <= part.endMs)
    .map((m) => ({ ...m, timeMs: m.timeMs - part.startMs }));
}

export function shiftLoopsIntoPart<T extends { startMs: number; endMs: number }>(
  loops: readonly T[],
  part: ClipPart,
): T[] {
  return loops
    .filter((l) => l.startMs >= part.startMs && l.endMs <= part.endMs)
    .map((l) => ({ ...l, startMs: l.startMs - part.startMs, endMs: l.endMs - part.startMs }));
}
