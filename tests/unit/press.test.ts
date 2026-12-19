// Press and hold on touch screens (PHN-3): the pure state machine behind card previews.
import { describe, expect, it } from 'vitest';
import {
  HOLD_MS,
  MOVE_TOLERANCE_PX,
  PRESS_IDLE,
  pressStep,
  type PressEffect,
  type PressInput,
  type PressState,
} from '../../src/shared/press.ts';

function run(inputs: PressInput[]): { state: PressState; effects: PressEffect[][] } {
  let state = PRESS_IDLE;
  const effects: PressEffect[][] = [];
  for (const i of inputs) {
    const r = pressStep(state, i);
    state = r.state;
    effects.push(r.effects);
  }
  return { state, effects };
}

describe('press and hold', () => {
  it('PHN-3.4: holds after 400 ms without moving more than 10 px', () => {
    expect(HOLD_MS).toBe(400);
    expect(MOVE_TOLERANCE_PX).toBe(10);
    const r = run([
      { type: 'down', x: 100, y: 100 },
      { type: 'move', x: 106, y: 108 },
      { type: 'timer' },
    ]);
    expect(r.effects).toEqual([['startTimer'], [], ['showPreview']]);
    expect(r.state.phase).toBe('holding');
  });

  it('PHN-3.4, PHN-3.5: lifting after a hold stops the preview and swallows the click that would open the video', () => {
    const r = run([{ type: 'down', x: 0, y: 0 }, { type: 'timer' }, { type: 'up' }]);
    expect(r.effects[2]).toEqual(['hidePreview', 'swallowClick']);
    expect(r.state).toEqual(PRESS_IDLE);
  });

  it('PHN-3.5: a short tap is left alone, so it opens the video as before', () => {
    const r = run([{ type: 'down', x: 0, y: 0 }, { type: 'up' }, { type: 'timer' }]);
    expect(r.effects).toEqual([['startTimer'], ['clearTimer'], []]);
    expect(r.state).toEqual(PRESS_IDLE);
  });

  it('PHN-3.6: moving the finger (scrolling) or a cancelled touch drops the press', () => {
    const moved = run([
      { type: 'down', x: 50, y: 50 },
      { type: 'move', x: 50, y: 61 },
      { type: 'timer' },
      { type: 'up' },
    ]);
    expect(moved.effects).toEqual([['startTimer'], ['clearTimer'], [], []]);
    const cancelled = run([{ type: 'down', x: 0, y: 0 }, { type: 'cancel' }, { type: 'timer' }]);
    expect(cancelled.effects).toEqual([['startTimer'], ['clearTimer'], []]);
  });

  it('PHN-3.4: while holding, moving keeps the preview; a cancel hides it without swallowing a click', () => {
    const r = run([
      { type: 'down', x: 0, y: 0 },
      { type: 'timer' },
      { type: 'move', x: 40, y: 40 },
      { type: 'cancel' },
    ]);
    expect(r.effects).toEqual([['startTimer'], ['showPreview'], [], ['hidePreview']]);
  });

  it('PHN-3.4: a second finger while one is down changes nothing', () => {
    const r = run([
      { type: 'down', x: 0, y: 0 },
      { type: 'down', x: 200, y: 200 },
      { type: 'move', x: 5, y: 5 },
      { type: 'timer' },
    ]);
    expect(r.effects).toEqual([['startTimer'], [], [], ['showPreview']]);
  });
});
