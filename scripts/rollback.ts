// Goes back to the previous release (docs/process.md § 8). Run it in the main checkout:
//   npm run rollback                      plan only when a migration was added since that release; else rolls back
//   npm run rollback -- --dry-run         says what it would do, changes nothing
//   npm run rollback -- --to v1.0.0       a specific older release instead of the previous one
//   npm run rollback -- --keep-db         keep the current database (when a migration was added)
//   npm run rollback -- --restore-db      put back the copy made before the current release was deployed
// Claude asks you before passing --keep-db or --restore-db. main is never changed: the fix comes as a new release.
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  addedMigrations,
  backupName,
  compareSemver,
  latestBackupFor,
  previousTag,
} from './lib/release.ts';
import {
  assertMainCheckout,
  copyDatabase,
  git,
  healthProblems,
  out,
  packageVersion,
  production,
  run,
  runningVersion,
  sleep,
  step,
  stopService,
  Stop,
} from './lib/ops.ts';

const argv = process.argv.slice(2);
const DRY = argv.includes('--dry-run');
const KEEP = argv.includes('--keep-db');
const RESTORE = argv.includes('--restore-db');
const toArg = argv.includes('--to') ? argv[argv.indexOf('--to') + 1] : undefined;

const migrationsAt = (ref: string) =>
  (git('ls-tree', '--name-only', `${ref}:src/server/db/migrations`) ?? '')
    .split('\n')
    .filter(Boolean);

/** What changed in the library since `sinceIso`, read from the current database (read-only). */
function changesSince(db: string, sinceIso: string): string {
  const q = (sql: string) => out('sqlite3', ['-readonly', db, sql]) ?? '?';
  const iso = sinceIso.replace(/'/g, '');
  return (
    `${q(`SELECT count(*) FROM videos WHERE created_at > '${iso}';`)} video(s) added and ` +
    `${q(`SELECT count(*) FROM videos WHERE updated_at > '${iso}' AND created_at <= '${iso}';`)} changed`
  );
}

async function main(): Promise<void> {
  step('Plan');
  assertMainCheckout();
  if (KEEP && RESTORE) throw new Stop('Choose --keep-db or --restore-db, not both.');
  const dirty = git('status', '--porcelain');
  if (dirty) throw new Stop(`The checkout has uncommitted or untracked files:\n${dirty}`);
  git('fetch', '--quiet', 'origin', '--tags');
  const prod = production();
  const running = await runningVersion(prod.port);
  const current = running?.version ?? packageVersion();
  const tags = (git('tag', '--list', 'v*') ?? '').split('\n').filter(Boolean);
  const target = toArg ?? previousTag(tags, current);
  if (!target || !tags.includes(target))
    throw new Stop(`No release to go back to from ${current}.`);
  if (compareSemver(target, current) >= 0)
    throw new Stop(`${target} is not older than the running ${current}.`);
  const added = addedMigrations(migrationsAt(target), migrationsAt('HEAD'));
  console.log(`  Running: ${current}. Going back to: ${target}.`);

  const backups = join(prod.libraryRoot, '.deploy-backups');
  const names = existsSync(backups) ? readdirSync(backups) : [];
  const predeploy = latestBackupFor(names, current);
  if (added.length) {
    console.log(`  Migrations added since ${target}: ${added.join(', ')}.`);
    if (predeploy) {
      const when = /library_(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})/.exec(predeploy);
      const since = when ? `${when[1]}T${when[2]}:${when[3]}:${when[4]}` : '';
      console.log(`  Copy from before ${current} was deployed: ${predeploy}`);
      if (since)
        console.log(
          `  Since then: ${changesSince(prod.db, since)}. Video files added since stay on disk.`,
        );
    } else console.log(`  There is no copy from before ${current} was deployed.`);
    if (!KEEP && !RESTORE) {
      console.log(
        '\nChoose, then run again with one of:\n' +
          `  --restore-db  put back the copy (recommended: ${target} may misread data that ${current} wrote)\n` +
          '  --keep-db     keep the current database (keeps the changes listed above)',
      );
      process.exitCode = 2;
      return;
    }
    if (RESTORE && !predeploy)
      throw new Stop('There is no pre-deploy copy to restore. Use --keep-db.');
  } else console.log('  No migration was added since then: the database stays as it is.');
  if (DRY) {
    console.log('\nDry run: nothing changed.');
    return;
  }

  step('Database copy');
  mkdirSync(backups, { recursive: true });
  const copy = join(backups, backupName(new Date(), current, target.slice(1)));
  copyDatabase(prod.db, copy);
  console.log(`  ${copy}`);

  if (RESTORE && predeploy) {
    step('Restore the database');
    stopService();
    copyFileSync(join(backups, predeploy), prod.db);
    for (const ext of ['-wal', '-shm']) rmSync(prod.db + ext, { force: true });
    console.log(`  Restored ${predeploy}. The database before this rollback is ${copy}.`);
  }

  step(`Check out ${target}`);
  const lockChanged = git('diff', '--quiet', 'HEAD', target, '--', 'package-lock.json') === null;
  run('git', ['checkout', '--quiet', '--detach', target]);
  if (lockChanged) run('npm', ['ci']);

  step('Install and restart');
  const since = new Date();
  run('sh', ['scripts/launchd/install-login-item.sh']);

  step('Health checks');
  const expect =
    compareSemver(target, '1.1.0') >= 0 ? { version: target.slice(1), commit: null } : undefined;
  let problems: string[] = [];
  for (let i = 0; i < 3; i++) {
    problems = await healthProblems({ port: prod.port, appLog: prod.appLog, since, expect });
    if (!problems.length) break;
    await sleep(3000);
  }
  if (problems.length) {
    for (const p of problems) console.error(`  ✗ ${p}`);
    throw new Stop(
      `${target} is not healthy either. See docs/runbook.md › Troubleshooting. Copy: ${copy}`,
    );
  }
  console.log(
    `\nBack on ${target}. main is unchanged; the fix comes as a new patch release (/dl-fix-bug), and its deploy ` +
      'switches the checkout back to main.',
  );
}

main().catch((e: unknown) => {
  console.error(`\n✗ ${e instanceof Stop ? e.message : String((e as Error).stack ?? e)}`);
  process.exit(1);
});
