// Pure player logic (PLY-2, PLY-3, PLY-5, PLY-6). Used by the browser player; unit-tested in Node.

export const SPEEDS = [0.25, 0.5, 0.6, 0.7, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5] as const;
export const MIN_SPEED = 0.25;
export const MAX_SPEED = 1.5;

export function clampSpeed(s: number): number {
  if (!Number.isFinite(s)) return 1;
  return Math.min(MAX_SPEED, Math.max(MIN_SPEED, s));
}

/** Next step up/down from the current speed (works for speeds between steps too). */
export function stepSpeed(current: number, dir: 1 | -1): number {
  const c = clampSpeed(current);
  if (dir > 0) return SPEEDS.find((s) => s > c + 1e-9) ?? MAX_SPEED;
  return [...SPEEDS].reverse().find((s) => s < c - 1e-9) ?? MIN_SPEED;
}

export interface AB {
  a: number | null;
  b: number | null;
}

/** Sets A or B; if B ends up before A they are swapped (PLY-3). Times in seconds. */
export function setPoint(ab: AB, which: 'a' | 'b', t: number): AB {
  const next = { ...ab, [which]: t };
  if (next.a !== null && next.b !== null && next.b < next.a) return { a: next.b, b: next.a };
  return next;
}

/** When looping, returns where to jump at time t, or null to keep playing. */
export function loopJump(t: number, ab: AB, enabled: boolean): number | null {
  if (!enabled || ab.a === null || ab.b === null || ab.b - ab.a < 0.05) return null;
  if (t >= ab.b || t < ab.a - 0.25) return ab.a;
  return null;
}

/** One frame back or forward (PLY-5). */
export function frameStep(t: number, fps: number | null, dir: 1 | -1, duration: number): number {
  const frame = 1 / (fps && fps > 0 ? fps : 30);
  return Math.min(Math.max(0, t + dir * frame), Math.max(0, duration - frame / 2));
}

export type PlayerAction =
  | 'togglePlay'
  | 'back5'
  | 'fwd5'
  | 'frameBack'
  | 'frameFwd'
  | 'mirror'
  | 'slower'
  | 'faster'
  | 'setA'
  | 'setB'
  | 'toggleLoop'
  | 'fullscreen';

/** Keyboard shortcuts (PLY-6). Ignored while typing or with Cmd/Ctrl/Alt. */
export function keyAction(e: {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  inTextField?: boolean;
}): PlayerAction | null {
  if (e.inTextField || e.metaKey || e.ctrlKey || e.altKey) return null;
  switch (e.key) {
    case ' ':
    case 'k':
    case 'K':
      return 'togglePlay';
    case 'ArrowLeft':
      return 'back5';
    case 'ArrowRight':
      return 'fwd5';
    case ',':
      return 'frameBack';
    case '.':
      return 'frameFwd';
    case 'm':
    case 'M':
      return 'mirror';
    case '[':
      return 'slower';
    case ']':
      return 'faster';
    case 'a':
    case 'A':
      return 'setA';
    case 'b':
    case 'B':
      return 'setB';
    case 'l':
    case 'L':
      return 'toggleLoop';
    case 'f':
    case 'F':
      return 'fullscreen';
    default:
      return null;
  }
}

/**
 * CSS `aspect-ratio` for a video's box, so the page doesn't move when the browser learns the video's size
 * (before that it lays the video out as 300×150). `auto` lets the file's own shape win once it is known.
 */
export function videoAspectRatio(width: number | null, height: number | null): string {
  return width && height && width > 0 && height > 0 ? `auto ${width} / ${height}` : 'auto 16 / 9';
}
