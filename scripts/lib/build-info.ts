// What a build records about itself (MAC-3): used by vite.config.ts to write `dist/client/build-info.json` and to
// compile the same version and commit into the app's code.
import { execFileSync } from 'node:child_process';
import type { VersionInfo } from '../../src/shared/version.ts';

/** The checkout's 7-character commit, or null when git can't tell (no git, not a repository). */
export function gitShortCommit(cwd: string): string | null {
  try {
    const out = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return /^[0-9a-f]{40}$/.test(out) ? out.slice(0, 7) : null;
  } catch {
    return null;
  }
}

export function makeBuildInfo(opts: {
  version: string;
  commit: () => string | null;
  now: () => Date;
}): VersionInfo {
  return { version: opts.version, commit: opts.commit(), builtAt: opts.now().toISOString() };
}
