// A phone keeps its copy of a video whose file the Mac no longer has (OFF-4.11 to OFF-4.13): what the Mac's list
// says, and what a phone that has the copies would do with it.
import { chmodSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BACKUP_DIR_NAME } from '../../src/server/domain/backup.ts';
import { planOfflineSync, type OfflineCopy, type OfflineList } from '../../src/shared/offline.ts';
import type { VideoCard, VideoDetail } from '../../src/shared/types.ts';
import { makeVideo } from '../helpers/fixtures.ts';
import { createHarness, type Harness } from '../helpers/harness.ts';

const open: Harness[] = [];
async function harness(): Promise<Harness> {
  const h = await createHarness();
  open.push(h);
  return h;
}
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

function local(h: Harness, title: string): string {
  const id = makeVideo(h, title, {
    kind: 'local',
    status: 'ready',
    has_file: 1,
    file_size: 9,
    duration_ms: 60_000,
    thumb_version: 1,
    thumb_time_ms: 20_000,
    preview_version: 1,
  });
  mkdirSync(h.ctx.paths.videoDir(id), { recursive: true });
  for (const f of ['video.mp4', 'thumb.jpg', 'preview.mp4'])
    writeFileSync(join(h.ctx.paths.videoDir(id), f), f);
  return id;
}
/** What a phone stored for each video of the list at its last sync. */
const copies = (items: OfflineList['items']): OfflineCopy[] =>
  items.map((i) => ({
    id: i.id,
    title: i.title,
    reason: i.reason,
    practicePosition: i.practicePosition,
    videoUrl: i.videoUrl,
    thumbUrl: i.thumbUrl,
    previewUrl: i.previewUrl,
    bytes: i.size,
    syncedAt: '2026-01-01T00:00:00.000Z',
    card: {} as VideoCard,
  }));

const list = (h: Harness) => h.api<OfflineList>('GET', '/api/offline');
/** What the sync of a phone that has `phone` would do with the Mac's answer. */
const plan = (l: OfflineList, phone: OfflineCopy[]) => planOfflineSync(l.items, phone, l);
const removed = (l: OfflineList, phone: OfflineCopy[]) =>
  plan(l, phone)
    .map((a) => (a.kind === 'remove' ? a.id : ''))
    .filter(Boolean)
    .sort();
const waitingIds = (l: OfflineList) => l.waiting!.map((w) => w.id).sort();
const lose = (h: Harness, ...ids: string[]) =>
  h.ctx.db.run(
    `UPDATE videos SET status = 'error', has_file = 0, file_missing = 1, file_size = NULL
      WHERE id IN (${ids.map(() => '?').join(',')})`,
    ...ids,
  );
async function backup(h: Harness): Promise<string> {
  const path = join(h.base, 'volumes', 'Backup');
  mkdirSync(path, { recursive: true });
  await h.api('PUT', '/api/backup/target', { path });
  await h.api('POST', '/api/backup/run');
  return path;
}
const inBackup = (path: string, id: string) =>
  join(path, BACKUP_DIR_NAME, 'videos', id, 'video.mp4');
const URL = 'https://www.youtube.com/watch?v=abcdefghijk';

describe('a phone’s copy of a video whose file the Mac lost', () => {
  for (const method of ['database', 'sidecars'] as const) {
    it(`OFF-2.9, OFF-4.11, OFF-4.14, OFF-4.15: before, during and after a restore that could not read its file, the phone’s sync leaves its copy alone (${method})`, async () => {
      const h = await harness();
      const lost = local(h, 'Lost');
      const fine = local(h, 'Fine');
      const top = local(h, 'Top of the practice list');
      await h.api('POST', '/api/videos/bulk', { ids: [lost, fine], keepOffline: true });
      await h.api('POST', '/api/practice', { ids: [top] });
      const before = await list(h);
      const phone = copies(before.items);
      expect(phone.map((c) => c.title).sort()).toEqual([
        'Fine',
        'Lost',
        'Top of the practice list',
      ]);
      expect([before.waiting, before.unwanted]).toEqual([[], []]);

      const path = await backup(h);
      for (const id of [lost, top]) chmodSync(inBackup(path, id), 0o000);
      if (method === 'sidecars') rmSync(join(path, BACKUP_DIR_NAME, 'library.sqlite'));

      // The new library, still empty: it knows none of the phone's videos, so the phone keeps them all.
      const n = await harness();
      const empty = await list(n);
      expect(empty).toMatchObject({ items: [], waiting: [], unwanted: [] });
      expect(plan(empty, phone)).toEqual([]);

      await n.api('POST', '/api/backup/restore', { from: path });
      const d = await n.api<VideoDetail>('GET', `/api/videos/${lost}`);
      expect(d.status).toBe('error');
      const after = await list(n);
      if (method === 'database') {
        expect(d.keepOffline).toBe(true);
        expect(after.items.map((i) => i.title)).toEqual(['Fine']);
        expect(waitingIds(after)).toEqual([lost, top].sort());
        expect(after.waiting!.find((w) => w.id === top)).toEqual({
          id: top,
          reason: 'practice',
          practicePosition: 1,
        });
        expect(removed(after, phone)).toEqual([]);
      } else {
        // A video.json doesn't keep the mark: "Lost" is no longer marked, and stays because its file is missing.
        expect(d.keepOffline).toBe(false);
        expect(after.unwanted).toEqual([fine]);
        expect(waitingIds(after)).toEqual([top]);
        // "Fine" lost its mark too, and the Mac has its file: only that copy goes.
        expect(removed(after, phone)).toEqual([fine]);
      }
    });
  }

  it('OFF-2.9, OFF-4.11: a marked video whose shrink failed, or that is being downloaded or shrunk again, is waiting too', async () => {
    const h = await harness();
    const id = local(h, 'Busy');
    await h.api('PUT', `/api/videos/${id}/offline`, { keep: true });
    const phone = copies((await list(h)).items);
    for (const status of ['pending', 'downloading', 'processing', 'error']) {
      h.ctx.db.run('UPDATE videos SET status = ? WHERE id = ?', status, id);
      const now = await list(h);
      expect([now.items, waitingIds(now), now.unwanted], status).toEqual([[], [id], []]);
      expect(plan(now, phone), status).toEqual([]);
    }
  });

  it('OFF-4.12: once the video has a file again it is back in the list, so the phone downloads it again if it changed', async () => {
    const h = await harness();
    const id = local(h, 'Back');
    await h.api('PUT', `/api/videos/${id}/offline`, { keep: true });
    const phone = copies((await list(h)).items);
    lose(h, id);
    expect(waitingIds(await list(h))).toEqual([id]);
    h.ctx.db.run(
      "UPDATE videos SET status = 'ready', has_file = 1, file_missing = 0, file_size = 7 WHERE id = ?",
      id,
    );
    const now = await list(h);
    expect(now.waiting).toEqual([]);
    expect(plan(now, phone)).toMatchObject([
      { kind: 'download', item: { id, videoUrl: `/media/${id}/video.mp4?v=7` } },
    ]);
  });

  it('OFF-4.13: the copy goes once I trash the video or delete it for good, unmark it, take it out of the top N, or make it a link only', async () => {
    const h = await harness();
    const ids = ['Trashed', 'Purged', 'Unmarked', 'Link only'].map((t) => local(h, t));
    const [trashed, purged, unmarked, linkOnly] = ids as [string, string, string, string];
    const practice = local(h, 'Out of the top');
    h.ctx.db.run('UPDATE videos SET source_url = ? WHERE id = ?', URL, linkOnly);
    await h.api('POST', '/api/videos/bulk', { ids, keepOffline: true });
    await h.api('POST', '/api/practice', { ids: [practice] });
    const phone = copies((await list(h)).items);
    expect(phone).toHaveLength(5);
    expect(removed(await list(h), phone)).toEqual([]);

    await h.api('DELETE', `/api/videos/${trashed}`);
    expect(removed(await list(h), phone)).toEqual([trashed]);
    await h.api('DELETE', `/api/videos/${purged}`);
    await h.api('POST', '/api/trash/empty');
    expect(h.ctx.services.videos.get(purged)).toBeUndefined();
    await h.api('PUT', `/api/videos/${unmarked}/offline`, { keep: false });
    await h.api('PATCH', '/api/settings', { offlinePracticeTopN: 0 });
    await h.api('POST', `/api/videos/${linkOnly}/keep-link-only`);
    const now = await list(h);
    expect([now.items, now.waiting]).toEqual([[], []]);
    expect(removed(now, phone)).toEqual([...ids, practice].sort());
  });

  it('OFF-4.15: a video whose file the Mac is missing keeps its copy when I unmark it, until it is in the trash', async () => {
    const h = await harness();
    const id = local(h, 'Lost and unmarked');
    const other = local(h, 'Has its file');
    await h.api('POST', '/api/videos/bulk', { ids: [id, other], keepOffline: true });
    const phone = copies((await list(h)).items);
    lose(h, id);
    await h.api('POST', '/api/videos/bulk', { ids: [id, other], keepOffline: false });
    const now = await list(h);
    expect([now.items, now.waiting, now.unwanted]).toEqual([[], [], [other]]);
    expect(removed(now, phone)).toEqual([other]);
    // It becomes a link, as when its link is added to a collection as a link: its file is still missing.
    h.ctx.services.videos.patch(id, { kind: 'linked', status: 'linked', source_url: URL });
    expect(h.ctx.services.videos.require(id).file_missing).toBe(1);
    expect(removed(await list(h), phone)).toEqual([other]);
    await h.api('DELETE', `/api/videos/${id}`);
    expect(removed(await list(h), phone)).toEqual([id, other].sort());
  });
});
