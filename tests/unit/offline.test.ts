// Offline copies (OFF-2 … OFF-4): what to keep, what to sync, and Range answers from storage.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  keptReason,
  parseRange,
  planOfflineSync,
  removeShows,
  shownReason,
  sortOfflineCopies,
  type OfflineCopy,
  type OfflineItem,
} from '../../src/shared/offline.ts';
import { rootVariables } from '../../scripts/lib/design.ts';
import {
  offlineUnwanted,
  offlineWaiting,
  offlineWanted,
  type OfflineCandidate,
} from '../../src/server/domain/offline.ts';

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
  fileMissing: false,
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

  it('OFF-2.9: names the videos still to keep that have no file to give right now, whatever the reason', () => {
    const lost = { status: 'error', videoUrl: null, size: null } as const;
    const all = [
      candidate('ready', { keepOffline: true }),
      candidate('lost', { keepOffline: true, ...lost }),
      candidate('shrinking', { keepOffline: true, status: 'processing' }),
      candidate('downloading', { keepOffline: true, status: 'downloading', videoUrl: null }),
      candidate('noFile', { keepOffline: true, videoUrl: null }),
      candidate('p1', { practicePosition: 1, ...lost }),
      candidate('p2', { practicePosition: 2, keepOffline: true, ...lost }),
      candidate('p3', { practicePosition: 3, ...lost }),
      candidate('unmarked', lost),
      candidate('trashed', { keepOffline: true, deleted: true, ...lost }),
      candidate('linkOnly', {
        keepOffline: true,
        kind: 'linked',
        status: 'linked',
        videoUrl: null,
      }),
      candidate('linkInTop', { practicePosition: 0, kind: 'linked', videoUrl: null }),
    ];
    // p3 is below the first 3 places (linkInTop, p1, p2) and isn't marked.
    expect(offlineWaiting(all, 3).map((w) => [w.id, w.reason, w.practicePosition])).toEqual([
      ['lost', 'marked', null],
      ['shrinking', 'marked', null],
      ['downloading', 'marked', null],
      ['noFile', 'marked', null],
      ['p1', 'practice', 1],
      ['p2', 'both', 2],
    ]);
    // No video is both in the list and waiting.
    expect(offlineWanted(all, 3).map((i) => i.id)).toEqual(['ready']);
    expect(offlineWaiting([candidate('p1', { practicePosition: 1, ...lost })], 0)).toEqual([]);
  });

  it('OFF-2.9, OFF-4.13, OFF-4.15: names as unwanted what devices should not keep, but never a downloaded video without its file', () => {
    const lost = { status: 'error', videoUrl: null, size: null } as const;
    const all = [
      candidate('kept', { keepOffline: true }),
      candidate('waiting', { keepOffline: true, ...lost }),
      candidate('plain'),
      candidate('belowTop', { practicePosition: 2 }),
      candidate('inTop', { practicePosition: 1 }),
      candidate('trashed', { keepOffline: true, deleted: true }),
      candidate('link', { kind: 'linked', status: 'linked', videoUrl: null }),
      candidate('linkOnly', {
        keepOffline: true,
        kind: 'linked',
        status: 'linked',
        videoUrl: null,
      }),
      // OFF-4.15: not marked, not in the top N, but the Mac is missing the file.
      candidate('lostUnmarked', lost),
      candidate('lostBelowTop', { practicePosition: 3, ...lost }),
      candidate('lostTrashed', { deleted: true, ...lost }),
      // A link now, but the library still knows that its file is missing.
      candidate('lostNowLink', {
        kind: 'linked',
        status: 'linked',
        videoUrl: null,
        fileMissing: true,
      }),
      candidate('lostLinkTrashed', {
        kind: 'linked',
        status: 'linked',
        videoUrl: null,
        fileMissing: true,
        deleted: true,
      }),
    ];
    expect(offlineUnwanted(all, 1)).toEqual([
      'plain',
      'belowTop',
      'trashed',
      'link',
      'linkOnly',
      'lostTrashed',
      'lostLinkTrashed',
    ]);
    // Every video is in the list, waiting, unwanted, or missing its file: never two of them.
    const named = [
      ...offlineWanted(all, 1).map((i) => i.id),
      ...offlineWaiting(all, 1).map((w) => w.id),
      ...offlineUnwanted(all, 1),
      'lostUnmarked',
      'lostBelowTop',
      'lostNowLink',
    ];
    expect(named.sort()).toEqual(all.map((c) => c.id).sort());
  });

  it('OFF-4.6, OFF-4.13, OFF-4.14: only a copy the Mac names as unwanted is removed; one it does not know stays', () => {
    const a = item('a');
    const have = [copy(a), copy(item('lost')), copy(item('gone')), copy(item('unknown'))];
    const says = { waiting: [{ id: 'lost', reason: 'marked' as const, practicePosition: null }] };
    expect(planOfflineSync([a], have, { ...says, unwanted: ['gone', 'neverCopied'] })).toEqual([
      { kind: 'remove', id: 'gone' },
      { kind: 'refresh', item: a, copy: copy(a) },
    ]);
    // An empty library, before a restore: it knows nothing, so nothing goes.
    expect(planOfflineSync([], have, { waiting: [], unwanted: [] })).toEqual([]);
    // A Mac that names neither (1.6 again, after a rollback) is understood as before.
    expect(planOfflineSync([a], have).filter((p) => p.kind === 'remove')).toEqual([
      { kind: 'remove', id: 'lost' },
      { kind: 'remove', id: 'gone' },
      { kind: 'remove', id: 'unknown' },
    ]);
  });

  it('OFF-4.11: a copy of a waiting video only gets its reason and practice position from the Mac', () => {
    const lost = item('lost');
    const same = { id: 'lost', reason: 'marked' as const, practicePosition: null };
    expect(planOfflineSync([], [copy(lost)], { waiting: [same], unwanted: [] })).toEqual([]);
    const now = { id: 'lost', reason: 'both' as const, practicePosition: 4 };
    expect(planOfflineSync([], [copy(lost)], { waiting: [now], unwanted: [] })).toEqual([
      { kind: 'hold', copy: copy(lost), reason: 'both', practicePosition: 4 },
    ]);
  });

  it('OFF-4.12: once the Mac has a file again, the copy is refreshed, or downloaded again if the file changed', () => {
    const lost = item('lost');
    const says = { waiting: [], unwanted: [] };
    expect(planOfflineSync([lost], [copy(lost)], says)).toEqual([
      { kind: 'refresh', item: lost, copy: copy(lost) },
    ]);
    const again = item('lost', 2);
    expect(planOfflineSync([again], [copy(lost)], says)).toEqual([
      { kind: 'download', item: again, replaces: copy(lost) },
    ]);
  });

  it('OFF-5.10: what the Mac says about a copy now: its reason while kept, none once unwanted or unknown', () => {
    const list = {
      practiceTopN: 3,
      items: [item('a', 1, { reason: 'both' })],
      waiting: [{ id: 'lost', reason: 'practice' as const, practicePosition: 2 }],
      unwanted: ['gone'],
    };
    expect(['a', 'lost', 'gone', 'unknown'].map((id) => keptReason(list, id))).toEqual([
      'both',
      'practice',
      null,
      null,
    ]);
    // Remove shows on every copy but one the Mac keeps for the practice list alone, whatever the copy stored.
    const stored = (id: string, reason: OfflineCopy['reason']) => ({ id, reason });
    expect(
      [stored('a', 'practice'), stored('lost', 'marked'), stored('gone', 'practice')].map((c) =>
        removeShows(list, c),
      ),
    ).toEqual([true, false, true]);
    expect(removeShows(list, stored('unknown', 'practice'))).toBe(true);
    // The page gives the Mac's reason, and none for a copy the Mac doesn't keep: the stored one is no longer true.
    expect(
      [
        stored('a', 'marked'),
        stored('lost', 'marked'),
        stored('gone', 'both'),
        stored('unknown', 'practice'),
      ].map((c) => shownReason(list, c)),
    ).toEqual(['both', 'practice', null, null]);
    expect(
      [null, { practiceTopN: 3, items: [] }].map((l) => shownReason(l, stored('x', 'both'))),
    ).toEqual(['both', 'both']);
    // Without the Mac's word (offline, or a Mac of 1.6), what the copy stored decides.
    const old = { practiceTopN: 3, items: list.items };
    expect(
      [null, old].map((l) => [
        removeShows(l, stored('x', 'practice')),
        removeShows(l, stored('x', 'both')),
      ]),
    ).toEqual([
      [false, true],
      [false, true],
    ]);
  });

  it('OFF-4.3, OFF-4.4, OFF-4.5, OFF-4.6: plans removals first, then downloads (new or changed file), then refreshes', () => {
    const a = item('a');
    const b = item('b');
    const c = item('c');
    const gone = item('gone');
    const plan = planOfflineSync([a, item('b', 2), c], [copy(b), copy(c), copy(gone)]);
    expect(
      plan.map((p) => [
        p.kind,
        p.kind === 'remove' ? p.id : p.kind === 'hold' ? p.copy.id : p.item.id,
      ]),
    ).toEqual([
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

  it('OFF-1.1, OFF-1.2: the manifest, its PNG icons, and the page that links them with the iOS web-app tags', () => {
    const file = (f: string) => readFileSync(join(import.meta.dirname, '../..', f));
    /** Width x height of a PNG, from its IHDR chunk. */
    const png = (f: string) => {
      const b = file(`src/client/public${f}`);
      expect(b.subarray(1, 4).toString('latin1'), f).toBe('PNG');
      return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`;
    };
    const manifest = JSON.parse(
      file('src/client/public/manifest.webmanifest').toString('utf8'),
    ) as {
      icons: { src: string; sizes: string; type: string; purpose: string }[];
      [key: string]: unknown;
    };
    expect(manifest).toMatchObject({
      name: 'Dance Library',
      short_name: 'Dance',
      start_url: '/',
      scope: '/',
      display: 'standalone',
    });
    // The app's colours: its background and its bar (docs/design.md).
    const vars = rootVariables(file('src/client/styles.css').toString('utf8'));
    expect([manifest.background_color, manifest.theme_color]).toEqual([
      vars.get('--bg'),
      vars.get('--panel'),
    ]);
    expect(manifest.icons.map((i) => [i.type, i.purpose, i.sizes, png(i.src)])).toEqual([
      ['image/png', 'any', '192x192', '192x192'],
      ['image/png', 'any', '512x512', '512x512'],
      ['image/png', 'maskable', '512x512', '512x512'],
    ]);
    const page = file('src/client/index.html').toString('utf8');
    expect(page).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
    const touchIcon = /<link rel="apple-touch-icon" href="([^"]+)" \/>/.exec(page)?.[1];
    expect(touchIcon && png(touchIcon)).toBe('180x180');
    expect(page).toContain('<meta name="apple-mobile-web-app-capable" content="yes" />');
    expect(page).toContain('<meta name="apple-mobile-web-app-title" content="Dance" />');
    expect(page).toContain(
      '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />',
    );
  });
});
