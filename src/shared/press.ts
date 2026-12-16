// Press and hold on touch screens (PHN-3): a pure state machine, so the timing and movement rules are unit-tested
// without a browser. The card feeds it pointer events and a timer, and carries out the effects it returns.

/** How long a finger must rest before the preview plays. */
export const HOLD_MS = 400;
/** How far a finger may move (in CSS px) before the press counts as a scroll and is dropped. */
export const MOVE_TOLERANCE_PX = 10;

export type PressPhase = 'idle' | 'pressing' | 'holding';

export interface PressState {
  phase: PressPhase;
  /** Where the finger went down. */
  x: number;
  y: number;
}

export type PressInput =
  | { type: 'down'; x: number; y: number }
  | { type: 'move'; x: number; y: number }
  | { type: 'timer' }
  | { type: 'up' }
  | { type: 'cancel' };

/**
 * - startTimer / clearTimer: the HOLD_MS timer.
 * - showPreview / hidePreview: the muted looping preview.
 * - swallowClick: the click the browser may send after lifting must not open the video.
 */
export type PressEffect =
  'startTimer' | 'clearTimer' | 'showPreview' | 'hidePreview' | 'swallowClick';

export const PRESS_IDLE: PressState = { phase: 'idle', x: 0, y: 0 };

export function pressStep(
  s: PressState,
  input: PressInput,
): { state: PressState; effects: PressEffect[] } {
  const stay = { state: s, effects: [] as PressEffect[] };
  switch (input.type) {
    case 'down':
      // A second finger while one is down changes nothing.
      if (s.phase !== 'idle') return stay;
      return { state: { phase: 'pressing', x: input.x, y: input.y }, effects: ['startTimer'] };
    case 'move':
      if (s.phase !== 'pressing') return stay;
      if (Math.hypot(input.x - s.x, input.y - s.y) <= MOVE_TOLERANCE_PX) return stay;
      return { state: PRESS_IDLE, effects: ['clearTimer'] };
    case 'timer':
      // A timer from an earlier press that was already let go is ignored.
      if (s.phase !== 'pressing') return stay;
      return { state: { ...s, phase: 'holding' }, effects: ['showPreview'] };
    case 'up':
      if (s.phase === 'pressing') return { state: PRESS_IDLE, effects: ['clearTimer'] };
      if (s.phase === 'holding')
        return { state: PRESS_IDLE, effects: ['hidePreview', 'swallowClick'] };
      return stay;
    case 'cancel':
      if (s.phase === 'pressing') return { state: PRESS_IDLE, effects: ['clearTimer'] };
      if (s.phase === 'holding') return { state: PRESS_IDLE, effects: ['hidePreview'] };
      return stay;
  }
}
