// The three places that run the checks stay in step (docs/process.md § 11): the commit hook runs `check:fast`,
// `verify` runs `check:fast` and the slower checks, and CI runs each of them as a step. A new check is added to
// `check:fast` (or `verify`) once, and this test asks for it in CI too. Tooling, so no requirement ID.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const scripts = (
  JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> }
).scripts;
const ci = readFileSync('.github/workflows/ci.yml', 'utf8');

/** The scripts a script runs with `npm run`, in order. */
const runs = (name: string) =>
  [...(scripts[name] ?? '').matchAll(/npm run ([\w:-]+)/g)].map((m) => m[1]);
/** The scripts CI runs as steps (`run: npm run x`, with or without arguments). */
const ciSteps = new Set([...ci.matchAll(/^\s*(?:- )?run: npm run ([\w:-]+)/gm)].map((m) => m[1]));

describe('the checks stay in step', () => {
  it('verify starts with check:fast, so a check added there runs in both', () => {
    expect(runs('verify')[0]).toBe('check:fast');
    expect(runs('check:fast')).toEqual(
      expect.arrayContaining(['typecheck', 'lint', 'format:check', 'test:unit', 'trace']),
    );
  });

  it('CI runs every check that check:fast and verify run', () => {
    const checks = [...runs('check:fast'), ...runs('verify').filter((s) => s !== 'check:fast')];
    expect(checks.filter((s) => !ciSteps.has(s))).toEqual([]);
  });
});
