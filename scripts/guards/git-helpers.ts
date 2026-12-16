// Small git readers shared by the guard entry points. Each returns null instead of throwing.
import { execFileSync } from 'node:child_process';

export function git(dir: string, args: string[], timeoutMs = 10_000): string | null {
  try {
    return execFileSync('git', ['-C', dir, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: timeoutMs,
      maxBuffer: 1 << 28,
    });
  } catch {
    return null;
  }
}

/** Current branch, or null for a detached HEAD or outside a repository. */
export function branchAt(dir: string): string | null {
  return git(dir, ['symbolic-ref', '--quiet', '--short', 'HEAD'])?.trim() || null;
}

/** The ref that stands for `main` here: the local branch, else `origin/main`, else null. */
function mainRef(dir: string): string | null {
  for (const ref of ['refs/heads/main', 'refs/remotes/origin/main'])
    if (git(dir, ['rev-parse', '--verify', '--quiet', ref]) !== null) return ref;
  return null;
}

/** Whether `path` (relative to the repository root) exists on `main`. With no `main` at all, HEAD stands in. */
export function onMain(dir: string): (path: string) => boolean {
  const ref = mainRef(dir) ?? 'HEAD';
  return (path) => git(dir, ['cat-file', '-e', `${ref}:${path}`]) !== null;
}

/** Whether `origin` has a `main` branch. When GitHub can't be asked, answers yes (the safe answer). */
export function remoteHasMain(dir: string): boolean {
  const out = git(dir, ['ls-remote', '--heads', 'origin', 'refs/heads/main'], 20_000);
  return out === null ? true : out.trim().length > 0;
}
