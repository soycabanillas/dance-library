// A phone keeps its copy of a video whose file the Mac no longer has (OFF-4.11 to OFF-4.13): what the Mac's list
// says, and what a phone that has the copies would do with it.
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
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
const URL = 'https://www.youtube.com/watch?v=abcdefghijk';

describe('a phone’s copy of a video whose file the Mac lost', () => {
  it('OFF-2.9, OFF-4.11: after a restore that could not read its file, the video is named as waiting, and the phone’s sync leaves its copy alone', async () => {
    const h = await harness();
    const lost = local(h, 'Lost');
    const fine = local(h, 'Fine');
    const top = local(h, 'Top of the practice list');
    await h.api('POST', '/api/videos/bulk', { ids: [lost, fine], keepOffline: true });
    await h.api('POST', '/api/practice', { ids: [top] });
    const phone = copies((await list(h)).items);
    expect(phone.map((c) => c.title).sort()).toEqual(['Fine', 'Lost', 'Top of the practice list']);
    expect((await list(h)).waiting).toEqual([]);

    const path = join(h.base, 'volumes', 'Backup');
    mkdirSync(path, { recursive: true });
    await h.api('PUT', '/api/backup/target', { path });
    await h.api('POST', '/api/backup/run');
    for (const id of [lost, top])
      chmodSync(join(path, BACKUP_DIR_NAME, 'videos', id, 'video.mp4'), 0o000);

    const n = await harness();
    await n.api('POST', '/api/backup/restore', { from: path });
    const d = await n.api<VideoDetail>('GET', `/api/videos/${lost}`);
    expect([d.status, d.keepOffline]).toEqual(['error', true]);

    const after = await list(n);
    expect(after.items.map((i) => i.title)).toEqual(['Fine']);
    expect([...after.waiting!].sort()).toEqual([lost, top].sort());
    expect(planOfflineSync(after.items, phone, after.waiting).map((a) => a.kind)).toEqual([
      'refresh',
    ]);
  });

  it('OFF-2.9, OFF-4.11: a marked video whose shrink failed, or that is being downloaded or shrunk again, is waiting too', async () => {
    const h = await harness();
    const id = local(h, 'Busy');
    await h.api('PUT', `/api/videos/${id}/offline`, { keep: true });
    const phone = copies((await list(h)).items);
    for (const status of ['pending', 'downloading', 'processing', 'error']) {
      h.ctx.db.run('UPDATE videos SET status = ? WHERE id = ?', status, id);
      const now = await list(h);
      expect([now.items, now.waiting], status).toEqual([[], [id]]);
      expect(planOfflineSync(now.items, phone, now.waiting), status).toEqual([]);
    }
  });

  it('OFF-4.12: once the video has a file again it is back in the list, so the phone downloads it again if it changed', async () => {
    const h = await harness();
    const id = local(h, 'Back');
    await h.api('PUT', `/api/videos/${id}/offline`, { keep: true });
    const phone = copies((await list(h)).items);
    h.ctx.db.run(
      "UPDATE videos SET status = 'error', has_file = 0, file_missing = 1, file_size = NULL WHERE id = ?",
      id,
    );
    expect((await list(h)).waiting).toEqual([id]);
    h.ctx.db.run(
      "UPDATE videos SET status = 'ready', has_file = 1, file_missing = 0, file_size = 7 WHERE id = ?",
      id,
    );
    const now = await list(h);
    expect(now.waiting).toEqual([]);
    expect(planOfflineSync(now.items, phone, now.waiting)).toMatchObject([
      { kind: 'download', item: { id, videoUrl: `/media/${id}/video.mp4?v=7` } },
    ]);
  });

  it('OFF-4.13: the copy goes once I trash the video, unmark it, take it out of the top N, or make it a link only', async () => {
    const h = await harness();
    const ids = ['Trashed', 'Unmarked', 'Link only'].map((t) => local(h, t));
    const [trashed, unmarked, linkOnly] = ids as [string, string, string];
    const practice = local(h, 'Out of the top');
    h.ctx.db.run('UPDATE videos SET source_url = ? WHERE id = ?', URL, linkOnly);
    await h.api('POST', '/api/videos/bulk', { ids, keepOffline: true });
    await h.api('POST', '/api/practice', { ids: [practice] });
    const phone = copies((await list(h)).items);
    expect(phone).toHaveLength(4);
    // None of them has a file to give any more, so each one is waiting.
    h.ctx.db.run("UPDATE videos SET status = 'error', has_file = 0, file_missing = 1");
    expect([...(await list(h)).waiting!].sort()).toEqual([...ids, practice].sort());

    await h.api('DELETE', `/api/videos/${trashed}`);
    await h.api('PUT', `/api/videos/${unmarked}/offline`, { keep: false });
    await h.api('PATCH', '/api/settings', { offlinePracticeTopN: 0 });
    h.ctx.services.videos.patch(linkOnly, { kind: 'linked', status: 'linked' });
    const now = await list(h);
    expect([now.items, now.waiting]).toEqual([[], []]);
    expect(
      planOfflineSync(now.items, phone, now.waiting)
        .map((a) => a.kind === 'remove' && a.id)
        .sort(),
    ).toEqual([...ids, practice].sort());
  });
});
