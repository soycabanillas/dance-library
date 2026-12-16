import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Db } from './database.ts';

export const MIGRATIONS_DIR = join(import.meta.dirname, 'migrations');
export const MIGRATIONS_LOCK = join(import.meta.dirname, 'migrations.lock.json');

export interface Migration {
  version: number;
  name: string;
  file: string;
  sql: string;
  checksum: string;
}

export function checksum(sql: string): string {
  return createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');
}

export function loadMigrations(dir: string = MIGRATIONS_DIR): Migration[] {
  return readdirSync(dir)
    .filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f))
    .sort()
    .map((file) => {
      const sql = readFileSync(join(dir, file), 'utf8');
      return {
        version: Number(file.slice(0, 4)),
        name: file.slice(5, -4),
        file,
        sql,
        checksum: checksum(sql),
      };
    });
}

export class MigrationChecksumError extends Error {}

/**
 * Applies pending migrations in order, each in its own transaction. Refuses to run if a migration that was
 * already applied has changed (migrations are append-only).
 */
export function migrate(db: Db, opts: { dir?: string; upTo?: number } = {}): Migration[] {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    checksum TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`);
  const applied = new Map(
    db
      .all<{ version: number; checksum: string }>('SELECT version, checksum FROM schema_migrations')
      .map((r) => [r.version, r.checksum]),
  );
  const migrations = loadMigrations(opts.dir);
  for (const m of migrations) {
    const prev = applied.get(m.version);
    if (prev !== undefined && prev !== m.checksum) {
      throw new MigrationChecksumError(
        `Migration ${m.file} changed after it was applied. Migrations are append-only: add a new one instead.`,
      );
    }
  }
  const done: Migration[] = [];
  for (const m of migrations) {
    if (applied.has(m.version)) continue;
    if (opts.upTo !== undefined && m.version > opts.upTo) break;
    db.tx(() => {
      db.exec(m.sql);
      db.run(
        'INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)',
        m.version,
        m.name,
        m.checksum,
        new Date().toISOString(),
      );
    });
    done.push(m);
  }
  return done;
}

export function schemaVersion(db: Db): number {
  const r = db.get<{ v: number | null }>('SELECT MAX(version) AS v FROM schema_migrations');
  return r?.v ?? 0;
}
