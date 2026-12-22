// `npm run test:e2e [-- <playwright options>]`: builds the client and runs the browser tests (playwright.config.ts).
// Their servers use fixed ports, so runs of parallel sessions take turns with one lock shared by every worktree
// (scripts/lib/browser-lock.ts, docs/testing.md › Browser test runs take turns).
import { spawnSync } from 'node:child_process';
import { Abandoned, startersGone, waitForLock } from './lib/browser-lock.ts';
import { git, ROOT } from './lib/ops.ts';

const shared = git('rev-parse', '--path-format=absolute', '--git-common-dir');
if (!shared) throw new Error(`${ROOT} is not in a git repository: no place for the shared lock.`);

const release = await waitForLock(
  shared,
  {
    branch: git('branch', '--show-current') || 'no branch',
    folder: ROOT,
    pid: process.pid,
    since: new Date().toISOString(),
  },
  { say: (line) => console.log(line), gone: startersGone(process.env.DL_STARTED_BY) },
).catch((e: unknown) => {
  if (!(e instanceof Abandoned)) throw e;
  console.error(e.message);
  process.exit(1);
});
process.on('exit', release);

const build = spawnSync('npx', ['vite', 'build'], { cwd: ROOT, stdio: 'inherit' });
if (build.status !== 0) process.exit(build.status ?? 1);

// Playwright runs in this process, not in a child: the lock then lasts exactly as long as the run, even when only
// one of the two would have been killed.
process.argv.splice(2, 0, 'test');
await import(import.meta.resolve('@playwright/test/cli'));
