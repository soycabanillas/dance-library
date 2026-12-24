import { execFile } from 'node:child_process';
import {
  closeSync,
  cpSync,
  existsSync,
  fstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import type { FakeClock } from '../../src/server/adapters/fakes/index.ts';
import { makeTestVideo } from '../../src/server/adapters/fakes/test-media.ts';
import { BACKUP_DIR_NAME } from '../../src/server/domain/backup.ts';
import type { SidecarV1 } from '../../src/server/services/sidecars.ts';
import type {
  BackupStatus,
  CategoryGroup,
  Settings,
  TrashItem,
  VideoCard,
  VideoDetail,
  VideoPage,
} from '../../src/shared/types.ts';
import { createHarness, importTestVideo, type Harness } from '../helpers/harness.ts';
import { makeVideo, V } from '../helpers/fixtures.ts';

const run = promisify(execFile);
const HOUR = 60 * 60 * 1000;
const open: Harness[] = [];
async function harness(opts: Parameters<typeof createHarness>[0] = {}): Promise<Harness> {
  const h = await createHarness(opts);
  open.push(h);
  return h;
}
afterEach(async () => {
  for (const h of open.splice(0)) await h.close();
});

/** A fake external drive inside the test's temp folder. */
function drive(h: Harness, name = 'Backup'): string {
  const path = join(h.base, 'volumes', name);
  mkdirSync(path, { recursive: true });
  return path;
}
const status = (h: Harness) => h.api<BackupStatus>('GET', '/api/backup');
const backup = (h: Harness) =>
  h.api<{ result: { copied: number; skipped: number; removed: number } }>(
    'POST',
    '/api/backup/run',
  );

describe('backup', () => {
  it('BAK-1.1, BAK-1.4: lists external drives, accepts a chosen drive and backs up now; refused without the drive', async () => {
    const h = await harness();
    h.system.vols = [{ name: 'Backup', path: '/Volumes/Backup' }];
    expect(await h.api('GET', '/api/backup/volumes')).toEqual(h.system.vols);
    await h.api('POST', '/api/backup/run', undefined, 400); // no drive chosen yet
    const path = drive(h);
    const s = await h.api<BackupStatus>('PUT', '/api/backup/target', { path });
    expect(s).toMatchObject({ backupPath: path, driveConnected: true, lastSuccessAt: null });
    await h.api('PUT', '/api/backup/target', { path: join(h.base, 'nope') }, 400);
    makeVideo(h, 'A');
    await backup(h);
    const after = await status(h);
    expect(after.lastRun).toMatchObject({ status: 'ok', trigger: 'manual' });
    expect(after.lastSuccessAt).not.toBeNull();
    // Only one backup at a time.
    const first = h.ctx.services.backup.run();
    await expect(h.ctx.services.backup.run()).rejects.toMatchObject({ status: 409 });
    await first;
    rmSync(path, { recursive: true });
    expect((await status(h)).driveConnected).toBe(false);
    await h.api('POST', '/api/backup/run', undefined, 400);
  });

  it('BAK-1.2, BAK-1.3: a backup starts by itself when the drive appears, and again after 24 hours while connected', async () => {
    const h = await harness({ clock: 'fake' });
    const clock = h.clock as FakeClock;
    const path = drive(h);
    await h.api('PUT', '/api/backup/target', { path });
    makeVideo(h, 'A');
    rmSync(path, { recursive: true }); // unplugged
    const tick = () => h.ctx.services.backup.tick();
    expect(await tick()).toBe(false);
    mkdirSync(path); // plugged in
    expect(await tick()).toBe(true);
    expect((await status(h)).lastRun).toMatchObject({ status: 'ok', trigger: 'auto' });
    expect(await tick()).toBe(false);
    clock.advanceMs(23 * HOUR);
    expect(await tick()).toBe(false);
    clock.advanceMs(2 * HOUR);
    expect(await tick()).toBe(true);
    // Unplug and plug again: backs up at once.
    rmSync(path, { recursive: true });
    expect(await tick()).toBe(false);
    mkdirSync(path);
    expect(await tick()).toBe(true);
  });

  it('BAK-2.1, BAK-2.2, BAK-2.3: only new or changed files are copied; an unchanged library copies nothing', async () => {
    const h = await harness({ startQueue: true });
    await h.api('PUT', '/api/backup/target', { path: drive(h) });
    const a = await importTestVideo(h, 'a');
    await importTestVideo(h, 'b');
    const first = (await backup(h)).result;
    expect(first.copied).toBeGreaterThanOrEqual(8); // 2 × (video, json, thumb, preview)
    const dest = join(h.base, 'volumes', 'Backup', BACKUP_DIR_NAME, 'videos', a, 'video.mp4');
    const mtime = statSync(dest).mtimeMs;
    expect((await backup(h)).result).toMatchObject({ copied: 0, removed: 0 });
    await h.api('PATCH', `/api/videos/${a}`, { title: 'Renamed' });
    expect((await backup(h)).result.copied).toBe(1); // only video.json
    expect(statSync(dest).mtimeMs).toBe(mtime);
  });

  it('BAK-3.1, BAK-3.2: the backup folder can be read without the app', async () => {
    const h = await harness({ startQueue: true });
    const path = drive(h);
    await h.api('PUT', '/api/backup/target', { path });
    const id = await importTestVideo(h, 'readable');
    await h.api('PATCH', `/api/videos/${id}`, {
      title: 'Shim Sham',
      notes: 'n',
      songTitle: 'Tuxedo Junction',
    });
    await h.api('PUT', `/api/videos/${id}/categories`, { valueIds: [V.lindy] });
    await h.api('PUT', `/api/videos/${id}/tags`, { tags: ['herrang'] });
    await h.api('POST', `/api/videos/${id}/markers`, { timeMs: 500, label: 'freeze' });
    await h.api('POST', `/api/videos/${id}/loops`, { name: 'L', startMs: 100, endMs: 900 });
    await h.api('POST', '/api/practice', { ids: [id] });
    const linked = makeVideo(h, 'Linked one', { source_url: 'https://youtu.be/abc' });
    await backup(h);
    const root = join(path, BACKUP_DIR_NAME);
    const manifest = JSON.parse(readFileSync(join(root, 'backup-manifest.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    expect(manifest).toMatchObject({
      format: 'dance-library/backup',
      formatVersion: 1,
      videoCount: 2,
    });
    expect(readFileSync(join(root, 'README.txt'), 'utf8')).toContain('videos/<id>/video.mp4');
    for (const f of ['video.mp4', 'video.json', 'thumb.jpg', 'preview.mp4'])
      expect(existsSync(join(root, 'videos', id, f))).toBe(true);
    expect(existsSync(join(root, 'videos', id, 'frames'))).toBe(false);
    expect(existsSync(join(root, 'videos', linked, 'video.json'))).toBe(true);
    expect(existsSync(join(root, 'videos', linked, 'video.mp4'))).toBe(false);
    const sc = JSON.parse(
      readFileSync(join(root, 'videos', id, 'video.json'), 'utf8'),
    ) as SidecarV1;
    expect(sc).toMatchObject({
      title: 'Shim Sham',
      notes: 'n',
      song: { title: 'Tuxedo Junction' },
      tags: ['herrang'],
      categories: [{ group: 'Dance style', path: ['Swing', 'Lindy Hop'] }],
      markers: [{ timeMs: 500, label: 'freeze' }],
      loops: [{ name: 'L', startMs: 100, endMs: 900 }],
      practicePosition: 1,
    });
    const db = new DatabaseSync(join(root, 'library.sqlite'), { readOnly: true });
    expect((db.prepare('SELECT COUNT(*) AS n FROM videos').get() as { n: number }).n).toBe(2);
    db.close();
  });

  it('BAK-5.1, BAK-5.2: the last backup is shown, with a warning after 7 days without one (or none, once there are videos)', async () => {
    const h = await harness({ clock: 'fake' });
    const clock = h.clock as FakeClock;
    expect((await status(h)).warning).toBe(false); // empty library
    makeVideo(h, 'A');
    expect((await status(h)).warning).toBe(true);
    await h.api('PUT', '/api/backup/target', { path: drive(h) });
    await backup(h);
    const s = await status(h);
    expect(s).toMatchObject({ warning: false, lastSuccessAt: clock.now().toISOString() });
    clock.advanceDays(7);
    expect((await status(h)).warning).toBe(false);
    clock.advanceMs(HOUR);
    expect((await status(h)).warning).toBe(true);
  });

  it('BAK-6.1, BAK-6.2, BAK-6.3: trashed videos and files stay in the backup until they are purged from the app trash', async () => {
    const h = await harness({ clock: 'fake', startQueue: true });
    const clock = h.clock as FakeClock;
    const path = drive(h);
    await h.api('PUT', '/api/backup/target', { path });
    const gone = await importTestVideo(h, 'gone');
    h.downloader.videoSeconds = 1;
    await h.api('POST', '/api/add', {
      text: 'https://www.youtube.com/watch?v=bak6linkonly',
      mode: 'download',
    });
    await h.drain();
    const page = await h.api<VideoPage>('GET', '/api/videos');
    const linkOnly = page.items.find((v) => v.id !== gone)!.id;
    await backup(h);
    const dir = (id: string) => join(path, BACKUP_DIR_NAME, 'videos', id);
    expect(existsSync(join(dir(linkOnly), 'video.mp4'))).toBe(true);

    await h.api('DELETE', `/api/videos/${gone}`);
    await h.api('POST', `/api/videos/${linkOnly}/keep-link-only`);
    await backup(h);
    expect(existsSync(join(dir(gone), 'video.mp4'))).toBe(true);
    expect(existsSync(join(dir(linkOnly), 'video.mp4'))).toBe(true);
    expect(existsSync(join(dir(linkOnly), 'video.json'))).toBe(true);

    clock.advanceDays(30);
    h.ctx.services.trash.purgeExpired();
    const r = (await backup(h)).result;
    expect(r.removed).toBeGreaterThanOrEqual(2);
    expect(existsSync(dir(gone))).toBe(false);
    expect(existsSync(join(dir(linkOnly), 'video.mp4'))).toBe(false);
    expect(existsSync(join(dir(linkOnly), 'video.json'))).toBe(true);
  });
  it('BAK-1.2: while the app runs, plugging in the chosen drive starts a backup by itself', async () => {
    const h = await harness({ config: { driveCheckMs: 50 } });
    const path = drive(h);
    await h.api('PUT', '/api/backup/target', { path });
    makeVideo(h, 'A');
    rmSync(path, { recursive: true }); // unplugged
    h.ctx.startBackground();
    await new Promise((r) => setTimeout(r, 200));
    expect((await status(h)).lastRun).toBeNull();
    mkdirSync(path); // plugged in
    await expect
      .poll(async () => (await status(h)).lastRun?.trigger, { timeout: 5000 })
      .toBe('auto');
  });

  it('BAK-2.1: a video file whose size or modification time changed is copied again', async () => {
    const h = await harness({ startQueue: true });
    const path = drive(h);
    await h.api('PUT', '/api/backup/target', { path });
    const a = await importTestVideo(h, 'a');
    await backup(h);
    const copy = (f: string) => join(path, BACKUP_DIR_NAME, 'videos', a, f);
    const video = h.ctx.paths.videoFile(a);
    const later = new Date(Math.round(statSync(video).mtimeMs) + 60_000);
    utimesSync(video, later, later); // same bytes, a newer time
    expect((await backup(h)).result.copied).toBe(1);
    expect(Math.round(statSync(copy('video.mp4')).mtimeMs)).toBe(later.getTime());
    const thumb = h.ctx.paths.thumb(a);
    const { mtime } = statSync(thumb);
    writeFileSync(thumb, Buffer.concat([readFileSync(thumb), Buffer.from('x')]));
    utimesSync(thumb, mtime, mtime); // one byte more, the same time
    expect((await backup(h)).result.copied).toBe(1);
    expect(statSync(copy('thumb.jpg')).size).toBe(statSync(thumb).size);
  });

  it('BAK-2.3, BAK-2.4, BAK-2.5: on a FAT32 drive, a second backup with no changes copies and removes nothing', async () => {
    const h = await harness();
    h.system.fat32 = true;
    const path = drive(h);
    await h.api('PUT', '/api/backup/target', { path });
    const id = makeVideo(h, 'A');
    const file = join(h.ctx.paths.videoDir(id), 'video.mp4');
    writeFileSync(file, 'video');
    utimesSync(file, 1_750_000_001.9, 1_750_000_001.9);
    const thumb = join(h.ctx.paths.videoDir(id), 'thumb.jpg');
    writeFileSync(thumb, 'thumb');
    await backup(h);
    // What such a drive does to the copies: times in steps of 2 seconds, and a hidden companion of each file for its
    // extended attributes. Finder leaves its own file, and a copy cut short a partial one.
    const dir = join(path, BACKUP_DIR_NAME, 'videos', id);
    utimesSync(join(dir, 'video.mp4'), 1_750_000_000, 1_750_000_000);
    for (const f of [
      '._video.mp4',
      '._video.json',
      '._thumb.jpg',
      '.DS_Store',
      'video.mp4.partial',
    ])
      writeFileSync(join(dir, f), 'x');
    expect((await backup(h)).result).toMatchObject({ copied: 0, removed: 0 });

    // On any other drive, or when the format can't be told, those times mean that the file changed (BAK-2.4).
    h.system.fat32 = false;
    expect((await backup(h)).result).toMatchObject({ copied: 1, removed: 0 });
    utimesSync(join(dir, 'video.mp4'), 1_750_000_000, 1_750_000_000);
    h.system.fat32 = new Error('no answer');
    expect((await backup(h)).result).toMatchObject({ copied: 1, removed: 0 });

    // A file that left the library still counts, once: one kept as a link only, which has left the trash (BAK-6.14).
    rmSync(file);
    h.ctx.db.run("INSERT INTO purged_files (video_id, purged_at) VALUES (?, '2026-01-01')", id);
    writeFileSync(join(dir, '._video.mp4'), 'x');
    expect((await backup(h)).result).toMatchObject({ copied: 0, removed: 1 });
    expect(readdirSync(dir).sort()).toEqual(['thumb.jpg', 'video.json']);
  });

  it('BAK-2.2: a sidecar written again with the same content is not rewritten in the backup', async () => {
    const h = await harness();
    await h.api('PUT', '/api/backup/target', { path: drive(h) });
    const id = makeVideo(h, 'A');
    await backup(h);
    h.ctx.services.sidecars.write(id);
    const later = new Date(Date.now() + 60_000);
    utimesSync(h.ctx.paths.sidecar(id), later, later);
    expect((await backup(h)).result.copied).toBe(0);
  });

  it('BAK-3.3: every file of the backup is replaced in one step: the previous one is never written to', async () => {
    const h = await harness({ startQueue: true });
    const path = drive(h);
    await h.api('PUT', '/api/backup/target', { path });
    const id = await importTestVideo(h, 'a');
    await backup(h);
    const root = join(path, BACKUP_DIR_NAME);
    const files = [
      'backup-manifest.json',
      'library.sqlite',
      'README.txt',
      `videos/${id}/video.json`,
      `videos/${id}/video.mp4`,
    ];
    writeFileSync(join(root, 'README.txt'), 'of an earlier version');
    // An open file goes on showing the previous content only if the new one was put in its place whole.
    const before = files.map((f) => ({ f, fd: openSync(join(root, f), 'r') }));
    const contents = files.map((f) => readFileSync(join(root, f)));
    try {
      await h.api('PATCH', `/api/videos/${id}`, { title: 'Renamed' });
      const later = new Date(Date.now() + 60_000);
      utimesSync(h.ctx.paths.videoFile(id), later, later);
      await backup(h);
      before.forEach(({ f, fd }, i) => {
        expect(readFileSync(fd).equals(contents[i]!), f).toBe(true);
        expect(statSync(join(root, f)).ino, f).not.toBe(fstatSync(fd).ino);
      });
    } finally {
      for (const { fd } of before) closeSync(fd);
    }
    const left = (readdirSync(root, { recursive: true }) as string[]).filter((f) =>
      f.includes('.partial'),
    );
    expect(left).toEqual([]);
  });

  it('BAK-3.1: the backup is one folder on the drive, named Dance Library Backup', async () => {
    const h = await harness();
    const path = drive(h);
    await h.api('PUT', '/api/backup/target', { path });
    makeVideo(h, 'A');
    await backup(h);
    expect(readdirSync(path)).toEqual(['Dance Library Backup']);
    expect(existsSync(join(path, 'Dance Library Backup', 'backup-manifest.json'))).toBe(true);
  });

  it('BAK-3.2: video.json in the backup holds the source: link, site, key, title, channel, upload date and description', async () => {
    const h = await harness();
    const path = drive(h);
    await h.api('PUT', '/api/backup/target', { path });
    const id = makeVideo(h, 'Linked', {
      source_url: 'https://www.youtube.com/watch?v=aaaaaaaaaa1',
      source_site: 'youtube',
      source_key: 'youtube:aaaaaaaaaa1',
      source_title: 'Original',
      source_channel: 'Chan',
      source_upload_date: '2024-01-02',
      source_description: 'Desc',
    });
    await backup(h);
    const sc = JSON.parse(
      readFileSync(join(path, BACKUP_DIR_NAME, 'videos', id, 'video.json'), 'utf8'),
    ) as SidecarV1;
    expect(sc.source).toEqual({
      url: 'https://www.youtube.com/watch?v=aaaaaaaaaa1',
      site: 'youtube',
      key: 'youtube:aaaaaaaaaa1',
      title: 'Original',
      channel: 'Chan',
      uploadDate: '2024-01-02',
      description: 'Desc',
    });
  });

  it('BAK-5.1, BAK-5.2: a failed backup does not count: the last backup and the warning still go by the last success', async () => {
    const h = await harness({ clock: 'fake' });
    const clock = h.clock as FakeClock;
    const path = drive(h);
    await h.api('PUT', '/api/backup/target', { path });
    makeVideo(h, 'A');
    await backup(h);
    const ok = clock.now().toISOString();
    clock.advanceDays(2);
    rmSync(join(path, BACKUP_DIR_NAME), { recursive: true });
    writeFileSync(join(path, BACKUP_DIR_NAME), 'not a folder'); // so the next backup fails
    await expect(h.ctx.services.backup.run()).rejects.toThrow();
    expect(await status(h)).toMatchObject({ lastSuccessAt: ok, lastRun: { status: 'error' } });
    clock.advanceDays(5);
    clock.advanceMs(HOUR);
    expect((await status(h)).warning).toBe(true);
  });
});

describe('restore', () => {
  /** A library with a bit of everything, backed up; returns the backup folder. */
  async function backedUpLibrary(h: Harness) {
    const path = drive(h);
    await h.api('PUT', '/api/backup/target', { path });
    const a = await importTestVideo(h, 'a');
    const b = await importTestVideo(h, 'b');
    const linked = makeVideo(h, 'Linked', {
      source_url: 'https://youtu.be/xyz',
      source_key: 'youtube:xyz',
    });
    const teacher = await h.api<{ id: number }>('POST', '/api/values', {
      groupId: 4,
      name: 'Skye & Frida',
    });
    await h.api('PATCH', `/api/videos/${a}`, { title: 'Alpha', notes: 'remember' });
    await h.api('PUT', `/api/videos/${a}/categories`, { valueIds: [V.balboa, teacher.id] });
    await h.api('PUT', `/api/videos/${a}/tags`, { tags: ['lollies'] });
    await h.api('POST', `/api/videos/${a}/markers`, { timeMs: 700, label: 'here' });
    await h.api('POST', `/api/videos/${a}/loops`, { name: 'Loop 1', startMs: 200, endMs: 900 });
    await h.api('POST', '/api/practice', { ids: [linked, a] });
    await h.api('DELETE', `/api/videos/${b}`);
    await h.api('PATCH', '/api/settings', { quality: 1080, language: 'es' });
    await backup(h);
    return { from: join(path, BACKUP_DIR_NAME), a, b, linked };
  }

  async function expectRestored(
    r: Harness,
    ids: { a: string; b: string; linked: string },
    files = true,
  ) {
    const a = await r.api<VideoDetail>('GET', `/api/videos/${ids.a}`);
    expect(a).toMatchObject({
      title: 'Alpha',
      notes: 'remember',
      tags: ['lollies'],
      kind: 'local',
      status: 'ready',
    });
    expect(a.categories.map((c) => c.path).sort()).toEqual(['Skye & Frida', 'Swing › Balboa']);
    expect(a.markers.map((m) => [m.timeMs, m.label])).toEqual([[700, 'here']]);
    expect(a.loops.map((l) => [l.name, l.startMs, l.endMs])).toEqual([['Loop 1', 200, 900]]);
    expect((await r.api<VideoCard[]>('GET', '/api/practice')).map((v) => v.id)).toEqual([
      ids.linked,
      ids.a,
    ]);
    expect((await r.api<TrashItem[]>('GET', '/api/trash')).map((t) => t.videoId)).toEqual([ids.b]);
    expect((await r.api<VideoDetail>('GET', `/api/videos/${ids.linked}`)).kind).toBe('linked');
    expect((await r.api<VideoPage>('GET', '/api/videos?q=alpha')).total).toBe(1);
    if (files) {
      expect(existsSync(r.ctx.paths.videoFile(ids.a))).toBe(true);
      expect(existsSync(r.ctx.paths.thumb(ids.a))).toBe(true);
    }
  }

  it('BAK-4.1, BAK-4.3: an empty library is restored from the backup database with everything in it', async () => {
    const h = await harness({ startQueue: true });
    const ids = await backedUpLibrary(h);
    const r = await harness();
    const result = await r.api<{ count: number; method: string }>('POST', '/api/backup/restore', {
      from: ids.from,
    });
    expect(result).toEqual({ count: 3, method: 'database' });
    await expectRestored(r, ids);
    expect(await r.api<Settings>('GET', '/api/settings')).toMatchObject({
      quality: 1080,
      language: 'es',
    });
    const groups = await r.api<CategoryGroup[]>('GET', '/api/categories');
    expect(groups.find((g) => g.id === 4)!.values.map((v) => v.name)).toContain('Skye & Frida');
    // Restore is refused once the library has videos.
    await r.api('POST', '/api/backup/restore', { from: ids.from }, 409);
  });

  it('BAK-4.2: without a usable database the library is rebuilt from the video.json files', async () => {
    const h = await harness({ startQueue: true });
    const ids = await backedUpLibrary(h);
    writeFileSync(join(ids.from, 'library.sqlite'), 'not a database');
    const r = await harness();
    expect(await r.api('POST', '/api/backup/restore', { from: ids.from })).toEqual({
      count: 3,
      method: 'sidecars',
    });
    await expectRestored(r, ids);
  });

  it('BAK-4.2: a version-1 backup written by an older app version restores (fixture)', async () => {
    const r = await harness();
    const from = join(r.base, 'old-backup');
    cpSync(join(import.meta.dirname, '../fixtures/backup-v1'), from, { recursive: true });
    await makeTestVideo(join(from, 'videos/fixturevid01/video.mp4'), {
      seconds: 2,
      width: 640,
      height: 360,
    });
    expect(await r.api('POST', '/api/backup/restore', { from })).toEqual({
      count: 2,
      method: 'sidecars',
    });
    const v = await r.api<VideoDetail>('GET', '/api/videos/fixturevid01');
    expect(v).toMatchObject({
      title: 'Herräng social – Shim Sham',
      kind: 'local',
      status: 'ready',
      songTitle: 'Tuxedo Junction',
      recordedAt: '2025-07-20',
      tags: ['herrang', 'shim sham'],
    });
    expect(v.categories.map((c) => c.path).sort()).toEqual([
      'Frankie M.',
      'Social',
      'Swing › Lindy Hop',
    ]);
    expect(v.markers.map((m) => [m.timeMs, m.label, m.kind])).toEqual([
      [500, 'start', 'user'],
      [1500, 'freeze', 'chapter'],
    ]);
    expect(v.loops).toMatchObject([{ name: 'Breaks', startMs: 1000, endMs: 1800 }]);
    const l = await r.api<VideoDetail>('GET', '/api/videos/fixturelink1');
    expect(l).toMatchObject({
      kind: 'linked',
      status: 'linked',
      sourceUrl: 'https://www.youtube.com/watch?v=fixtureBal1',
    });
    expect((await r.api<VideoCard[]>('GET', '/api/practice')).map((x) => x.id)).toEqual([
      'fixturelink1',
      'fixturevid01',
    ]);
    // The same link pasted again is a duplicate (LNK-6 keys are rebuilt).
    const add = await r.api<{ results: { status: string }[] }>('POST', '/api/add', {
      text: 'https://youtu.be/fixtureBal1',
      mode: 'link',
    });
    expect(add.results[0]!.status).toBe('duplicate');
  });

  it('backup: folders that are not a backup, or a newer format, are refused', async () => {
    const r = await harness();
    const from = join(r.base, 'future');
    mkdirSync(from);
    await r.api('POST', '/api/backup/restore', { from }, 400);
    writeFileSync(
      join(from, 'backup-manifest.json'),
      JSON.stringify({ format: 'dance-library/backup', formatVersion: 99 }),
    );
    await r.api('POST', '/api/backup/restore', { from }, 400);
  });

  it('BAK-4.4: the restore script rebuilds a library before the app starts', async () => {
    const h = await harness({ startQueue: true });
    const ids = await backedUpLibrary(h);
    const to = join(h.base, 'new-mac-library');
    const { stdout } = await run(
      process.execPath,
      ['scripts/restore.ts', '--from', ids.from, '--to', to],
      {
        env: { ...process.env, DL_TEST: '1' },
      },
    );
    expect(stdout).toMatch(/Restored 3 videos/);
    const r = await harness({ libraryRoot: to });
    await expectRestored(r, ids);
  });
});
