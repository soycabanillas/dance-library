// Records checksums of NEW migrations in src/server/db/migrations.lock.json.
// Refuses to change the checksum of a migration that is already locked (migrations are append-only).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { loadMigrations, MIGRATIONS_LOCK } from '../src/server/db/migrate.ts';

const lock: Record<string, string> = existsSync(MIGRATIONS_LOCK)
  ? (JSON.parse(readFileSync(MIGRATIONS_LOCK, 'utf8')) as Record<string, string>)
  : {};
let changed = 0;
for (const m of loadMigrations()) {
  const prev = lock[m.file];
  if (prev === undefined) {
    lock[m.file] = m.checksum;
    changed++;
    console.log(`locked ${m.file}`);
  } else if (prev !== m.checksum) {
    console.error(
      `ERROR: ${m.file} was edited after being locked. Revert it and add a new migration.`,
    );
    process.exit(1);
  }
}
writeFileSync(MIGRATIONS_LOCK, JSON.stringify(lock, null, 2) + '\n');
console.log(changed ? `${changed} migration(s) locked.` : 'Nothing new to lock.');
