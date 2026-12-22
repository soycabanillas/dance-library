// Whose backup it is (BAK-6.4 to BAK-6.10) and what a restored library takes over (BAK-4.5 to BAK-4.9).
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { BACKUP_DIR_NAME } from '../../src/server/domain/backup.ts';
import type { BackupStatus, VideoPage } from '../../src/shared/types.ts';
import { makeVideo } from '../helpers/fixtures.ts';
import { createHarness, type Harness } from '../helpers/harness.ts';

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
const root = (path: string) => join(path, BACKUP_DIR_NAME);
const status = (h: Harness) => h.api<BackupStatus>('GET', '/api/backup');
const choose = (h: Harness, path: string) =>
  h.api<BackupStatus>('PUT', '/api/backup/target', { path });
const backup = async (h: Harness) =>
  (await h.api<{ result: { copied: number; removed: number } }>('POST', '/api/backup/run')).result;
const refused = (h: Harness) => h.api('POST', '/api/backup/run', undefined, 409);
const restore = (h: Harness, from: string) =>
  h.api<{ count: number; method: string }>('POST', '/api/backup/restore', { from });
const libraryId = (h: Harness) => h.ctx.services.settings.get('library.id');
const folders = (path: string) => readdirSync(join(root(path), 'videos')).sort();
const manifestFile = (path: string) => join(root(path), 'backup-manifest.json');
const manifest = (path: string) =>
  JSON.parse(readFileSync(manifestFile(path), 'utf8')) as Record<string, unknown>;
function editManifest(path: string, change: (m: Record<string, unknown>) => void): void {
  const m = manifest(path);
  change(m);
  writeFileSync(manifestFile(path), JSON.stringify(m));
}
/** Every file of a backup with its content and time, to see that nothing changed. */
function contents(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of readdirSync(root(path), { recursive: true }) as string[]) {
    const file = join(root(path), f);
    const s = statSync(file);
    out[f] = s.isFile() ? `${s.mtimeMs} ${readFileSync(file).toString('base64')}` : 'folder';
  }
  return out;
}
/** A video folder in the backup that this library never had. */
function addStranger(path: string): string {
  const dir = join(root(path), 'videos', 'zzzzzzzzzzzz');
  mkdirSync(dir);
  writeFileSync(join(dir, 'video.json'), '{}');
  return dir;
}

/** A library with videos and its backup. */
async function backedUp(titles = ['A', 'B']) {
  const h = await harness();
  const path = drive(h);
  const ids = titles.map((t) => makeVideo(h, t));
  await choose(h, path);
  await backup(h);
  return { h, path, ids };
}

describe('a drive that already has a backup', () => {
  it('BAK-4.5, BAK-6.7, BAK-6.10: an empty library leaves it as it is and can restore it', async () => {
    const { path, ids } = await backedUp();
    const before = contents(path);
    const n = await harness();
    const s = await choose(n, path);
    expect(s.refused).toEqual({
      reason: 'restore-first',
      videoCount: 2,
      createdAt: manifest(path).createdAt,
    });
    expect(await n.ctx.services.backup.tick()).toBe(false); // by itself
    await refused(n); // "Back up now"
    expect(await status(n)).toMatchObject({ lastRun: null, lastSuccessAt: null, warning: false });
    expect(contents(path)).toEqual(before);
    // What the button sends: the chosen drive.
    expect((await restore(n, s.backupPath!)).count).toBe(2);
    expect((await status(n)).refused).toBeNull();
    expect((await backup(n)).removed).toBe(0);
    expect(folders(path)).toEqual([...ids].sort());
  });

  it('BAK-4.6: when that backup cannot be restored, the status says so', async () => {
    const { path } = await backedUp();
    const n = await harness();
    const reason = async () => (await choose(n, path)).refused?.reason;
    const good = readFileSync(manifestFile(path), 'utf8');
    editManifest(path, (m) => (m.formatVersion = 2));
    expect(await reason()).toBe('cannot-restore');
    writeFileSync(manifestFile(path), good.slice(0, 20));
    expect(await reason()).toBe('cannot-restore');
    await n.api('POST', '/api/backup/restore', { from: path }, 400);
    rmSync(manifestFile(path));
    expect((await choose(n, path)).refused).toEqual({
      reason: 'cannot-restore',
      videoCount: 2,
      createdAt: null,
    });
    const before = contents(path);
    await refused(n);
    expect(await n.ctx.services.backup.tick()).toBe(false);
    expect(contents(path)).toEqual(before);
  });

  it('BAK-6.7, BAK-6.9, BAK-6.10: another library is refused, and its last backup and warning stay as they were', async () => {
    const { path } = await backedUp();
    const before = contents(path);
    const other = await harness();
    makeVideo(other, 'Other');
    await choose(other, drive(other, 'Own'));
    await backup(other);
    const ok = await status(other);
    expect(ok.refused).toBeNull();
    const s = await choose(other, path);
    expect(s.refused).toEqual({
      reason: 'other-library',
      videoCount: 2,
      createdAt: manifest(path).createdAt,
    });
    expect(await other.ctx.services.backup.tick()).toBe(false);
    await refused(other);
    expect(await status(other)).toMatchObject({
      lastRun: ok.lastRun,
      lastSuccessAt: ok.lastSuccessAt,
      warning: false,
    });
    expect(contents(path)).toEqual(before);
    // Another folder on the same drive is fine.
    const folder = join(path, 'Mine');
    mkdirSync(folder);
    expect((await choose(other, folder)).refused).toBeNull();
    expect((await backup(other)).copied).toBeGreaterThan(0);
    expect(contents(path)).toEqual(before);
  });

  it('BAK-6.11: a drive that cannot be read is a failed backup, and the status still answers', async () => {
    const { h, path } = await backedUp();
    editManifest(path, (m) => delete m.libraryId); // so only its videos would say whose it is
    const videos = join(root(path), 'videos');
    rmSync(videos, { recursive: true });
    writeFileSync(videos, 'not a folder');
    const before = contents(path);
    expect(await status(h)).toMatchObject({ driveConnected: true, refused: null });
    await h.api('POST', '/api/backup/run', undefined, 500);
    expect((await status(h)).lastRun).toMatchObject({ status: 'error', trigger: 'manual' });
    await choose(h, path); // as if plugged in again
    expect(await h.ctx.services.backup.tick()).toBe(true);
    expect((await status(h)).lastRun).toMatchObject({ status: 'error', trigger: 'auto' });
    expect(contents(path)).toEqual(before);
  });

  it('BAK-6.7: a backup with no videos is refused to another library too', async () => {
    const { h, path } = await backedUp([]);
    const other = await harness();
    makeVideo(other, 'Other');
    expect((await choose(other, path)).refused).toMatchObject({
      reason: 'other-library',
      videoCount: 0,
    });
    await refused(other);
    makeVideo(h, 'First');
    expect((await backup(h)).copied).toBeGreaterThan(0); // its own library goes on
  });
});

describe('library IDs', () => {
  it('BAK-6.6: a library has an ID from the start, the same after a restart, and writes it in each backup', async () => {
    const { h, path } = await backedUp();
    const id = libraryId(h);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    expect(manifest(path).libraryId).toBe(id);
    const again = await harness({ libraryRoot: h.ctx.paths.root });
    expect(libraryId(again)).toBe(id);
    const fresh = await harness();
    expect(libraryId(fresh)).toMatch(/^[0-9a-f-]{36}$/);
    expect(libraryId(fresh)).not.toBe(id);
  });

  it('BAK-6.8: a backup made before 1.3.0 goes on when it shares a video, and gets the ID', async () => {
    const { h, path, ids } = await backedUp();
    editManifest(path, (m) => delete m.libraryId);
    const other = await harness();
    makeVideo(other, 'Other');
    expect((await choose(other, path)).refused?.reason).toBe('other-library');
    await refused(other);

    expect((await status(h)).refused).toBeNull();
    expect(await backup(h)).toMatchObject({ copied: 0, removed: 0 });
    expect(folders(path)).toEqual([...ids].sort());
    expect(manifest(path).libraryId).toBe(libraryId(h));
  });

  it('BAK-6.8: a first backup that was cut short (no manifest yet) goes on', async () => {
    const { h, path } = await backedUp();
    rmSync(manifestFile(path));
    rmSync(join(root(path), 'library.sqlite'));
    expect((await status(h)).refused).toBeNull();
    await backup(h);
    expect(manifest(path).libraryId).toBe(libraryId(h));
  });

  it('BAK-6.8: a library whose database went back to a copy without an ID still backs up to its drives', async () => {
    const { h, path } = await backedUp();
    const second = drive(h, 'Second');
    await choose(h, second);
    await backup(h);
    const old = libraryId(h);
    h.ctx.db.run("DELETE FROM settings WHERE key LIKE 'library.%'"); // as in a database from 1.2.1
    const back = await harness({ libraryRoot: h.ctx.paths.root });
    expect(libraryId(back)).not.toBe(old);
    for (const p of [path, second]) {
      expect((await choose(back, p)).refused).toBeNull();
      expect((await backup(back)).removed).toBe(0);
      expect(manifest(p).libraryId).toBe(libraryId(back));
    }
    // A library restored from this one keeps its backup, even with the same videos in it.
    const third = drive(h, 'Third');
    cpSync(root(path), root(third), { recursive: true });
    editManifest(third, (m) => Object.assign(m, { libraryId: 'someone-else', restored: true }));
    expect((await choose(back, third)).refused?.reason).toBe('other-library');
  });

  it('BAK-6.8: after a rollback, a drive the older release or nobody wrote to does not make it forget the others', async () => {
    const { h, path } = await backedUp();
    const second = drive(h, 'Second');
    await choose(h, second);
    await backup(h);
    h.ctx.db.run("DELETE FROM settings WHERE key LIKE 'library.%'"); // the copy from before the update
    editManifest(path, (m) => delete m.libraryId); // 1.2.1 backed up here
    const back = await harness({ libraryRoot: h.ctx.paths.root });
    for (const p of [path, drive(h, 'Blank'), second]) {
      expect((await choose(back, p)).refused).toBeNull();
      await backup(back);
    }
  });

  it('BAK-6.8: a library restored from a drive that had its earlier ID can use its other drives', async () => {
    const { h, path } = await backedUp();
    const second = drive(h, 'Second');
    await choose(h, second);
    await backup(h);
    h.ctx.db.run("DELETE FROM settings WHERE key LIKE 'library.%'");
    const back = await harness({ libraryRoot: h.ctx.paths.root });
    await choose(back, path);
    await backup(back);
    const n = await harness();
    await restore(n, path); // the second drive still has the earlier ID
    expect((await choose(n, second)).refused).toBeNull();
  });

  it('BAK-6.8: a library rebuilt from the video.json files of such a drive can use its other drives', async () => {
    const { h, path } = await backedUp();
    const second = drive(h, 'Second');
    await choose(h, second);
    await backup(h);
    h.ctx.db.run("DELETE FROM settings WHERE key LIKE 'library.%'");
    const back = await harness({ libraryRoot: h.ctx.paths.root });
    await choose(back, path);
    await backup(back);
    rmSync(join(root(path), 'library.sqlite'));
    const n = await harness();
    expect((await restore(n, path)).method).toBe('sidecars');
    expect((await choose(n, second)).refused).toBeNull();
    // Not one that another restored library took over.
    editManifest(second, (m) => Object.assign(m, { libraryId: 'someone-else', restored: true }));
    expect((await status(n)).refused?.reason).toBe('other-library');
  });

  it('BAK-4.7, BAK-6.8: an old Mac that just updated cannot take back what a restored library took over', async () => {
    const { h, path } = await backedUp();
    editManifest(path, (m) => delete m.libraryId); // made by 1.2.1
    const n = await harness();
    await restore(n, path);
    await choose(n, path);
    await backup(n);
    h.ctx.db.run("DELETE FROM settings WHERE key LIKE 'library.%'"); // the old Mac updates now
    const updated = await harness({ libraryRoot: h.ctx.paths.root });
    expect((await status(updated)).refused?.reason).toBe('other-library');
    await refused(updated);
  });

  it('BAK-6.8: a backup the previous version made of a library that was still empty goes on', async () => {
    const { h, path } = await backedUp([]);
    editManifest(path, (m) => delete m.libraryId);
    makeVideo(h, 'First');
    expect((await status(h)).refused).toBeNull();
    expect((await backup(h)).copied).toBeGreaterThan(0);
  });

  it('BAK-6.5, BAK-6.8: a backup without an ID whose videos were all deleted since goes on and loses them', async () => {
    const { h, path, ids } = await backedUp();
    editManifest(path, (m) => delete m.libraryId);
    for (const id of ids) h.ctx.services.trash.trashVideo(id, 'deleted');
    h.ctx.services.trash.emptyNow();
    expect((await status(h)).refused).toBeNull();
    expect((await backup(h)).removed).toBe(2);
    expect(folders(path)).toEqual([]);
  });
});

describe('deletions', () => {
  it('BAK-6.4, BAK-6.5: each drive loses the purged videos and nothing else, also when all were purged', async () => {
    const { h, path, ids } = await backedUp();
    const second = drive(h, 'Second');
    await choose(h, second);
    await backup(h);
    addStranger(path);
    const purge = (id: string) => {
      h.ctx.services.trash.trashVideo(id, 'deleted');
      h.ctx.services.trash.emptyNow();
    };
    purge(ids[0]!);
    expect((await backup(h)).removed).toBe(1);
    expect(folders(second)).toEqual([ids[1]]);
    purge(ids[1]!); // the library is empty now
    expect((await h.api<VideoPage>('GET', '/api/videos')).total).toBe(0);
    expect((await status(h)).refused).toBeNull();
    expect((await backup(h)).removed).toBe(1);
    expect(folders(second)).toEqual([]);
    // The first drive learns of both now; a folder this library never deleted stays.
    await choose(h, path);
    expect((await backup(h)).removed).toBe(2);
    expect(folders(path)).toEqual(['zzzzzzzzzzzz']);
  });
});

describe('after a restore', () => {
  it.each(['database', 'sidecars'])(
    'BAK-4.7: the restored library has its own ID and takes the backup over; the old Mac is then refused (%s)',
    async (method) => {
      const { h: oldMac, path, ids } = await backedUp();
      if (method === 'sidecars') writeFileSync(join(root(path), 'library.sqlite'), 'damaged');
      const n = await harness();
      expect((await restore(n, root(path))).method).toBe(method);
      expect(libraryId(n)).not.toBe(libraryId(oldMac));
      expect((await status(oldMac)).refused).toBeNull(); // until the new Mac backs up
      expect((await choose(n, path)).refused).toBeNull();
      expect((await backup(n)).removed).toBe(0);
      expect(manifest(path).libraryId).toBe(libraryId(n));
      expect(folders(path)).toEqual([...ids].sort());
      const before = contents(path);
      makeVideo(oldMac, 'Added on the old Mac');
      expect((await status(oldMac)).refused?.reason).toBe('other-library');
      await refused(oldMac);
      expect(contents(path)).toEqual(before);
    },
  );

  it('BAK-4.7: a restored library cannot take a backup it does not come from, even with the same videos', async () => {
    const { h, path } = await backedUp();
    const second = drive(h, 'Second');
    cpSync(root(path), root(second), { recursive: true });
    const first = await harness();
    await restore(first, path);
    await choose(first, path);
    await backup(first); // the first drive is this library's now
    const trial = await harness();
    await restore(trial, second);
    expect((await choose(trial, path)).refused?.reason).toBe('other-library');
    expect((await choose(trial, second)).refused).toBeNull();
  });

  it('BAK-4.8: the restored settings do not choose a drive; one chosen before restoring stays chosen', async () => {
    const { h, path } = await backedUp();
    const n = await harness();
    await restore(n, path);
    expect((await status(n)).backupPath).toBeNull();
    const before = contents(path);
    expect(await n.ctx.services.backup.tick()).toBe(false);
    expect(contents(path)).toEqual(before);

    const renamed = drive(h, 'Renamed drive');
    cpSync(root(path), root(renamed), { recursive: true });
    const m = await harness();
    await choose(m, renamed);
    expect(await m.ctx.services.backup.tick()).toBe(false); // refused while empty
    await restore(m, renamed);
    expect((await status(m)).backupPath).toBe(renamed);
    expect(await m.ctx.services.backup.tick()).toBe(true); // backups go on there by themselves
    expect(manifest(renamed).libraryId).toBe(libraryId(m));
  });

  it('BAK-4.9: a backup without a library ID restores, and one with it keeps format version 1', async () => {
    const { path } = await backedUp();
    expect(manifest(path)).toMatchObject({ format: 'dance-library/backup', formatVersion: 1 });
    expect(manifest(path).libraryId).toBeTruthy();
    editManifest(path, (m) => delete m.libraryId);
    const db = new DatabaseSync(join(root(path), 'library.sqlite'));
    db.exec("DELETE FROM settings WHERE key LIKE 'library.%'"); // as 1.2.1 wrote it
    db.close();
    const n = await harness();
    expect(await restore(n, path)).toEqual({ count: 2, method: 'database' });
    expect((await choose(n, path)).refused).toBeNull();
    expect((await backup(n)).removed).toBe(0);
    expect(manifest(path).libraryId).toBe(libraryId(n));
  });

  it('BAK-4.10: a folder the backed-up library did not know is restored only from the video.json files', async () => {
    const { h, path } = await backedUp();
    const id = 'zzzzzzzzzzzz';
    const folder = join(root(path), 'videos', id);
    mkdirSync(folder);
    const other = await harness();
    const theirs = makeVideo(other, 'Of another library');
    other.ctx.services.sidecars.write(theirs);
    const sidecar = readFileSync(other.ctx.paths.sidecar(theirs), 'utf8');
    writeFileSync(join(folder, 'video.json'), sidecar.replaceAll(theirs, id));

    const n = await harness();
    expect(await restore(n, path)).toEqual({ count: 2, method: 'database' });
    expect(existsSync(n.ctx.paths.videoDir(id))).toBe(false);
    expect(existsSync(folder)).toBe(true);

    const copy = drive(h, 'Copy');
    cpSync(root(path), root(copy), { recursive: true });
    rmSync(join(root(copy), 'library.sqlite'));
    const m = await harness();
    expect(await restore(m, copy)).toEqual({ count: 3, method: 'sidecars' });
    expect(m.ctx.services.videos.require(id).title).toBe('Of another library');
  });

  it('BAK-4.5, BAK-4.11: a rebuild from the video.json files that fails leaves the library empty and the backup safe', async () => {
    // With an ID, and made by an earlier version.
    for (const withoutId of [false, true]) {
      const { h, path, ids } = await backedUp();
      if (withoutId) editManifest(path, (m) => delete m.libraryId);
      rmSync(join(root(path), 'library.sqlite'));
      const last = join(root(path), 'videos', [...ids].sort().at(-1)!, 'video.json');
      const good = readFileSync(last, 'utf8');
      writeFileSync(last, good.slice(0, 40)); // cut short, and read after the other video
      const before = contents(path);

      const n = await harness();
      await choose(n, path);
      await expect(n.ctx.services.backup.restore(path)).rejects.toThrow();
      expect(n.ctx.db.all('SELECT id FROM videos')).toEqual([]);
      expect((await status(n)).refused?.reason).toBe('restore-first');
      expect(await n.ctx.services.backup.tick()).toBe(false);
      await refused(n);
      expect(contents(path)).toEqual(before);

      // Nothing was used up: once the file is good again, the same restore works.
      writeFileSync(last, good);
      expect(await restore(n, path)).toEqual({ count: 2, method: 'sidecars' });
      expect((await status(n)).refused).toBeNull();
      expect(libraryId(n)).not.toBe(libraryId(h));
    }
  });

  it('BAK-4.7, BAK-4.8: a restore that stops half-way does not leave the library with the backup’s ID or drive', async () => {
    const { h, path } = await backedUp();
    const n = await harness();
    n.ctx.services.sidecars.write = () => {
      throw new Error('disk full');
    };
    await expect(n.ctx.services.backup.restore(path)).rejects.toThrow('disk full');
    expect(libraryId(n)).not.toBe(libraryId(h));
    expect((await status(n)).backupPath).toBeNull();
  });
});
