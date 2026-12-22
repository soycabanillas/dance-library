// The three places that run the checks stay in step (docs/process.md § 11): the commit hook runs `check:fast`,
// `verify` runs `check:fast` and the slower checks, and CI runs each of them as a step. A new check is added to
// `check:fast` (or `verify`) once, and this test asks for it in CI too. Tooling, so no requirement ID.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ESLint } from 'eslint';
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
 * The scripts CI runs on every PR and push: `npm run x` in a step's `run` (one line, or a `|` or `>` block). A step
 * with an `if:` doesn't count, since it may skip PRs, nor one with `continue-on-error`, whose failure passes.
 */
function ciSteps(yaml: string): Set<string> {
  const lines = yaml.split('\n');
  const found = new Set<string>();
  // A step starts with "- " at the indentation of the first item under a `steps:` key.
  let indent = -1;
  let step: string[] = [];
  const flush = () => {
    const keys = step.map((l) => l.trim().replace(/^- /, ''));
    if (!keys.some((k) => /^if:/.test(k) || /^continue-on-error:\s*true/.test(k))) {
      for (const m of step.join('\n').matchAll(/npm run ([\w:-]+)/g)) found.add(m[1] ?? '');
    }
    step = [];
  };
  for (const line of lines) {
    const dash = /^(\s*)- /.exec(line);
    if (/^\s*steps:\s*$/.test(line)) {
      flush();
      indent = -1;
    } else if (dash && (indent === -1 || dash[1]?.length === indent)) {
      flush();
      indent = dash[1]?.length ?? 0;
      step.push(line);
    } else if (indent >= 0 && line.trim() && line.search(/\S/) <= indent) {
      // Back at or above the steps' indentation: the list ended.
      flush();
      indent = -1;
    } else if (indent >= 0) step.push(line);
  }
  flush();
  return found;
}

describe('the checks stay in step', () => {
  it('verify starts with check:fast, so a check added there runs in both', () => {
    expect(runs('verify')[0]).toBe('check:fast');
    expect(runs('check:fast')).toEqual(
      expect.arrayContaining([
        'typecheck',
        'lint',
        'check:design',
        'format:check',
        'test:unit',
        'trace',
      ]),
    );
  });

  it('CI runs every check that check:fast and verify run, in a step without a condition', () => {
    const checks = [...runs('check:fast'), ...runs('verify').filter((s) => s !== 'check:fast')];
    expect(checks.filter((s) => !ciSteps(ci).has(s))).toEqual([]);
  });

  it('reads one-line and block runs at any indentation, and skips steps with if: or continue-on-error', () => {
    const yaml = [
      'jobs:',
      '  ci:',
      '    steps:',
      '      - run: npm run lint',
      '      - name: Tests',
      '        run: |',
      '          npm run test:unit',
      '          npm run trace -- --release',
      "      - if: github.event_name == 'push'",
      '        run: npm run test:integration',
      '      - run: npm run test:e2e',
      '        continue-on-error: true',
      '  other:',
      '      steps:',
      '        - run: npm run typecheck',
    ].join('\n');
    expect([...ciSteps(yaml)].sort()).toEqual(['lint', 'test:unit', 'trace', 'typecheck']);
  });
});

// The main checkout holds the sessions' worktrees, each a whole copy of the project: linting them all ran out of
// memory. `npm run audit:drift` runs lint there every month. In a worktree the same setting ignores nothing of its own.
it("lint leaves out the sessions' worktrees", async () => {
  const eslint = new ESLint({ cwd: root });
  const ignored = (path: string) => eslint.isPathIgnored(join(root, path));
  expect(await ignored('.claude/worktrees/some-session/src/server/app.ts')).toBe(true);
  expect(await ignored('src/server/app.ts')).toBe(false);
}, 30_000);
