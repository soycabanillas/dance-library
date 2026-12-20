import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeTestVideo } from '../../src/server/adapters/fakes/test-media.ts';
import type { Original, Settings, VideoDetail, VideoPage } from '../../src/shared/types.ts';
import { createHarness, type Harness } from '../helpers/harness.ts';

let h: Harness;
beforeEach(async () => {
  h = await createHarness({ startQueue: true });
});
afterEach(async () => {
  await h.close();
});

const inbox = () => h.ctx.services.settings.inboxPath();
const scanTwice = async () => {
  await h.ctx.services.inbox.scanOnce();
  return h.ctx.services.inbox.scanOnce();
};
const originals = () =>
  h.api<{ inboxPath: string; originals: Original[] }>('GET', '/api/originals');

describe('Inbox folder', () => {
  it('ADD-5.1: a stable video file in the Inbox is imported with its name and recording date, and shrunk', async () => {
    mkdirSync(inbox(), { recursive: true });
    await makeTestVideo(join(inbox(), 'Social night.MOV'), {
      tag: 'a',
      creationTime: '2025-07-04T21:30:00.000000Z',
    });
    expect(await h.ctx.services.inbox.scanOnce()).toBe(0); // first sight: size not known to be stable yet
    expect(await h.ctx.services.inbox.scanOnce()).toBe(1);
    expect(readdirSync(inbox())).toEqual([]);
    expect(readdirSync(h.ctx.paths.originals)).toEqual(['Social night.MOV']);
    await h.drain();
    const page = await h.api<VideoPage>('GET', '/api/videos');
    expect(page.items).toHaveLength(1);
    const v = await h.api<VideoDetail>('GET', `/api/videos/${page.items[0]!.id}`);
    expect(v).toMatchObject({
      title: 'Social night',
      status: 'ready',
      recordedAt: '2025-07-04',
      sourceSite: 'file',
    });
    expect(v.sourceUrl).toBeNull();
  });

  it('ADD-5.2: hidden files, partial downloads and other files are ignored', async () => {
    mkdirSync(inbox(), { recursive: true });
    for (const name of [
      '.hidden.mp4',
      'clip.mp4.part',
      'clip.crdownload',
      'clip.download',
      'notes.txt',
      'photo.jpg',
    ])
      writeFileSync(join(inbox(), name), 'x');
    expect(await scanTwice()).toBe(0);
    expect(readdirSync(inbox()).sort()).toHaveLength(6);
  });

  it('ADD-5.3: another Inbox folder can be chosen in Settings', async () => {
    const other = join(h.base, 'Downloads');
    mkdirSync(other);
    const s = await h.api<Settings>('PATCH', '/api/settings', { inboxPath: other });
    expect(s.inboxPath).toBe(other);
    await makeTestVideo(join(other, 'airdrop.mp4'), { tag: 'b' });
    expect(await scanTwice()).toBe(1);
    await h.api('PATCH', '/api/settings', { inboxPath: join(h.base, 'missing') }, 400);
    const back = await h.api<Settings>('PATCH', '/api/settings', { inboxPath: null });
    expect(back.inboxPath).toBe(back.defaultInboxPath);
  });

  it('ADD-5.1: a file still growing between two scans waits until its size holds', async () => {
    const file = join(inbox(), 'growing.mp4');
    await makeTestVideo(file, { tag: 'g' });
    const scan = () => h.ctx.services.inbox.scanOnce();
    expect(await scan()).toBe(0);
    appendFileSync(file, Buffer.alloc(1024));
    expect(await scan()).toBe(0);
    expect(await scan()).toBe(1);
    await h.drain();
  });

  it('ADD-5.1: the Inbox is <library>/Inbox unless another folder is chosen', async () => {
    const s = await h.api<Settings>('GET', '/api/settings');
    expect(s.defaultInboxPath).toBe(join(s.libraryRoot, 'Inbox'));
    expect(s.inboxPath).toBe(s.defaultInboxPath);
  });

  it('ADD-5.3: once another folder is chosen, the default Inbox is no longer scanned', async () => {
    const other = join(h.base, 'Downloads');
    mkdirSync(other);
    await h.api('PATCH', '/api/settings', { inboxPath: other });
    const stay = join(h.ctx.paths.defaultInbox, 'stay.mp4');
    await makeTestVideo(stay, { tag: 's' });
    await makeTestVideo(join(other, 'chosen.mp4'), { tag: 'c' });
    expect(await scanTwice()).toBe(1);
    expect(existsSync(stay)).toBe(true);
    expect(existsSync(join(h.ctx.paths.originals, 'chosen.mp4'))).toBe(true);
    await h.drain();
  });

  it('ADD-5.1: the Inbox is scanned in the background', async () => {
    h.ctx.startBackground();
    await makeTestVideo(join(inbox(), 'bg.mp4'), { tag: 'bg' });
    for (let i = 0; i < 100 && !existsSync(join(h.ctx.paths.originals, 'bg.mp4')); i++)
      await new Promise((r) => setTimeout(r, 50));
    expect(existsSync(join(h.ctx.paths.originals, 'bg.mp4'))).toBe(true);
  });

  it('ADD-6.1, ADD-6.2: "Confirm & remove" sends ready originals to the Trash and keeps ones still processing', async () => {
    await h.ctx.services.queue.stop();
    const a = join(h.base, 'a.mp4');
    const b = join(h.base, 'b.mp4');
    await makeTestVideo(a, { tag: 'a' });
    await makeTestVideo(b, { tag: 'b' });
    await h.ctx.services.inbox.importFile(a);
    h.ctx.services.queue.start();
    await h.drain();
    await h.ctx.services.queue.stop();
    await h.ctx.services.inbox.importFile(b);
    let list = (await originals()).originals;
    expect(list.map((o) => [o.fileName, o.videoStatus, o.removable])).toEqual([
      ['b.mp4', 'processing', false],
      ['a.mp4', 'ready', true],
    ]);
    expect(
      (await h.api<{ removed: number }>('POST', '/api/originals/remove', { all: true })).removed,
    ).toBe(1);
    expect(h.trash.trashed).toEqual([join(h.ctx.paths.originals, 'a.mp4')]);
    list = (await originals()).originals;
    expect(list.map((o) => o.fileName)).toEqual(['b.mp4']);
    h.ctx.services.queue.start();
    await h.drain();
    const [one] = (await originals()).originals;
    expect(one!.removable).toBe(true);
    await h.api('POST', '/api/originals/remove', { ids: [one!.id] });
    expect((await originals()).originals).toEqual([]);
    expect(existsSync(join(h.ctx.paths.originals, 'b.mp4'))).toBe(false);
  });

  it('ADD-6.1: each original is listed with its video', async () => {
    const file = join(h.base, 'a.mp4');
    await makeTestVideo(file, { tag: 'a' });
    const id = await h.ctx.services.inbox.importFile(file);
    await h.drain();
    const [one] = (await originals()).originals;
    expect(one).toMatchObject({ fileName: 'a.mp4', videoId: id, videoTitle: 'a' });
  });

  it('ADD-6.2, ADD-7.1: a file imported before is not imported again and is listed as already in the library', async () => {
    const a = join(h.base, 'first.mp4');
    await makeTestVideo(a, { tag: 'same' });
    copyFileSync(a, join(h.base, 'copy.mp4'));
    const id = await h.ctx.services.inbox.importFile(a);
    await h.drain();
    expect(await h.ctx.services.inbox.importFile(join(h.base, 'copy.mp4'))).toBeNull();
    const list = (await originals()).originals;
    expect(list[0]).toMatchObject({
      fileName: 'copy.mp4',
      videoId: null,
      duplicateOf: id,
      duplicateTitle: 'first',
      removable: true,
    });
    expect((await h.api<VideoPage>('GET', '/api/videos')).total).toBe(1);
    await h.api('POST', '/api/originals/remove', { ids: [list[0]!.id] });
    expect(h.trash.trashed).toHaveLength(1);
  });
});
