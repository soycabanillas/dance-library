// GitHub reader for the Claude Code hook: whether a PR may be merged (scripts/lib/pr-ready.ts). gh runs through
// scripts/gh.sh, as the account that owns `origin`, with its own 10 s limit, well inside the hook's 30 s.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { lookupReadiness, type GhRunner, type Readiness } from '../lib/pr-ready.ts';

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

/** Never throws: GitHub not answering in time means "not ready" (the merge is refused). */
export function prReady(dir: string, selector: string | null, timeoutMs = 10_000): Readiness {
  return lookupReadiness(ghRunner(dir), selector, timeoutMs);
}
