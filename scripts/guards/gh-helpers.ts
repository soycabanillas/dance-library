// GitHub reader for the Claude Code hook: whether a PR may be merged (scripts/lib/pr-ready.ts). gh runs through
// scripts/gh.sh, as the account that owns `origin`, with its own 10 s limit, well inside the hook's 30 s. The git
// history (what changed since the bug review) is read from the clone in the same folder.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import {
  lookupReadiness,
  type ChangedFiles,
  type GhRunner,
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

/** The files the branch's own commits changed in `from..to`, read from the clone at `dir` (see ChangedFiles). */
export function gitChangedFiles(dir: string, timeoutMs = 5_000): ChangedFiles {
  const git = (args: string[]) =>
    execFileSync('git', args, {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: timeoutMs,
    });
  return (from, to) => {
    try {
      git(['merge-base', '--is-ancestor', from, to]);
    } catch (e) {
      throw new Error(
        (e as { status?: number }).status === 1
          ? `${from.slice(0, 7)} isn't in the history of ${to.slice(0, 7)}`
          : `${from.slice(0, 7)} or ${to.slice(0, 7)} isn't in this clone (git fetch)`,
        { cause: e },
      );
    }
    return git([
      'log',
      '--first-parent',
      '--no-merges',
      '--name-only',
      '--format=',
      `${from}..${to}`,
    ])
      .split('\n')
      .filter((l) => l.trim() !== '');
  };
}

/** Never throws: GitHub not answering in time means "not ready" (the merge is refused). */
export function prReady(dir: string, selector: string | null, timeoutMs = 10_000): Readiness {
  return lookupReadiness(ghRunner(dir), selector, timeoutMs, gitChangedFiles(dir));
}
