// The three places that run the checks stay in step (docs/process.md § 11): the commit hook runs `check:fast`,
// `verify` runs `check:fast` and the slower checks, and CI runs each of them as a step. A new check is added to
// `check:fast` (or `verify`) once, and this test asks for it in CI too. Tooling, so no requirement ID.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '../..');
const scripts = (
  JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
    scripts: Record<string, string>;
  }
).scripts;
const ci = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8');

/** The scripts a script runs with `npm run`, in order. */
const runs = (name: string) =>
  [...(scripts[name] ?? '').matchAll(/npm run ([\w:-]+)/g)].map((m) => m[1] ?? '');

/**
 * The scripts CI runs on every PR and push: steps `run: npm run x` (with or without arguments). A step with an
 * `if:` doesn't count, since it may skip PRs.
 */
function ciSteps(yaml: string): Set<string> {
  const steps = yaml.split(/^ {6}- /m).slice(1);
  return new Set(
    steps
      .filter((step) => !/^\s*if:/m.test(step))
      .flatMap((step) => [...step.matchAll(/^\s*run: npm run ([\w:-]+)/gm)].map((m) => m[1] ?? '')),
  );
}

describe('the checks stay in step', () => {
  it('verify starts with check:fast, so a check added there runs in both', () => {
    expect(runs('verify')[0]).toBe('check:fast');
    expect(runs('check:fast')).toEqual(
      expect.arrayContaining(['typecheck', 'lint', 'format:check', 'test:unit', 'trace']),
    );
  });

  it('CI runs every check that check:fast and verify run, in a step without a condition', () => {
    const checks = [...runs('check:fast'), ...runs('verify').filter((s) => s !== 'check:fast')];
    expect(checks.filter((s) => !ciSteps(ci).has(s))).toEqual([]);
  });

  it('a step behind an if: does not count', () => {
    const yaml = [
      '    steps:',
      '      - run: npm run lint',
      "      - if: github.event_name == 'push'",
      '        run: npm run test:integration',
    ].join('\n');
    expect([...ciSteps(yaml)]).toEqual(['lint']);
  });
});
