// Whose backup it is (BAK-6.4 to BAK-6.10) and what a restored library takes over (BAK-4.5 to BAK-4.9).
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { BACKUP_DIR_NAME } from '../../src/server/domain/backup.ts';
import type { BackupStatus, RestoreResult, VideoPage } from '../../src/shared/types.ts';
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
  h.api<RestoreResult>('POST', '/api/backup/restore', { from });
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

  it('BAK-6.6, BAK-6.12: a first backup writes the ID first, so one cut short goes on, also of a restored library', async () => {
    const { path } = await backedUp();
    const n = await harness();
    await restore(n, path);
    const blank = drive(n, 'Blank');
    await choose(n, blank);
    const snapshot = n.ctx.db.snapshotTo.bind(n.ctx.db);
    n.ctx.db.snapshotTo = () => {
      throw new Error('unplugged');
    };
    await n.api('POST', '/api/backup/run', undefined, 500);
    n.ctx.db.snapshotTo = snapshot;
    expect(folders(blank)).toHaveLength(2);
    expect(manifest(blank).libraryId).toBe(libraryId(n));
    // It isn't a backup yet: an empty library can't restore it (BAK-4.6).
    const empty = await harness();
    expect((await choose(empty, blank)).refused).toEqual({
      reason: 'cannot-restore',
      videoCount: 2,
      createdAt: null,
    });
    expect((await status(n)).refused).toBeNull();
    await backup(n);
    expect((await choose(empty, blank)).refused?.reason).toBe('restore-first');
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

  it('BAK-6.8: a library restored from a backup made before 1.3.0 can use its other drives', async () => {
    const { h, path } = await backedUp();
    editManifest(path, (m) => delete m.libraryId); // made by 1.2.1
    const db = new DatabaseSync(join(root(path), 'library.sqlite'));
    db.exec("DELETE FROM settings WHERE key LIKE 'library.%'");
    db.close();
    const second = drive(h, 'Second'); // its last backup there was made by 1.3.0, with an ID
    await choose(h, second);
    await backup(h);
    editManifest(second, (m) => (m.createdAt = '2026-01-01T09:00:00.000Z'));
    const n = await harness();
    await restore(n, path);
    expect((await choose(n, second)).refused).toBeNull();
    await backup(n);
    expect(manifest(second).libraryId).toBe(libraryId(n));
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

  it('BAK-4.5, BAK-4.11: a restore that fails leaves the library empty and the backup safe, and can be tried again', async () => {
    const damaged = (path: string, ids: string[]) =>
      ids.map((id) => {
        const file = join(root(path), 'videos', id, 'video.json');
        const good = readFileSync(file, 'utf8');
        writeFileSync(file, good.slice(0, 40)); // cut short
        return () => writeFileSync(file, good);
      });
    const diskFull = (n: Harness) => {
      const { sidecars } = n.ctx.services;
      const write = sidecars.write.bind(sidecars);
      let calls = 0;
      sidecars.write = (id) => {
        if (++calls === 2) throw new Error('disk full'); // half-way
        write(id);
      };
      return () => (sidecars.write = write);
    };
    // Each backup, with an ID and made by an earlier version.
    for (const withoutId of [false, true]) {
      for (const failure of ['no readable video', 'files, disk full', 'database, disk full']) {
        const { h, path, ids } = await backedUp();
        for (const id of ids) writeFileSync(join(root(path), 'videos', id, 'video.mp4'), 'video');
        if (withoutId) editManifest(path, (m) => delete m.libraryId);
        const method = failure.startsWith('database') ? 'database' : 'sidecars';
        if (method === 'sidecars') rmSync(join(root(path), 'library.sqlite'));
        const n = await harness();
        const repair = failure === 'no readable video' ? damaged(path, ids) : [diskFull(n)];
        const before = contents(path);
        const id = libraryId(n);
        // A file that was already in the library's folder isn't the restore's to remove.
        const mine = join(n.ctx.paths.videoDir(ids[0]!), 'mine.txt');
        mkdirSync(n.ctx.paths.videoDir(ids[0]!), { recursive: true });
        writeFileSync(mine, 'mine');
        const files = readdirSync(n.ctx.paths.root, { recursive: true }).sort();

        await choose(n, path);
        await expect(n.ctx.services.backup.restore(path), failure).rejects.toThrow(
          failure === 'no readable video' ? 'can be read' : 'disk full',
        );
        expect(n.ctx.db.all('SELECT id FROM videos'), failure).toEqual([]);
        expect(readdirSync(n.ctx.paths.root, { recursive: true }).sort(), failure).toEqual(files);
        expect(libraryId(n)).toBe(id);
        expect(await status(n)).toMatchObject({
          backupPath: path,
          refused: { reason: 'restore-first' },
        });
        expect(await n.ctx.services.backup.tick()).toBe(false);
        await refused(n);
        expect(contents(path)).toEqual(before);

        // Nothing was used up: once the cause is gone, the same restore works.
        for (const fix of repair) fix();
        expect(await restore(n, path)).toEqual({ count: 2, method });
        expect((await status(n)).refused).toBeNull();
        expect(libraryId(n)).not.toBe(libraryId(h));
        expect(readFileSync(mine, 'utf8')).toBe('mine');
      }
    }
  });

  it('BAK-4.12, BAK-6.4: a rebuild leaves out the videos whose video.json cannot be read, and restores the rest', async () => {
    const { h, path, ids } = await backedUp(['A', 'B', 'C', 'D', 'E', 'F', 'G']);
    const clip = makeVideo(h, 'Clip of A', { parent_id: ids[0]! });
    await backup(h);
    rmSync(join(root(path), 'library.sqlite'));
    const file = (id: string) => join(root(path), 'videos', id, 'video.json');
    const change = (id: string, edit: (sc: Record<string, unknown>) => void) => {
      const sc = JSON.parse(readFileSync(file(id), 'utf8')) as Record<string, unknown>;
      edit(sc);
      writeFileSync(file(id), JSON.stringify(sc));
    };
    const left = ids.slice(0, 6);
    writeFileSync(file(ids[0]!), readFileSync(file(ids[0]!), 'utf8').slice(0, 40)); // cut short
    rmSync(file(ids[1]!)); // missing
    change(ids[2]!, (sc) => (sc.formatVersion = 2)); // of a newer version
    change(ids[3]!, (sc) => delete sc.song); // damaged, but still JSON
    change(ids[4]!, (sc) => (sc.id = ids[6]!)); // of another video
    writeFileSync(file(ids[5]!), 'null');
    for (const id of ids) writeFileSync(join(root(path), 'videos', id, 'video.mp4'), 'video');
    const before = contents(path);

    const n = await harness();
    const warned: unknown[] = [];
    n.ctx.log.warn = (data: unknown) => warned.push(data);
    const r = await restore(n, path);
    expect(r).toEqual({ count: 2, method: 'sidecars', leftOut: [...left].sort() });
    expect(warned).toEqual([{ folders: [...left].sort().map((id) => `videos/${id}`) }]);
    expect(n.ctx.services.videos.require(ids[6]!).title).toBe('G');
    expect(n.ctx.services.videos.require(clip).title).toBe('Clip of A');
    // Their files aren't left behind in the library, where nothing would show them.
    for (const id of left) expect(existsSync(n.ctx.paths.videoDir(id))).toBe(false);
    expect(contents(path)).toEqual(before);
    // The next backups leave them where they are.
    await choose(n, path);
    expect((await backup(n)).removed).toBe(0);
    for (const id of left)
      expect(readFileSync(join(root(path), 'videos', id, 'video.mp4'), 'utf8')).toBe('video');
  });

  it('BAK-4.12, BAK-6.4: the videos a rebuild leaves out stay in the backups, also when this library had deleted them for good', async () => {
    const { h, path, ids } = await backedUp(['A', 'B', 'C']);
    const [a, b, c] = ids as [string, string, string];
    const deleteForGood = (...gone: string[]) => {
      for (const id of gone) h.ctx.services.trash.trashVideo(id, 'deleted');
      h.ctx.services.trash.emptyNow();
    };
    const second = drive(h, 'Second');
    cpSync(root(path), root(second), { recursive: true });
    deleteForGood(c);
    await backup(h);
    for (const p of [path, second])
      writeFileSync(join(root(p), 'videos', a, 'video.mp4'), 'the only copy');
    rmSync(join(root(path), 'library.sqlite'));
    writeFileSync(join(root(path), 'videos', a, 'video.json'), '{');

    deleteForGood(a, b);
    expect((await restore(h, path)).leftOut).toEqual([a]);
    expect((await backup(h)).removed).toBe(0);
    expect(folders(path)).toEqual([a, b].sort());
    // On another drive too, which still loses the one deleted for good before.
    await choose(h, second);
    expect((await backup(h)).removed).toBe(1);
    expect(folders(second)).toEqual([a, b].sort());
    for (const p of [path, second])
      expect(readFileSync(join(root(p), 'videos', a, 'video.mp4'), 'utf8')).toBe('the only copy');
    // What it deletes from now on leaves the backup as always.
    deleteForGood(b);
    expect((await backup(h)).removed).toBe(1);
    expect(folders(second)).toEqual([a]);
  });

  it('BAK-4.11, BAK-4.12: a video.json that the drive fails to read is not taken for a damaged one: the restore fails and can be tried again', async () => {
    const { path, ids } = await backedUp();
    rmSync(join(root(path), 'library.sqlite'));
    const file = join(root(path), 'videos', ids[0]!, 'video.json');
    const good = readFileSync(file, 'utf8');
    rmSync(file);
    symlinkSync('video.json', file); // points to itself: reading it is an error of the disk, not of its content
    const n = await harness();
    await expect(n.ctx.services.backup.restore(path)).rejects.toThrow('ELOOP');
    expect(n.ctx.db.all('SELECT id FROM videos')).toEqual([]);
    expect(readdirSync(n.ctx.paths.videos)).toEqual([]);
    rmSync(file);
    writeFileSync(file, good);
    expect(await restore(n, path)).toEqual({ count: 2, method: 'sidecars' });
  });

  it('BAK-4.11: a restore that worked is not undone because the old database cannot be deleted', async () => {
    const { path, ids } = await backedUp();
    const n = await harness();
    const { sidecars } = n.ctx.services;
    const write = sidecars.write.bind(sidecars);
    sidecars.write = (id) => {
      // A folder with the name of one of its files: deleting that file is an error.
      mkdirSync(join(n.ctx.paths.work, 'before-restore.sqlite-shm'), { recursive: true });
      write(id);
    };
    expect(await restore(n, path)).toEqual({ count: 2, method: 'database' });
    for (const id of ids) expect(existsSync(n.ctx.paths.sidecar(id))).toBe(true);
  });

  it('BAK-4.11: two restores at once, or a backup during one, do not get in each other’s way', async () => {
    const { path } = await backedUp();
    const n = await harness();
    await choose(n, drive(n, 'Own'));
    const restoring = [
      n.ctx.services.backup.restore(path),
      n.ctx.services.backup.restore(path),
      n.ctx.services.backup.run(),
    ];
    expect(await Promise.allSettled(restoring)).toMatchObject([
      { status: 'fulfilled', value: { count: 2 } },
      { status: 'rejected', reason: { status: 409 } },
      { status: 'rejected', reason: { status: 409 } },
    ]);
    const m = await harness();
    await choose(m, drive(m, 'Own 2'));
    const running = m.ctx.services.backup.run();
    await expect(m.ctx.services.backup.restore(path)).rejects.toMatchObject({ status: 409 });
    await running;
    expect((await restore(m, path)).count).toBe(2);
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

  /** An old backup, a newer one of the same library on another drive, and a library restored from the old one. */
  async function restoredFromOld(change: (path: string) => void = () => {}) {
    const { h, path: old, ids } = await backedUp();
    const newer = drive(h, 'Newer');
    makeVideo(h, 'Added later');
    await choose(h, newer);
    await backup(h);
    editManifest(old, (m) => (m.createdAt = '2026-01-03T09:00:00.000Z'));
    editManifest(newer, (m) => (m.createdAt = '2026-01-20T18:30:00.000Z'));
    change(old);
    change(newer);
    const n = await harness();
    await restore(n, old);
    return { h, old, newer, ids, n };
  }

  it('BAK-6.12, BAK-6.13, BAK-6.10: a library restored from an old backup never writes over a newer one', async () => {
    // The backup's ID is known, or only its videos say whose it is.
    for (const change of [undefined, (p: string) => editManifest(p, (m) => delete m.libraryId)]) {
      const { old, newer, n } = await restoredFromOld(change);
      const before = contents(newer);
      const { lastRun, lastSuccessAt } = await status(n);
      expect((await choose(n, newer)).refused).toEqual({
        reason: 'newer-backup',
        videoCount: 3,
        createdAt: '2026-01-20T18:30:00.000Z',
        restoredFrom: '2026-01-03T09:00:00.000Z',
      });
      expect(await n.ctx.services.backup.tick()).toBe(false);
      await refused(n);
      expect(await status(n)).toMatchObject({ lastRun, lastSuccessAt }); // not a failed run
      expect(contents(newer)).toEqual(before);
      // Another folder of that drive is fine, and so is the backup it came from.
      const folder = join(newer, 'Mine');
      mkdirSync(folder);
      expect((await choose(n, folder)).refused).toBeNull();
      await backup(n);
      expect((await choose(n, old)).refused).toBeNull();
      await backup(n);
      expect((await status(n)).refused).toBeNull(); // its own backup now, with today's date
      for (const [f, was] of Object.entries(before)) expect(contents(newer)[f]).toBe(was);
    }
  });

  it('BAK-6.12: also when the old Mac backed up again after the restore, to the drive chosen before it', async () => {
    const { h, path } = await backedUp();
    const n = await harness();
    await choose(n, path);
    await restore(n, path);
    expect((await status(n)).refused).toBeNull();
    makeVideo(h, 'Added later');
    await backup(h);
    const before = contents(path);
    expect((await status(n)).refused).toMatchObject({ reason: 'newer-backup', videoCount: 3 });
    expect(await n.ctx.services.backup.tick()).toBe(false);
    await refused(n);
    expect(contents(path)).toEqual(before);
  });

  it('BAK-6.12: a library restored from the restored one still knows the first backup’s date', async () => {
    const { h, newer, n } = await restoredFromOld();
    const own = drive(h, 'Own');
    await choose(n, own);
    await backup(n); // today, so later than the newer backup of the first library
    const again = await harness();
    await restore(again, own);
    expect((await choose(again, newer)).refused).toMatchObject({
      reason: 'newer-backup',
      restoredFrom: '2026-01-03T09:00:00.000Z',
    });
    expect((await choose(again, own)).refused).toBeNull();
  });

  it('BAK-6.12: the ID in the restored database, and the earlier ones it knows, get a date when the manifest names another library', async () => {
    // A library that took a backup over, unplugged between its database and its manifest.
    const { h, path } = await backedUp();
    const taker = await harness();
    await restore(taker, path);
    const own = drive(h, 'Own');
    await choose(taker, own);
    await backup(taker);
    cpSync(join(root(own), 'library.sqlite'), join(root(path), 'library.sqlite'));
    makeVideo(taker, 'Added later');
    await backup(taker);
    // An earlier ID, kept without a date as 1.3.1 did, with a backup of its own on another drive.
    const earlier = drive(h, 'Earlier');
    cpSync(root(own), root(earlier), { recursive: true });
    editManifest(earlier, (m) => (m.libraryId = 'earlier-id'));
    const db = new DatabaseSync(join(root(path), 'library.sqlite'));
    const ids = JSON.stringify([libraryId(h), 'earlier-id']);
    db.prepare("UPDATE settings SET value = ? WHERE key = 'library.formerIds'").run(ids);
    db.close();
    const n = await harness();
    await restore(n, path);
    expect((await choose(n, earlier)).refused?.reason).toBe('newer-backup');
    expect((await choose(n, own)).refused).toMatchObject({
      reason: 'newer-backup',
      restoredFrom: manifest(path).createdAt,
    });
    expect((await choose(n, path)).refused).toBeNull();
  });

  it('BAK-6.12, BAK-4.7: a library that is emptied and restored from an older backup leaves its own newer one alone', async () => {
    // Restored from a backup of its own, or from one made before 1.3.0; and by a library restored once already.
    for (const withoutId of [false, true]) {
      for (const again of [false, true]) {
        const first = await backedUp();
        const h = again ? await harness() : first.h;
        if (again) await restore(h, first.path);
        const [old, newer] = [drive(h, 'Old'), drive(h, 'Newer')];
        await choose(h, old);
        await backup(h);
        editManifest(old, (m) => {
          m.createdAt = '2026-01-03T09:00:00.000Z';
          if (withoutId) delete m.libraryId;
        });
        if (withoutId) {
          const db = new DatabaseSync(join(root(old), 'library.sqlite'));
          db.exec("DELETE FROM settings WHERE key LIKE 'library.%'");
          db.close();
        }
        makeVideo(h, 'Added later');
        await choose(h, newer);
        await backup(h);
        const before = contents(newer);

        for (const { id } of h.ctx.db.all<{ id: string }>('SELECT id FROM videos'))
          h.ctx.services.trash.trashVideo(id, 'deleted');
        h.ctx.services.trash.emptyNow();
        await restore(h, old);
        // The first backup of all is newer than the old one too.
        for (const p of again ? [newer, first.path] : [newer]) {
          expect((await choose(h, p)).refused).toMatchObject({
            reason: 'newer-backup',
            restoredFrom: '2026-01-03T09:00:00.000Z',
          });
          await refused(h);
        }
        expect(contents(newer)).toEqual(before);
        expect((await choose(h, old)).refused).toBeNull();
        await backup(h);
      }
    }
  });

  it('BAK-6.12: an old database without an ID next to a newer manifest sets no date for the backups without an ID', async () => {
    const { h, path } = await backedUp();
    const second = drive(h, 'Second');
    cpSync(root(path), root(second), { recursive: true });
    const db = new DatabaseSync(join(root(path), 'library.sqlite'));
    db.exec("DELETE FROM settings WHERE key LIKE 'library.%'");
    db.close();
    const n = await harness();
    await restore(n, path);
    expect(Object.keys(n.ctx.services.settings.get('library.restoredFrom'))).not.toContain('');
    expect((await choose(n, second)).refused).toBeNull();
  });

  it('BAK-6.8, BAK-6.12: an ID learned from an older drive does not open a newer one', async () => {
    const { h, path } = await backedUp();
    const [older, newer] = [drive(h, 'Older'), drive(h, 'Newer')];
    for (const p of [older, newer]) cpSync(root(path), root(p), { recursive: true });
    editManifest(path, (m) => delete m.libraryId);
    const db = new DatabaseSync(join(root(path), 'library.sqlite'));
    db.exec("DELETE FROM settings WHERE key LIKE 'library.%'");
    db.close();
    editManifest(older, (m) => (m.createdAt = '2026-01-01T09:00:00.000Z'));
    editManifest(newer, (m) => (m.createdAt = '2099-01-01T09:00:00.000Z'));
    const n = await harness();
    await restore(n, path);
    await choose(n, older);
    await backup(n);
    expect((await choose(n, newer)).refused?.reason).toBe('newer-backup');
  });
});
