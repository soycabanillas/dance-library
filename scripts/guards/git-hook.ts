// Git hooks (.githooks/pre-commit and .githooks/pre-push call this). docs/process.md § 11.
//   pre-commit: no commits on main, committed migrations and backup-v1 unchanged, no personal data in the staged
//               lines and in the names of new files, then the fast checks (npm run check:fast).
//   pre-push:   no pushes to main (except its very first push), no rewriting history, no deleting main or tags,
//               no moving tags, no old build-phase branches.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { checkCommit, checkPush, parseNameStatusZ, parsePushUpdates } from '../lib/guards.ts';
import { branchAt, git, onMain } from './git-helpers.ts';

const root = git('.', ['rev-parse', '--show-toplevel'])?.trim() ?? process.cwd();

function fail(title: string, errors: string[]): never {
  console.error(`\n✗ ${title}`);
  for (const e of errors) console.error(`  - ${e}`);
  console.error('');
  process.exit(1);
}

/**
 * Git runs hooks with GIT_DIR, GIT_INDEX_FILE and others pointing at this repository. The tests must not inherit
 * them: a test that runs `git init` or `git config` in a temp folder would change this repository instead (it once
 * set core.bare=true and replaced user.name/email in .git/config). The privacy check keeps them, so that it reads
 * the index this commit uses.
 */
function withoutGitEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
}

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv = process.env): number {
  return spawnSync(cmd, args, { cwd: root, stdio: 'inherit', env }).status ?? 1;
}

const mode = process.argv[2];
if (mode === 'pre-commit') {
  const staged = parseNameStatusZ(
    git(root, ['diff', '--cached', '--name-status', '-z', '-M']) ?? '',
  );
  const errors = checkCommit({ branch: branchAt(root), staged, isOnMain: onMain(root) });
  if (errors.length) fail('Commit refused (docs/process.md):', errors);
  if (run(process.execPath, ['scripts/check-privacy.ts', '--staged']) !== 0)
    fail('Commit refused: personal data in the staged changes.', []);
  console.error('Running the fast checks (npm run check:fast, about 15 s)…');
  if (run('npm', ['run', '--silent', 'check:fast'], withoutGitEnv()) !== 0)
    fail('Commit refused: the fast checks failed. Fix them; never skip the hook.', []);
} else if (mode === 'pre-push') {
  const updates = parsePushUpdates(readFileSync(0, 'utf8'));
  const isAncestor = (older: string, newer: string) =>
    git(root, ['merge-base', '--is-ancestor', older, newer]) !== null;
  const errors = checkPush(updates, isAncestor);
  if (errors.length) fail('Push refused (docs/process.md):', errors);
} else {
  fail(`Unknown hook "${mode}".`, []);
}
