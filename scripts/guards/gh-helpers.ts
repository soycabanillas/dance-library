// GitHub and git readers for the Claude Code hook: whether a PR may be merged (scripts/lib/pr-ready.ts). gh runs
// through scripts/gh.sh, as the account that owns `origin`, within 10 s; the git history (what changed since the
// bug review) is read from the clone in the same folder within 12 s in all. Both stay well inside the hook's 30 s
// (.claude/settings.json), so a slow answer is a refusal by the hook, never Claude Code's own fallback.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import {
  lookupReadiness,
  type BaseRef,
  type GhRunner,
  type History,
  type Readiness,
} from '../lib/pr-ready.ts';

const GH_SH = join(import.meta.dirname, '..', 'gh.sh');

/** Runs `sh scripts/gh.sh <args>` in `dir`; throws on failure or timeout. */
export function ghRunner(dir: string): GhRunner {
  return (args, timeoutMs) =>
    execFileSync('sh', [GH_SH, ...args], {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: timeoutMs,
      killSignal: 'SIGTERM',
      maxBuffer: 1 << 26,
    });
}

const lines = (text: string) => text.split('\n').filter((l) => l.trim() !== '');

/** git used up its time budget: the answer is "not ready", with this as the reason. */
export class GitBudgetError extends Error {}
const short = (sha: string) => sha.slice(0, 7);

/**
 * The branch's own changes, from the clone at `dir` (see History in scripts/lib/pr-ready.ts). All git calls share
 * one budget, counted from the first; past it, the answer is an error, so the merge is refused.
 */
export function gitHistory(dir: string, budgetMs = 12_000, now = Date.now): History {
  let deadline: number | null = null;
  const overBudget = () =>
    new GitBudgetError(
      `git took longer than ${budgetMs >= 1000 ? `${Math.round(budgetMs / 1000)} s` : `${budgetMs} ms`}`,
    );
  const git = (args: string[]): string => {
    deadline ??= now() + budgetMs;
    const left = deadline - now();
    if (left <= 0) throw overBudget();
    try {
      // core.quotePath=off: names with accents come back as written, not as "gu\303\255a.md".
      return execFileSync('git', ['-c', 'core.quotePath=off', ...args], {
        cwd: dir,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: left,
        maxBuffer: 1 << 26,
      }).trim();
    } catch (e) {
      const err = e as { code?: string; signal?: string | null };
      if (err.code === 'ETIMEDOUT' || err.signal === 'SIGTERM') throw overBudget();
      throw e;
    }
  };
  /** True or false for git's exit 0 or 1; anything else (a missing commit, a timeout) throws. */
  const yes = (args: string[]): boolean => {
    try {
      git(args);
      return true;
    } catch (e) {
      if ((e as { status?: number | null }).status === 1) return false;
      throw e;
    }
  };
  const exists = (ref: string) => yes(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  const names = (from: string, to: string) =>
    lines(git(['diff', '--name-only', '--no-renames', from, to]));
  /** Where reviewed work lives: the PR's base (its tip, or the remote branch) and main, those in this clone. */
  const trustedRefs = (base: BaseRef) =>
    [...new Set([base.oid, `origin/${base.name}`, 'origin/main'])].filter(exists);

  /** The tree git makes by itself when merging `p1` and `p2` (with conflict markers if they conflict). */
  const autoMerge = (p1: string, p2: string): string => {
    try {
      return lines(git(['merge-tree', '--write-tree', p1, p2]))[0]!;
    } catch (e) {
      const err = e as { status?: number | null; stdout?: unknown };
      const tree = typeof err.stdout === 'string' ? lines(err.stdout)[0] : undefined;
      if (err.status === 1 && tree && /^[0-9a-f]{40,64}$/.test(tree)) return tree;
      throw e;
    }
  };

  /** A merge's own changes: none for a clean merge of reviewed work, its conflict fixes, or all it brings in. */
  const mergeChanges = (merge: string, trusted: string[]): string[] => {
    const [p1, p2, ...more] = git(['rev-list', '--parents', '-n', '1', merge]).split(' ').slice(1);
    if (!p1 || !p2 || more.length > 0) return names(p1 ?? `${merge}^`, merge);
    const reviewed = trusted.some((ref) => yes(['merge-base', '--is-ancestor', p2, ref]));
    return reviewed ? names(autoMerge(p1, p2), merge) : names(p1, merge);
  };

  const changedSince = (from: string, to: string, base: BaseRef): string[] => {
    let inHistory: boolean;
    try {
      inHistory = yes(['merge-base', '--is-ancestor', from, to]);
    } catch (e) {
      if (e instanceof GitBudgetError) throw e;
      throw new Error(`${short(from)} or ${short(to)} isn't in this clone (git fetch)`, {
        cause: e,
      });
    }
    if (!inHistory) throw new Error(`${short(from)} isn't in the history of ${short(to)}`);
    const files = new Set(
      lines(
        git([
          'log',
          '--first-parent',
          '--no-merges',
          '--no-renames',
          '--name-only',
          '--format=',
          `${from}..${to}`,
        ]),
      ),
    );
    const merges = lines(git(['rev-list', '--first-parent', '--merges', `${from}..${to}`]));
    if (merges.length > 0) {
      const trusted = trustedRefs(base);
      for (const m of merges) for (const f of mergeChanges(m, trusted)) files.add(f);
    }
    return [...files];
  };

  return {
    changedSince,
    changedOnBranch(to, base) {
      const ref = [base.oid, `origin/${base.name}`].find(exists);
      if (!ref) throw new Error(`the base ${base.name} isn't in this clone (git fetch)`);
      return changedSince(git(['merge-base', ref, to]), to, base);
    },
  };
}

/** Never throws: GitHub or git not answering in time means "not ready" (the merge is refused). */
export function prReady(dir: string, selector: string | null, timeoutMs = 10_000): Readiness {
  return lookupReadiness(ghRunner(dir), selector, timeoutMs, gitHistory(dir));
}
