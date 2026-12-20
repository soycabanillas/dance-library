import { describe, expect, it } from 'vitest';
import {
  clipTitle,
  MIN_CLIP_MS,
  shiftIntoPart,
  shiftLoopsIntoPart,
  validateParts,
} from '../../src/server/domain/clips.ts';
import { daysLeft, isExpired, TRASH_DAYS } from '../../src/server/domain/trash.ts';

describe('clip parts', () => {
  it('CLP-1.2: parts must have end after start, be inside the video and last at least 0.5 s', () => {
    expect(
      validateParts(
        [
          { startMs: 0, endMs: 1000 },
          { startMs: 2000, endMs: 1000 },
          { startMs: 9000, endMs: 12_000 },
          { startMs: 3000, endMs: 3000 + MIN_CLIP_MS - 1 },
          { startMs: 4000, endMs: 10_000 },
        ],
        10_000,
      ),
    ).toEqual([
      { index: 1, reason: 'order' },
      { index: 2, reason: 'range' },
      { index: 3, reason: 'short' },
    ]);
  });

  it('CLP-1.3: overlapping parts are allowed', () => {
    expect(
      validateParts(
        [
          { startMs: 0, endMs: 5000 },
          { startMs: 3000, endMs: 8000 },
        ],
        10_000,
      ),
    ).toEqual([]);
  });

  it('CLP-2.1, CLP-2.2: clips are titled "<title> – part N" and markers/loops inside move to the clip timeline', () => {
    expect(clipTitle('Social at Herräng', 2)).toBe('Social at Herräng – part 2');
    const part = { startMs: 2000, endMs: 6000 };
    expect(
      shiftIntoPart(
        [
          { timeMs: 1000, label: 'before' },
          { timeMs: 2500, label: 'in' },
          { timeMs: 6000, label: 'end' },
          { timeMs: 7000, label: 'after' },
        ],
        part,
      ),
    ).toEqual([
      { timeMs: 500, label: 'in' },
      { timeMs: 4000, label: 'end' },
    ]);
    expect(
      shiftLoopsIntoPart(
        [
          { startMs: 2500, endMs: 3500, name: 'in' },
          { startMs: 1500, endMs: 3500, name: 'crosses' },
        ],
        part,
      ),
    ).toEqual([{ startMs: 500, endMs: 1500, name: 'in' }]);
  });

  it('CLP-1.2: a part may run from 0 to the end of the video and last exactly 0.5 s; one starting before 0 is out of range', () => {
    expect(
      validateParts(
        [
          { startMs: 0, endMs: 10_000 },
          { startMs: 2000, endMs: 2500 },
          { startMs: 3000, endMs: 3499 },
          { startMs: -40, endMs: 1000 },
        ],
        10_000,
      ),
    ).toEqual([
      { index: 2, reason: 'short' },
      { index: 3, reason: 'range' },
    ]);
  });
});

describe('trash rules', () => {
  it('CLP-4.1, CLP-4.3: items show days left and expire after 30 days', () => {
    const at = '2026-01-01T12:00:00.000Z';
    expect(TRASH_DAYS).toBe(30);
    expect(daysLeft(at, new Date('2026-01-01T13:00:00.000Z'))).toBe(30);
    expect(daysLeft(at, new Date('2026-01-11T12:00:00.000Z'))).toBe(20);
    expect(isExpired(at, new Date('2026-01-31T11:59:00.000Z'))).toBe(false);
    expect(isExpired(at, new Date('2026-01-31T12:00:00.000Z'))).toBe(true);
    expect(daysLeft(at, new Date('2026-03-01T00:00:00.000Z'))).toBe(0);
  });

  it('CLP-4.1: days left count whole days only: 23 hours after trashing, 30 days are still left', () => {
    const at = '2026-01-01T12:00:00.000Z';
    expect(daysLeft(at, new Date('2026-01-02T11:00:00.000Z'))).toBe(30);
    expect(daysLeft(at, new Date('2026-01-12T06:00:00.000Z'))).toBe(20); // 10.75 days
  });
});
