import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Db } from '../../src/server/db/database.ts';
import {
  loadMigrations,
  migrate,
  MigrationChecksumError,
  MIGRATIONS_DIR,
  MIGRATIONS_LOCK,
  schemaVersion,
} from '../../src/server/db/migrate.ts';

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'dl-mig-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('database migrations', () => {
  it('every migration is locked and no locked migration was edited (append-only)', () => {
    const lock = JSON.parse(readFileSync(MIGRATIONS_LOCK, 'utf8')) as Record<string, string>;
    const migrations = loadMigrations();
    expect(migrations.length).toBeGreaterThan(0);
    for (const m of migrations)
      expect(lock[m.file], `${m.file} not locked: run npm run migrations:lock`).toBe(m.checksum);
    expect(Object.keys(lock).sort()).toEqual(migrations.map((m) => m.file));
    migrations.forEach((m, i) => expect(m.version).toBe(i + 1));
  });

  it('applies all migrations to an empty database, once', () => {
    const db = new Db(join(tmp(), 'a.sqlite'));
    const applied = migrate(db);
    expect(applied.map((m) => m.file)).toEqual(loadMigrations().map((m) => m.file));
    expect(schemaVersion(db)).toBe(applied.length);
    expect(migrate(db)).toEqual([]);
    db.close();
  });

  it('upgrades a database created by an older version, keeping its data', () => {
    const db = new Db(join(tmp(), 'b.sqlite'));
    migrate(db, { upTo: 1 });
    expect(schemaVersion(db)).toBe(1);
    db.run(
      "INSERT INTO videos (id, kind, status, title, created_at, updated_at) VALUES ('aaaaaaaaaaaa', 'local', 'ready', 'Old', '2025-01-01', '2025-01-01')",
    );
    migrate(db);
    expect(schemaVersion(db)).toBe(loadMigrations().length);
    expect(db.get<{ title: string }>('SELECT title FROM videos')?.title).toBe('Old');
    db.close();
  });

  it('BAK-6.3, BAK-6.14: files given up before there was a list of them are on it, until the video has a file again', () => {
    const db = new Db(join(tmp(), 'f.sqlite'));
    migrate(db, { upTo: 6 });
    const video = (id: string, kind: string, hasFile: number) =>
      db.run(
        "INSERT INTO videos (id, kind, status, title, has_file, created_at, updated_at) VALUES (?, ?, 'ready', 'V', ?, '2025-01-01', '2025-01-01')",
        id,
        kind,
        hasFile,
      );
    video('aaaaaaaaaaaa', 'linked', 0);
    video('bbbbbbbbbbbb', 'linked', 0);
    video('cccccccccccc', 'local', 1);
    video('dddddddddddd', 'local', 0);
    db.run(
      "INSERT INTO trash_items (kind, video_id, title, reason, trashed_at) VALUES ('file', 'bbbbbbbbbbbb', 'V', 'link-only', '2025-01-01')",
    );
    migrate(db);
    const givenUp = () =>
      db.all<{ video_id: string }>('SELECT video_id FROM purged_files').map((r) => r.video_id);
    expect(givenUp()).toEqual(['aaaaaaaaaaaa']);
    db.run("UPDATE videos SET has_file = 1 WHERE id = 'aaaaaaaaaaaa'");
    expect(givenUp()).toEqual([]);
    db.close();
  });

  it('BAK-4.16: a video is marked as missing its file until it has one', () => {
    const db = new Db(join(tmp(), 'm.sqlite'));
    migrate(db, { upTo: 7 });
    db.run(
      "INSERT INTO videos (id, kind, status, title, created_at, updated_at) VALUES ('aaaaaaaaaaaa', 'local', 'error', 'V', '2025-01-01', '2025-01-01')",
    );
    migrate(db);
    const missing = () => db.get<{ m: number }>('SELECT file_missing AS m FROM videos')?.m;
    expect(missing()).toBe(0);
    db.run('UPDATE videos SET file_missing = 1');
    db.run("UPDATE videos SET title = 'W', has_file = 0");
    expect(missing()).toBe(1);
    db.run('UPDATE videos SET has_file = 1');
    expect(missing()).toBe(0);
    db.close();
  });

  it('BAK-6.4: videos deleted before the list of deletions existed are on it when another table still names them', () => {
    const db = new Db(join(tmp(), 'p.sqlite'));
    migrate(db, { upTo: 5 });
    db.run(
      "INSERT INTO videos (id, kind, status, title, created_at, updated_at) VALUES ('aaaaaaaaaaaa', 'local', 'ready', 'Kept', '2025-01-01', '2025-01-01')",
    );
    for (const id of ['aaaaaaaaaaaa', 'bbbbbbbbbbbb', null])
      db.run(
        "INSERT INTO originals (path, file_name, size, hash, video_id, created_at) VALUES ('p', 'f', 1, 'h', ?, '2025-01-01')",
        id,
      );
    db.run(
      "INSERT INTO uploads (id, file_name, size, quick_hash, status, video_id, created_at, updated_at) VALUES ('u', 'f', 1, 'h', 'imported', 'cccccccccccc', '2025-01-01', '2025-01-01')",
    );
    migrate(db);
    const purged = () =>
      db.all<{ video_id: string }>('SELECT video_id FROM purged_videos').map((r) => r.video_id);
    expect(purged().sort()).toEqual(['bbbbbbbbbbbb', 'cccccccccccc']);
    db.run("DELETE FROM videos WHERE id = 'aaaaaaaaaaaa'");
    expect(purged().sort()).toEqual(['aaaaaaaaaaaa', 'bbbbbbbbbbbb', 'cccccccccccc']);
    db.close();
  });

  it('refuses to run when an applied migration was changed', () => {
    const dir = tmp();
    cpSync(MIGRATIONS_DIR, join(dir, 'migrations'), { recursive: true });
    const db = new Db(join(dir, 'c.sqlite'));
    migrate(db, { dir: join(dir, 'migrations') });
    const first = join(dir, 'migrations', loadMigrations()[0]!.file);
    writeFileSync(first, readFileSync(first, 'utf8') + '\n-- edited\n');
    expect(() => migrate(db, { dir: join(dir, 'migrations') })).toThrow(MigrationChecksumError);
    db.close();
  });

  // Rollback (docs/process.md § 8) relies on this: the previous release starts on a database that the newer release
  // migrated, because the runner only checks the migrations it knows.
  it('an older release starts on a database that a newer release migrated (rollback)', () => {
    const newer = join(tmp(), 'migrations');
    cpSync(MIGRATIONS_DIR, newer, { recursive: true });
    const next = String(loadMigrations().length + 1).padStart(4, '0');
    writeFileSync(
      join(newer, `${next}_newer_release.sql`),
      'CREATE TABLE newer_release (id INTEGER);\n',
    );
    const db = new Db(join(tmp(), 'e.sqlite'));
    expect(migrate(db, { dir: newer }).at(-1)?.file).toBe(`${next}_newer_release.sql`);
    expect(migrate(db)).toEqual([]); // the older release: nothing to apply, no error
    expect(schemaVersion(db)).toBe(Number(next));
    db.close();
  });

  it('ORG-1.1: a new library starts with the four groups and their values, in order', () => {
    const db = new Db(join(tmp(), 'd.sqlite'));
    migrate(db);
    const groups = db.all<{ name: string; key: string }>(
      'SELECT name, key FROM category_groups ORDER BY position',
    );
    expect(groups.map((g) => g.key)).toEqual(['solo_couple', 'style', 'video_type', 'teacher']);
    const values = (key: string) =>
      db
        .all<{ name: string; parent: string | null }>(
          `SELECT v.name, p.name AS parent FROM category_values v JOIN category_groups g ON g.id = v.group_id
           LEFT JOIN category_values p ON p.id = v.parent_id WHERE g.key = ? ORDER BY v.position, v.id`,
          key,
        )
        .map((v) => (v.parent ? `${v.parent} › ${v.name}` : v.name));
    expect(values('solo_couple')).toEqual(['Solo', 'Couple']);
    expect(values('style')).toEqual([
      'Swing',
      'Swing › Lindy Hop',
      'Swing › Balboa',
      'Swing › Collegiate Shag',
      'Swing › Jazz Steps',
    ]);
    expect(values('video_type')).toEqual([
      'Class',
      'Social',
      'Performance',
      'Practice',
      'Tutorial',
      'Competition',
    ]);
    expect(values('teacher')).toEqual([]);
    db.close();
  });
});
