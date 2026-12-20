import { describe, expect, it } from 'vitest';
import {
  clampSpeed,
  frameStep,
  keyAction,
  loopJump,
  MAX_SPEED,
  MIN_SPEED,
  setPoint,
  SPEEDS,
  stepSpeed,
  videoAspectRatio,
} from '../../src/shared/player.ts';

describe('player logic', () => {
  it('PLY-1.1, PLY-6.1: M toggles mirror', () => {
    expect(keyAction({ key: 'm' })).toBe('mirror');
    expect(keyAction({ key: 'M' })).toBe('mirror');
  });

  it('PLY-2.1, PLY-2.3: speeds from 0.25× to 1.5×, with the usual practice steps', () => {
    expect(SPEEDS[0]).toBe(0.25);
    expect(SPEEDS.at(-1)).toBe(1.5);
    for (const s of [0.5, 0.75, 1, 1.25]) expect(SPEEDS).toContain(s);
    expect(stepSpeed(1, 1)).toBe(1.1);
    expect(stepSpeed(1, -1)).toBe(0.9);
    expect(stepSpeed(0.72, -1)).toBe(0.7);
    expect(stepSpeed(MAX_SPEED, 1)).toBe(MAX_SPEED);
    expect(stepSpeed(MIN_SPEED, -1)).toBe(MIN_SPEED);
    expect(clampSpeed(3)).toBe(1.5);
    expect(clampSpeed(0.1)).toBe(0.25);
    expect(clampSpeed(Number.NaN)).toBe(1);
  });

  it('PLY-3.2: A and B are swapped when B is set before A', () => {
    let ab = setPoint({ a: null, b: null }, 'a', 10);
    ab = setPoint(ab, 'b', 4);
    expect(ab).toEqual({ a: 4, b: 10 });
  });

  it('PLY-3.1: the loop jumps back to A at B, only while looping', () => {
    const ab = { a: 2, b: 5 };
    expect(loopJump(5, ab, true)).toBe(2);
    expect(loopJump(3, ab, true)).toBeNull();
    expect(loopJump(0.5, ab, true)).toBe(2);
    expect(loopJump(5, ab, false)).toBeNull();
    expect(loopJump(5, { a: 2, b: null }, true)).toBeNull();
  });

  it('PLY-5.1: frame step moves one frame at the video frame rate, inside the video', () => {
    expect(frameStep(1, 25, 1, 10)).toBeCloseTo(1.04);
    expect(frameStep(1, 25, -1, 10)).toBeCloseTo(0.96);
    expect(frameStep(0, 30, -1, 10)).toBe(0);
    expect(frameStep(9.99, 30, 1, 10)).toBeLessThan(10);
    expect(frameStep(1, null, 1, 10)).toBeCloseTo(1 + 1 / 30);
  });

  it('PLY-6.1: keyboard shortcuts', () => {
    const map: Record<string, string> = {
      ' ': 'togglePlay',
      k: 'togglePlay',
      ArrowLeft: 'back5',
      ArrowRight: 'fwd5',
      ',': 'frameBack',
      '.': 'frameFwd',
      '[': 'slower',
      ']': 'faster',
      a: 'setA',
      b: 'setB',
      l: 'toggleLoop',
      f: 'fullscreen',
    };
    for (const [key, action] of Object.entries(map)) expect(keyAction({ key }), key).toBe(action);
    expect(keyAction({ key: 'x' })).toBeNull();
  });

  it('PLY-6.2: shortcuts are ignored while typing or with Cmd/Ctrl/Alt', () => {
    expect(keyAction({ key: ' ', inTextField: true })).toBeNull();
    expect(keyAction({ key: 'f', metaKey: true })).toBeNull();
    expect(keyAction({ key: 'l', ctrlKey: true })).toBeNull();
    expect(keyAction({ key: 'm', altKey: true })).toBeNull();
  });

  it('player: a video box gets its shape from the library before the file loads', () => {
    expect(videoAspectRatio(640, 360)).toBe('auto 640 / 360');
    expect(videoAspectRatio(1080, 1920)).toBe('auto 1080 / 1920');
    // Size not known yet: the most common shape, until the file says otherwise.
    expect(videoAspectRatio(null, null)).toBe('auto 16 / 9');
    expect(videoAspectRatio(640, 0)).toBe('auto 16 / 9');
  });

  it('PLY-2.1: speed goes from 0.25× to 1.5× through exactly the listed steps, one at a time', () => {
    const steps = [0.25, 0.5, 0.6, 0.7, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5];
    expect([...SPEEDS]).toEqual(steps);
    const up = [MIN_SPEED];
    for (let i = 0; i < 20 && up.at(-1)! < MAX_SPEED; i++) up.push(stepSpeed(up.at(-1)!, 1));
    expect(up).toEqual(steps);
    const down = [MAX_SPEED];
    for (let i = 0; i < 20 && down.at(-1)! > MIN_SPEED; i++) down.push(stepSpeed(down.at(-1)!, -1));
    expect(down).toEqual([...steps].reverse());
  });
});
