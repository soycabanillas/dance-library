// Offline copies (OFF-2 … OFF-4): what to keep, what to sync, and Range answers from storage.
import { describe, expect, it } from 'vitest';
import {
  parseRange,
  planOfflineSync,
  sortOfflineCopies,
  type OfflineCopy,
  type OfflineItem,
} from '../../src/shared/offline.ts';
import { offlineWanted, type OfflineCandidate } from '../../src/server/domain/offline.ts';

const item = (id: string, v = 1, extra: Partial<OfflineItem> = {}): OfflineItem => ({
  id,
  title: id,
  reason: 'marked',
  practicePosition: null,
  size: 1000,
  videoUrl: `/media/${id}/video.mp4?v=${v}`,
  thumbUrl: `/media/${id}/thumb.jpg?v=1`,
  previewUrl: `/media/${id}/preview.mp4?v=1`,
  ...extra,
});
const copy = (i: OfflineItem): OfflineCopy => ({
  id: i.id,
  title: i.title,
  reason: i.reason,
  practicePosition: i.practicePosition,
  videoUrl: i.videoUrl,
  thumbUrl: i.thumbUrl,
  previewUrl: i.previewUrl,
  bytes: 1200,
  syncedAt: '2026-12-16T10:00:00.000Z',
  card: {
    id: i.id,
    kind: 'local',
    status: 'ready',
    title: i.title,
    durationMs: 1000,
    width: 640,
    height: 360,
    thumbUrl: i.thumbUrl,
    previewUrl: i.previewUrl,
    practicePosition: i.practicePosition,
    createdAt: '2026-12-16T09:00:00.000Z',
    recordedAt: null,
    sourceSite: 'file',
    error: null,
  },
});

const candidate = (id: string, p: Partial<OfflineCandidate> = {}): OfflineCandidate => ({
  id,
  title: id,
  kind: 'local',
  status: 'ready',
  keepOffline: false,
  practicePosition: null,
  deleted: false,
  size: 500,
  videoUrl: `/media/${id}/video.mp4?v=500`,
  thumbUrl: null,
  previewUrl: null,
  ...p,
});

describe('offline', () => {
  it('OFF-2.3, OFF-2.6, OFF-2.7, OFF-2.9: keeps marked videos and the first N of the practice list, only when they can be kept', () => {
    const list = offlineWanted(
      [
        candidate('marked1', { keepOffline: true, title: 'B marked' }),
        candidate('p1', { practicePosition: 1 }),
        candidate('linked', { practicePosition: 2, kind: 'linked', videoUrl: null }),
        candidate('p3', { practicePosition: 3, keepOffline: true }),
        candidate('p4', { practicePosition: 4 }),
        candidate('pending', { keepOffline: true, status: 'processing' }),
        candidate('trashed', { keepOffline: true, deleted: true }),
        candidate('marked2', { keepOffline: true, title: 'A marked' }),
      ],
      3,
    );
    expect(list.map((i) => [i.id, i.reason])).toEqual([
      ['p1', 'practice'],
      ['p3', 'both'],
      ['marked2', 'marked'],
      ['marked1', 'marked'],
    ]);
    expect(list[0]).toMatchObject({ size: 500, videoUrl: '/media/p1/video.mp4?v=500' });
    // N = 0 turns the automatic set off; at most 100.
    expect(offlineWanted([candidate('p1', { practicePosition: 1 })], 0)).toEqual([]);
    const many = Array.from({ length: 120 }, (_, i) =>
      candidate(`v${i}`, { practicePosition: i + 1 }),
    );
    expect(offlineWanted(many, 500)).toHaveLength(100);
  });

  it('OFF-4.3, OFF-4.4, OFF-4.5, OFF-4.6: plans removals first, then downloads (new or changed file), then refreshes', () => {
    const a = item('a');
    const b = item('b');
    const c = item('c');
    const gone = item('gone');
    const plan = planOfflineSync([a, item('b', 2), c], [copy(b), copy(c), copy(gone)]);
    expect(plan.map((p) => [p.kind, p.kind === 'remove' ? p.id : p.item.id])).toEqual([
      ['remove', 'gone'],
      ['download', 'a'],
      ['download', 'b'],
      ['refresh', 'c'],
    ]);
    const changed = plan[2]!;
    expect(changed.kind === 'download' && changed.replaces?.videoUrl).toBe(
      '/media/b/video.mp4?v=1',
    );
    expect(planOfflineSync([], [])).toEqual([]);
  });

  it('OFF-3.6: the offline list is sorted by practice position, then title', () => {
    const sorted = sortOfflineCopies([
      { title: 'zeta', practicePosition: null },
      { title: 'Beta', practicePosition: 2 },
      { title: 'alpha', practicePosition: null },
      { title: 'Omega', practicePosition: 1 },
    ]);
    expect(sorted.map((s) => s.title)).toEqual(['Omega', 'Beta', 'alpha', 'zeta']);
  });

  it('OFF-3.13, OFF-3.14, OFF-3.15: Range answers from storage: 206 parts, 416 past the end, the whole file otherwise', () => {
    expect(parseRange(null, 1000)).toEqual({ kind: 'full' });
    expect(parseRange('bytes=0-99', 1000)).toEqual({ kind: 'partial', start: 0, end: 99 });
    expect(parseRange('bytes=0-1', 1000)).toEqual({ kind: 'partial', start: 0, end: 1 });
    expect(parseRange('bytes=500-', 1000)).toEqual({ kind: 'partial', start: 500, end: 999 });
    expect(parseRange('bytes=900-5000', 1000)).toEqual({ kind: 'partial', start: 900, end: 999 });
    expect(parseRange('bytes=-100', 1000)).toEqual({ kind: 'partial', start: 900, end: 999 });
    expect(parseRange('bytes=-5000', 1000)).toEqual({ kind: 'partial', start: 0, end: 999 });
    expect(parseRange('bytes=1000-', 1000)).toEqual({ kind: 'unsatisfiable' });
    expect(parseRange('bytes=-0', 1000)).toEqual({ kind: 'unsatisfiable' });
    expect(parseRange('bytes=0-', 0)).toEqual({ kind: 'unsatisfiable' });
    // Malformed, reversed or several ranges: the whole file.
    expect(parseRange('bytes=5-2', 1000)).toEqual({ kind: 'full' });
    expect(parseRange('bytes=0-1,5-9', 1000)).toEqual({ kind: 'full' });
    expect(parseRange('items=0-5', 1000)).toEqual({ kind: 'full' });
    expect(parseRange('bytes=-', 1000)).toEqual({ kind: 'full' });
  });
});
