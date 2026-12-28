// Items of the trash whose file isn't on this Mac: what the trash says of them, and what the drives keep (CLP-4.6 to
// CLP-4.8, BAK-6.14).
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { BACKUP_DIR_NAME } from '../../src/server/domain/backup.ts';
import type { TrashItem, VideoDetail } from '../../src/shared/types.ts';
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

const URL = 'https://www.youtube.com/watch?v=abcdefghijk';
const LONG_AGO = '2000-01-01T00:00:00.000Z';

function local(h: Harness, title: string): string {
  const id = makeVideo(h, title, { source_url: URL, thumb_version: 1, duration_ms: 60_000 });
  has(h, id, 'video.mp4');
  return id;
}
/** Gives a video a file with this content. */
function has(h: Harness, id: string, content: string): void {
  mkdirSync(h.ctx.paths.videoDir(id), { recursive: true });
  writeFileSync(h.ctx.paths.videoFile(id), content);
  h.ctx.services.videos.patch(id, {
    kind: 'local',
    status: 'ready',
    has_file: 1,
    file_size: content.length,
  });
}
const drive = (h: Harness, name: string) => {
  const path = join(h.base, 'volumes', name);
  mkdirSync(path, { recursive: true });
  return path;
};
async function backup(h: Harness, path: string): Promise<void> {
  await h.api('PUT', '/api/backup/target', { path });
  await h.api('POST', '/api/backup/run');
}
/** What a drive has of a video's file. */
function onDrive(path: string, id: string): string | null {
  const file = join(path, BACKUP_DIR_NAME, 'videos', id, 'video.mp4');
  return existsSync(file) ? readFileSync(file, 'utf8') : null;
}
const trash = (h: Harness) => h.api<TrashItem[]>('GET', '/api/trash');
const detail = (h: Harness, id: string) => h.api<VideoDetail>('GET', `/api/videos/${id}`);
const age = (h: Harness, item?: number) =>
  h.ctx.db.run(
    `UPDATE trash_items SET trashed_at = '${LONG_AGO}' WHERE id = COALESCE(?, id)`,
    item ?? null,
  );

/** A library restored from a drive that never had the file of a video kept as a link only. The other drive has it. */
async function withoutFile(method: 'database' | 'sidecars' = 'database') {
  const h = await harness();
  const id = local(h, 'Kept');
  local(h, 'Fine');
  const hasIt = drive(h, 'HasIt');
  const never = drive(h, 'Never');
  await backup(h, hasIt);
  h.ctx.services.trash.trashFile(id);
  await backup(h, hasIt);
  await backup(h, never);
  if (method === 'sidecars') rmSync(join(never, BACKUP_DIR_NAME, 'library.sqlite'));
  const n = await harness();
  expect(await n.api('POST', '/api/backup/restore', { from: never })).toMatchObject({ method });
  const item = (await trash(n))[0]!.id;
  return { n, id, item, hasIt, never };
}

for (const method of ['database', 'sidecars'] as const)
  it(`CLP-4.6: an item whose file is not on this Mac says so and cannot be restored (${method})`, async () => {
    const { n, id, item, hasIt } = await withoutFile(method);
    expect(await trash(n)).toMatchObject([{ id: item, fileMissing: true, untilEmptied: true }]);
    expect(await detail(n, id)).toMatchObject({ hasTrashedFile: false, trashedFileMissing: true });
    const before = n.ctx.db.get('SELECT * FROM videos WHERE id = ?', id);
    const app = await n.app();
    const res = await app.inject({ method: 'POST', url: `/api/trash/${item}/restore` });
    expect(res.statusCode).toBe(409);
    expect(n.ctx.db.get('SELECT * FROM videos WHERE id = ?', id)).toEqual(before);
    expect((await trash(n)).map((t) => t.id)).toEqual([item]);
    await backup(n, hasIt);
    expect(onDrive(hasIt, id)).toBe('video.mp4');
  });

it('CLP-4.6: an item with its file, and a deleted video without one, can be restored', async () => {
  const { n, id } = await withoutFile();
  const other = local(n, 'Other');
  const withFile = n.ctx.services.trash.trashFile(other);
  const deleted = n.ctx.services.trash.trashVideo(id, 'deleted');
  const list = await trash(n);
  for (const item of [withFile, deleted]) {
    expect(list.find((t) => t.id === item)).not.toHaveProperty('fileMissing');
    await n.api('POST', `/api/trash/${item}/restore`);
  }
  expect(await detail(n, other)).toMatchObject({ kind: 'local', trashedFileMissing: false });
  expect(await detail(n, id)).toMatchObject({ kind: 'linked', deletedAt: null });
});

it('CLP-4.7, BAK-6.14: such an item stays after 30 days, and its file in the backup, until the trash is emptied', async () => {
  const { n, id, item, hasIt } = await withoutFile();
  age(n);
  expect(n.ctx.services.trash.purgeExpired()).toBe(0);
  expect((await trash(n)).map((t) => t.id)).toEqual([item]);
  await backup(n, hasIt);
  expect(onDrive(hasIt, id)).toBe('video.mp4');
  n.ctx.services.trash.emptyNow();
  await backup(n, hasIt);
  expect(onDrive(hasIt, id)).toBeNull();
});

it('CLP-4.6, CLP-4.7: the item of a deleted video says that its file stays in the backup until the video leaves the trash', async () => {
  const { n, id, item, hasIt } = await withoutFile();
  const video = n.ctx.services.trash.trashVideo(id, 'deleted');
  const listed = async () => (await trash(n)).find((t) => t.id === item);
  expect(await listed()).toMatchObject({ untilEmptied: true, withDeletedVideo: true });
  // Its own 30 days don't count, only the video's.
  age(n, item);
  expect(n.ctx.services.trash.purgeExpired()).toBe(0);
  await backup(n, hasIt);
  expect(onDrive(hasIt, id)).toBe('video.mp4');
  await n.api('POST', `/api/trash/${video}/restore`);
  expect(await listed()).toMatchObject({ untilEmptied: true });
  expect(await listed()).not.toHaveProperty('withDeletedVideo');
});

it('CLP-4.7: such an item goes with its video when that is deleted for good', async () => {
  const { n, id, hasIt } = await withoutFile();
  const video = n.ctx.services.trash.trashVideo(id, 'deleted');
  age(n, video);
  n.ctx.services.trash.purgeExpired();
  expect(await trash(n)).toEqual([]);
  await backup(n, hasIt);
  expect(existsSync(join(hasIt, BACKUP_DIR_NAME, 'videos', id))).toBe(false);
});

it('CLP-4.7: once the video has a file again, the item goes after its 30 days, and the backups take the new file', async () => {
  const { n, id, item, hasIt } = await withoutFile();
  has(n, id, 'downloaded again');
  const [listed] = await trash(n);
  expect(listed).toMatchObject({ id: item, fileMissing: true, daysLeft: 30 });
  expect(listed).not.toHaveProperty('untilEmptied');
  expect(n.ctx.services.trash.purgeExpired()).toBe(0);
  age(n);
  expect(n.ctx.services.trash.purgeExpired()).toBe(1);
  await backup(n, hasIt);
  expect(onDrive(hasIt, id)).toBe('downloaded again');
});

/** Kept as a link twice; the older file is only on one drive, the newer one is on the other and on this Mac. */
async function twice() {
  const h = await harness();
  const id = local(h, 'Twice');
  local(h, 'Fine');
  const first = drive(h, 'First');
  const second = drive(h, 'Second');
  await backup(h, first);
  const older = h.ctx.services.trash.trashFile(id);
  has(h, id, 'newer');
  await backup(h, second);
  const newer = h.ctx.services.trash.trashFile(id);
  await backup(h, second);
  const n = await harness();
  await n.api('POST', '/api/backup/restore', { from: second });
  const list = await trash(n);
  expect(list.find((t) => t.id === older)).toMatchObject({ fileMissing: true, untilEmptied: true });
  expect(list.find((t) => t.id === newer)).not.toHaveProperty('fileMissing');
  return { n, id, older, newer, first, second };
}

it('CLP-4.6, BAK-6.3: with an older item without its file, the newer file leaves the backups once I empty the trash', async () => {
  const { n, id, older, first, second } = await twice();
  const app = await n.app();
  const res = await app.inject({ method: 'POST', url: `/api/trash/${older}/restore` });
  expect(res.statusCode).toBe(409);
  n.ctx.services.trash.emptyNow();
  await backup(n, first);
  await backup(n, second);
  expect([onDrive(first, id), onDrive(second, id)]).toEqual([null, null]);
});

it('CLP-4.7, BAK-6.3: when the newer file’s 30 days are over, both drives keep what they have until I empty the trash', async () => {
  const { n, id, older, first, second } = await twice();
  age(n);
  expect(n.ctx.services.trash.purgeExpired()).toBe(1);
  expect((await trash(n)).map((t) => t.id)).toEqual([older]);
  await backup(n, first);
  await backup(n, second);
  expect([onDrive(first, id), onDrive(second, id)]).toEqual(['video.mp4', 'newer']);
});

it('CLP-4.6: the newer file can still be put back while an older item has no file', async () => {
  const { n, id, newer } = await twice();
  expect(await detail(n, id)).toMatchObject({ hasTrashedFile: true, trashedFileMissing: false });
  await n.api('POST', `/api/trash/${newer}/restore`);
  expect(readFileSync(n.ctx.paths.videoFile(id), 'utf8')).toBe('newer');
});

it('CLP-4.7, BAK-6.14: an item of a video that is missing a newer file says nothing of the backup, which keeps that file', async () => {
  const { n, id, second } = await twice();
  // As a version before 1.8.0 left it: an item whose file wasn't there was put back.
  n.ctx.services.videos.patch(id, { file_missing: 1 });
  for (const t of await trash(n)) expect(t).not.toHaveProperty('untilEmptied');
  n.ctx.services.trash.emptyNow();
  await backup(n, second);
  expect(onDrive(second, id)).toBe('newer');
});

it('CLP-4.7: when a file left in its video’s own folder goes after 30 days, the older item doesn’t take it for its own', async () => {
  const { n, id, older, newer, first, second } = await twice();
  mkdirSync(n.ctx.paths.videoDir(id), { recursive: true });
  renameSync(join(n.ctx.paths.trashItemDir(newer), 'video.mp4'), n.ctx.paths.videoFile(id));
  age(n);
  expect(n.ctx.services.trash.purgeExpired()).toBe(1);
  expect(existsSync(n.ctx.paths.videoFile(id))).toBe(false);
  expect(n.ctx.services.trash.purgeExpired()).toBe(0);
  expect(await trash(n)).toMatchObject([{ id: older, untilEmptied: true }]);
  await backup(n, first);
  await backup(n, second);
  expect([onDrive(first, id), onDrive(second, id)]).toEqual(['video.mp4', 'newer']);
});

it('CLP-4.6: a file that a restore left in its video’s own folder is the newest item’s, whatever their numbers', async () => {
  const { n, id, older, newer } = await twice();
  // As a restore that couldn't move it leaves it; and the older item got a higher number.
  mkdirSync(n.ctx.paths.videoDir(id), { recursive: true });
  renameSync(join(n.ctx.paths.trashItemDir(newer), 'video.mp4'), n.ctx.paths.videoFile(id));
  n.ctx.db.run('UPDATE trash_items SET id = 9, trashed_at = ? WHERE id = ?', LONG_AGO, older);
  const list = await trash(n);
  expect(list.map((t) => [t.id, t.fileMissing ?? false])).toEqual([
    [newer, false],
    [9, true],
  ]);
  await n.api('POST', `/api/trash/${newer}/restore`);
  expect(await detail(n, id)).toMatchObject({ kind: 'local', status: 'ready' });
});

it('CLP-4.6: while a video is being shrunk, a file in its folder is not taken for the one in the trash', async () => {
  const { n, id, older, newer } = await twice();
  rmSync(n.ctx.paths.trashItemDir(newer), { recursive: true });
  mkdirSync(n.ctx.paths.videoDir(id), { recursive: true });
  writeFileSync(n.ctx.paths.videoFile(id), 'just shrunk');
  n.ctx.services.videos.patch(id, { status: 'processing' });
  expect(await trash(n)).toMatchObject([
    { id: newer, fileMissing: true },
    { id: older, fileMissing: true },
  ]);
  expect(() => n.ctx.services.trash.restore(newer)).toThrow('isn’t on this Mac');
  n.ctx.services.trash.emptyNow();
  expect(readFileSync(n.ctx.paths.videoFile(id), 'utf8')).toBe('just shrunk');
});

it('CLP-4.7, BAK-6.14: a copy of the newer file left in the video’s own folder goes with it, so the older item stays', async () => {
  const { n, id, older, newer, first } = await twice();
  // As a restore leaves it when the trash's own folder was still on this Mac.
  mkdirSync(n.ctx.paths.videoDir(id), { recursive: true });
  writeFileSync(n.ctx.paths.videoFile(id), 'newer');
  expect(existsSync(join(n.ctx.paths.trashItemDir(newer), 'video.mp4'))).toBe(true);
  age(n);
  expect(n.ctx.services.trash.purgeExpired()).toBe(1);
  expect(existsSync(n.ctx.paths.videoFile(id))).toBe(false);
  expect(await trash(n)).toMatchObject([{ id: older, untilEmptied: true }]);
  expect(n.ctx.services.trash.purgeExpired()).toBe(0);
  await backup(n, first);
  expect(onDrive(first, id)).toBe('video.mp4');
});

for (const method of ['database', 'sidecars'] as const)
  it(`CLP-4.7: when a restore brings the file of an expired item back, its 30 days start again (${method})`, async () => {
    const { n, id, hasIt: first } = await withoutFile();
    age(n);
    expect(n.ctx.services.trash.purgeExpired()).toBe(0);
    await backup(n, first);
    if (method === 'sidecars') rmSync(join(first, BACKUP_DIR_NAME, 'library.sqlite'));
    const next = await harness();
    // With the background running, as in the app, a restore ends with a purge.
    next.ctx.startBackground();
    await next.api('POST', '/api/backup/restore', { from: first });
    await next.ctx.stopBackground();
    const [item] = await trash(next);
    expect(item).toMatchObject({ videoId: id, daysLeft: 30 });
    expect(item).not.toHaveProperty('fileMissing');
    // Its video.json says so too, for a rebuild from it.
    expect(JSON.parse(readFileSync(next.ctx.paths.sidecar(id), 'utf8'))).toMatchObject({
      trashedFile: { trashedAt: item!.trashedAt },
    });
    await backup(next, first);
    expect(onDrive(first, id)).toBe('video.mp4');
    // Then it goes like any other.
    age(next);
    expect(next.ctx.services.trash.purgeExpired()).toBe(1);
    await backup(next, first);
    expect(onDrive(first, id)).toBeNull();
  });

for (const method of ['database', 'sidecars'] as const)
  it(`CLP-4.7: when a restore brings back a deleted video whose 30 days are over, they start again (${method})`, async () => {
    const h = await harness();
    const id = local(h, 'Deleted');
    const recent = local(h, 'Recent');
    local(h, 'Fine');
    const path = drive(h, 'First');
    await backup(h, path);
    h.ctx.services.trash.trashFile(id);
    h.ctx.services.trash.trashVideo(id, 'deleted');
    h.ctx.services.trash.trashVideo(recent, 'deleted');
    const since = new Date(Date.now() - 10 * 86_400_000).toISOString();
    for (const [video, at] of [
      [id, LONG_AGO],
      [recent, since],
    ]) {
      h.ctx.db.run('UPDATE trash_items SET trashed_at = ? WHERE video_id = ?', at!, video!);
      h.ctx.db.run('UPDATE videos SET deleted_at = ? WHERE id = ?', at!, video!);
      h.ctx.services.sidecars.write(video!);
    }
    await backup(h, path);
    if (method === 'sidecars') rmSync(join(path, BACKUP_DIR_NAME, 'library.sqlite'));
    const n = await harness();
    // With the background running, as in the app, a restore ends with a purge.
    n.ctx.startBackground();
    await n.api('POST', '/api/backup/restore', { from: path });
    await n.ctx.stopBackground();
    const list = await trash(n);
    expect(list.filter((t) => t.videoId === id).map((t) => [t.kind, t.daysLeft])).toEqual(
      expect.arrayContaining([
        ['video', 30],
        ['file', 30],
      ]),
    );
    const video = list.find((t) => t.videoId === id && t.kind === 'video')!;
    expect(JSON.parse(readFileSync(n.ctx.paths.sidecar(id), 'utf8'))).toMatchObject({
      deletedAt: video.trashedAt,
    });
    expect(list.find((t) => t.videoId === recent)).toMatchObject({ trashedAt: since });
    await backup(n, path);
    expect(onDrive(path, id)).toBe('video.mp4');
  });

it('CLP-4.7: an item whose 30 days are not over keeps its date when a restore brings its file back', async () => {
  const h = await harness();
  const id = local(h, 'Kept');
  local(h, 'Fine');
  const path = drive(h, 'First');
  await backup(h, path);
  h.ctx.services.trash.trashFile(id);
  const since = new Date(Date.now() - 10 * 86_400_000).toISOString();
  h.ctx.db.run('UPDATE trash_items SET trashed_at = ?', since);
  await backup(h, path);
  const n = await harness();
  await n.api('POST', '/api/backup/restore', { from: path });
  expect(await trash(n)).toMatchObject([{ videoId: id, trashedAt: since }]);
});

it('CLP-4.6: an older item that goes after 30 days leaves the newer one’s file in the video’s own folder, also of the same size', async () => {
  const h = await harness();
  const id = local(h, 'Twice');
  const older = h.ctx.services.trash.trashFile(id);
  has(h, id, 'video.mp4');
  const newer = h.ctx.services.trash.trashFile(id);
  // As a restore that couldn't move it leaves it.
  mkdirSync(h.ctx.paths.videoDir(id), { recursive: true });
  renameSync(join(h.ctx.paths.trashItemDir(newer), 'video.mp4'), h.ctx.paths.videoFile(id));
  age(h, older);
  expect(h.ctx.services.trash.purgeExpired()).toBe(1);
  await h.api('POST', `/api/trash/${newer}/restore`);
  expect(readFileSync(h.ctx.paths.videoFile(id), 'utf8')).toBe('video.mp4');
});

it('CLP-4.7: the 30 days also start again when the file is still in the trash of this Mac', async () => {
  const h = await harness();
  const id = local(h, 'Twice');
  local(h, 'Fine');
  const path = drive(h, 'First');
  await backup(h, path);
  const older = h.ctx.services.trash.trashFile(id);
  has(h, id, 'newer');
  await backup(h, path);
  const newer = h.ctx.services.trash.trashFile(id);
  // The older one is over its 30 days, the newer one isn't.
  age(h, older);
  await backup(h, path);
  // Only the library's database was lost.
  const n = await harness();
  cpSync(h.ctx.paths.trash, n.ctx.paths.trash, { recursive: true });
  n.ctx.startBackground();
  await n.api('POST', '/api/backup/restore', { from: path });
  await n.ctx.stopBackground();
  // Both have their days, and the newer one is still the newest.
  expect((await trash(n)).map((t) => [t.id, t.daysLeft])).toEqual([
    [newer, 30],
    [older, 30],
  ]);
  await backup(n, path);
  expect(onDrive(path, id)).toBe('newer');
});
