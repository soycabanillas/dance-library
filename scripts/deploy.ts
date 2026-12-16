// Deploys main to the running app (docs/process.md § 8). Run it in the main checkout, after the merge:
//   npm run deploy               preflight, database copy, install, health checks, tag, close issues
//   npm run deploy -- --dry-run  preflight only: says what it would do and changes nothing
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
  backupName,
  backupsToDelete,
  changesApp,
  changelogSection,
  previousTag,
  releasedIssues,
} from './lib/release.ts';
import {
  assertMainCheckout,
  copyDatabase,
  gh,
  git,
  healthProblems,
  packageVersion,
  production,
  ROOT,
  run,
  runningVersion,
  sleep,
  step,
  Stop,
} from './lib/ops.ts';

const DRY = process.argv.includes('--dry-run');
const CI_WAIT_MINUTES = 30;

interface CiRun {
  status: string;
  conclusion: string;
  workflowName: string;
  url: string;
}

/** Waits for the CI runs of `sha`: 'success', or the reason it isn't. */
async function ciVerdict(sha: string): Promise<string> {
  for (let waited = 0; ; waited += 20) {
    const json = gh(
      'run',
      'list',
      '--commit',
      sha,
      '--json',
      'status,conclusion,workflowName,url',
      '--limit',
      '20',
    );
    if (json === null)
      return 'gh could not list the CI runs (is gh signed in as the owner of origin?)';
    const runs = (JSON.parse(json) as CiRun[]).filter((r) => r.workflowName === 'CI');
    const pending = runs.filter((r) => r.status !== 'completed');
    const failed = runs.filter((r) => r.status === 'completed' && r.conclusion !== 'success');
    if (failed.length) return `CI failed for ${sha.slice(0, 7)}: ${failed[0]!.url}`;
    if (runs.length && !pending.length) return 'success';
    if (waited / 60 >= CI_WAIT_MINUTES)
      return `CI has not finished for ${sha.slice(0, 7)} after ${CI_WAIT_MINUTES} minutes.`;
    console.log(
      runs.length ? '  CI is still running; waiting…' : '  No CI run yet for this commit; waiting…',
    );
    await sleep(20_000);
  }
}

async function main(): Promise<void> {
  step('Preflight');
  assertMainCheckout();
  if (git('symbolic-ref', '--quiet', 'HEAD') === null) {
    // After a rollback the checkout is on a tag; a deploy goes back to main.
    if (git('status', '--porcelain')) throw new Stop('The checkout has uncommitted changes.');
    if (!DRY) run('git', ['checkout', 'main']);
  }
  const branch = git('symbolic-ref', '--quiet', '--short', 'HEAD');
  if (!DRY && branch !== 'main') throw new Stop(`The main checkout is on "${branch}", not main.`);
  const dirty = git('status', '--porcelain');
  if (dirty) throw new Stop(`The checkout has uncommitted or untracked files:\n${dirty}`);
  if (git('fetch', '--quiet', 'origin', '--tags') === null)
    throw new Stop('git fetch origin failed.');
  const behind = Number(git('rev-list', '--count', 'HEAD..origin/main'));
  const ahead = Number(git('rev-list', '--count', 'origin/main..HEAD'));
  if (ahead > 0)
    throw new Stop(
      `Local main has ${ahead} commit(s) GitHub doesn't. main changes only through PRs.`,
    );
  if (behind > 0) {
    console.log(`  main is ${behind} commit(s) behind GitHub: fast-forwarding.`);
    if (!DRY) run('git', ['merge', '--ff-only', '--quiet', 'origin/main']);
  }
  const sha = git('rev-parse', DRY ? 'origin/main' : 'HEAD')!;
  const short = sha.slice(0, 7);
  const version = DRY
    ? (JSON.parse(git('show', 'origin/main:package.json')!) as { version: string }).version
    : packageVersion();
  const tag = `v${version}`;
  const tagged = git('rev-parse', '--verify', '--quiet', `refs/tags/${tag}^{commit}`);
  if (tagged && tagged !== sha) {
    // Same version as a release: fine when only docs, tests or tooling changed (docs/process.md § 2, note 2).
    const changed = (git('diff', '--name-only', tagged, sha) ?? '').split('\n').filter(Boolean);
    const pkgAt = (ref: string) => git('show', `${ref}:package.json`) ?? '{}';
    if (changesApp(changed, pkgAt(tagged), pkgAt(sha)))
      throw new Stop(
        `${tag} already exists on another commit, and this changes the app. Bump the version in a PR.`,
      );
    console.log(
      `  Nothing the app runs changed since ${tag}: ${DRY ? 'pulling is all a deploy would do' : 'the main checkout is up to date'}; no restart, no tag.`,
    );
    return;
  }
  const changelog = DRY
    ? git('show', 'origin/main:CHANGELOG.md')!
    : readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8');
  const notes = changelogSection(changelog, version);
  if (notes === null) throw new Stop(`CHANGELOG.md has no section for ${version}.`);
  const ci = await ciVerdict(sha);
  if (ci !== 'success') throw new Stop(ci);
  console.log(`  CI is green for ${short}.`);

  const prod = production();
  const running = await runningVersion(prod.port);
  const tags = (git('tag', '--list', 'v*') ?? '').split('\n').filter(Boolean);
  const prevTag = previousTag(tags, version);
  const from = running?.version ?? prevTag?.slice(1) ?? 'unknown';
  const fromCommit = running?.commit ?? (prevTag ? git('rev-list', '-n', '1', prevTag) : null);
  const lockChanged =
    fromCommit === null ||
    git('diff', '--quiet', fromCommit, sha, '--', 'package-lock.json') === null;
  console.log(
    `  Running now: ${from}${running?.commit ? ` (${running.commit})` : ''}. Deploying: ${version} (${short}).`,
  );
  console.log(
    `  Library: ${prod.libraryRoot}. Dependencies: ${lockChanged ? 'npm ci' : 'unchanged'}.`,
  );
  if (tagged)
    console.log(`  ${tag} is already tagged on this commit: deploying it again, no new tag.`);
  if (DRY) {
    console.log('\nDry run: nothing changed.');
    return;
  }

  step('Database copy');
  const backups = join(prod.libraryRoot, '.deploy-backups');
  mkdirSync(backups, { recursive: true });
  const copy = join(backups, backupName(new Date(), from, version));
  copyDatabase(prod.db, copy);
  console.log(`  ${copy}`);
  for (const old of backupsToDelete(readdirSync(backups))) rmSync(join(backups, old));

  if (lockChanged) {
    step('Dependencies (npm ci)');
    run('npm', ['ci']);
  }

  step('Install and restart');
  const since = new Date();
  run('sh', ['scripts/launchd/install-login-item.sh']);

  step('Health checks');
  let problems: string[] = [];
  for (let i = 0; i < 3; i++) {
    problems = await healthProblems({
      port: prod.port,
      appLog: prod.appLog,
      since,
      expect: { version, commit: short },
    });
    if (!problems.length) break;
    await sleep(3000);
  }
  if (problems.length) {
    for (const p of problems) console.error(`  ✗ ${p}`);
    throw new Stop(
      `The new release is not healthy, so it was not tagged. Go back with: npm run rollback\n` +
        `The database copy from before this deploy is ${copy}`,
    );
  }
  console.log(
    `  ✓ ${version} (${short}) answers, /sw.js and the manifest load, no errors in the log.`,
  );

  if (!tagged) {
    step(`Tag ${tag}`);
    run('git', ['tag', '-a', tag, '-m', `${tag}\n\n${notes}`]);
    run('git', ['push', 'origin', tag]);
  }

  const issues = releasedIssues(
    git('log', '--format=%B', prevTag ? `${prevTag}..${sha}` : sha) ?? '',
  );
  if (issues.length) {
    step('Close released issues');
    for (const n of issues) {
      const state = gh('issue', 'view', String(n), '--json', 'state', '--jq', '.state');
      if (state === 'OPEN') {
        const closed = gh('issue', 'close', String(n), '--comment', `Released in ${tag}.`);
        console.log(closed === null ? `  ! could not close #${n}` : `  closed #${n}`);
      }
    }
  }
  console.log(`\nDeployed ${tag} (${short}). Phones pick it up the next time they open the app.`);
}

main().catch((e: unknown) => {
  console.error(`\n✗ ${e instanceof Stop ? e.message : String((e as Error).stack ?? e)}`);
  if (!(e instanceof Stop)) console.error('Nothing after the failed step ran.');
  process.exit(1);
});
