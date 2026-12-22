// The drift audit (scripts/audit-drift.ts, /dl-maintenance). Tooling, so the tests carry no requirement ID.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  changedAreas,
  isRecord,
  longFiles,
  missingNames,
  namesIn,
  NO_PICTURE,
  pagesWithoutPicture,
  skillsNotIn,
  unlistedScripts,
} from '../../scripts/lib/drift.ts';

const repo = {
  files: [
    'CLAUDE.md',
    'docs/guide.md',
    'docs/decisions/0001-a.md',
    'scripts/one.ts',
    'src/server/adapters/process.ts',
    'src/client/styles.css',
    '.claude/skills/dl-help/SKILL.md',
    '.claude/skills/dl-help/brief.md',
  ],
  scripts: ['lint', 'check:fast'],
  skills: ['dl-help'],
  ignored: (path: string) => path === 'docs/private',
};
const missing = (content: string, file = 'docs/guide.md') =>
  missingNames([{ file, content }], repo).map((m) => m.replace(/^[^ ]+ names /, ''));

describe('what the guides name', () => {
  it('is found with its line, in code, in commands, in links and in plain words', () => {
    const md = [
      'Run `npm run lint`, then /dl-help (docs/a.md).',
      '',
      'A command over two lines: `node scripts/one.ts',
      '--all`, and [a link](../src/b.ts#part).',
      '```bash',
      'node scripts/two.ts --out x',
      '```',
    ].join('\n');
    const named = namesIn(md).map((n) => `${n.line} ${n.kind} ${n.name}`);
    for (const n of [
      '1 script lint',
      '1 skill dl-help',
      '1 file docs/a.md',
      '3 file scripts/one.ts',
      '4 link ../src/b.ts',
      '6 file scripts/two.ts',
    ])
      expect(named).toContain(n);
  });

  it('is reported when the repository has no such file, command or skill', () => {
    expect(missing('See `scripts/gone.ts`.\n\nAnd `npm run gone`, `/dl-gone`.')).toEqual([
      "scripts/gone.ts, which doesn't exist",
      "npm run gone, which doesn't exist",
      "/dl-gone, which doesn't exist",
    ]);
    expect(missingNames([{ file: 'docs/guide.md', content: 'a\n\n`src/gone/`' }], repo)).toEqual([
      "docs/guide.md:3 names src/gone/, which doesn't exist",
    ]);
    for (const text of [
      '`adapters/gone.ts`',
      '`gone.css`',
      'docs/gone.md says',
      '`src/*/x.ts`',
      '`scripts/gone.ts:12`',
      '```\nls src/gone\n```',
    ])
      expect(missing(text), text).toHaveLength(1);
  });

  it('is followed from the guide when it is a link', () => {
    const from = 'docs/more/a.md';
    expect(
      missing('[a](../guide.md) [b](../../scripts/one.ts#x) [c](https://e.test/x.md)', from),
    ).toEqual([]);
    expect(missing('[a](guide.md)', from)).toEqual(["guide.md, which doesn't exist"]);
    expect(missing('[a](decisions/) [b](decisions/0001-a.md)')).toEqual([]);
  });

  it('may be the end of a path, a folder, a pattern, or a file Git ignores', () => {
    for (const text of [
      '`scripts/one.ts`, `scripts/one.ts:12`, `src/server/` and `src/server/adapters`',
      '`adapters/process.ts` and `styles.css`',
      '`docs/decisions/*.md`, `src/**/process.ts`, `scripts/{one,two}.ts`, `docs/<guide>.md`',
      '`docs/private`',
      '```\nls src/server\n```',
    ])
      expect(missing(text), text).toEqual([]);
    expect(missing('Read `brief.md`.', '.claude/skills/dl-help/SKILL.md')).toEqual([]);
  });

  it('leaves out what only looks like a file of the repository', () => {
    for (const text of [
      'A `video.json` in the library, `/sw.js` on the server, `.ts` files, `~/x/y.md`',
      '`origin/main`, `NNNN_name.sql`, `dl/layers`, Node.js, and docs/tests in plain words',
      '`docs/runbook-typo` and `.claude/worktrees/`',
      '- [x] Wrote `scripts/gone.ts`\n  and `docs/gone.md`',
    ])
      expect(missing(text), text).toEqual([]);
    expect(missing('- [x] Done\n- [ ] Write `scripts/gone.ts`')).toHaveLength(1);
  });

  it('is not checked in the diary, the decisions and the changelog', () => {
    for (const file of ['docs/history/a.md', 'docs/decisions/0001-a.md', 'CHANGELOG.md']) {
      expect(isRecord(file), file).toBe(true);
      expect(missing('`scripts/gone.ts`', file), file).toEqual([]);
    }
    expect(isRecord('docs/process.md')).toBe(false);
  });
});

describe('the lists that have to be complete', () => {
  it("CLAUDE.md's table names every npm script, or one that runs it", () => {
    const scripts = {
      dev: 'node dev.ts',
      start: 'npm run build && node main.ts',
      build: 'vite build',
      test: 'vitest',
      fast: 'npm run lint && npm run types',
      lint: 'eslint .',
      types: 'tsc',
      prepare: 'git config x',
      lost: 'node lost.ts',
    };
    const table =
      '| `npm run dev` | npm run lost |\n| `npm start` | x |\n| `npm run fast -- <N>` | y |';
    expect(unlistedScripts(`Use npm run lost.\n${table}`, scripts)).toEqual(['test', 'lost']);
    expect(unlistedScripts(`${table}\n| \`npm test\` | z |`, scripts)).toEqual(['lost']);
  });

  it('the guide names every skill by its whole name', () => {
    expect(skillsNotIn('Use `/dl-review-all` or `/dl-help`.', ['dl-review', 'dl-help'])).toEqual([
      'dl-review',
    ]);
  });

  it('every page of the router has a picture, or a reason not to', () => {
    const app = [
      'function Page({ route }) {',
      '  switch (first) {',
      '    case undefined:',
      "    case 'queue':",
      "    case 'extra':",
      "    case 'offline':",
      '  }',
      '}',
      'function Other() {',
      "    case 'elsewhere':",
      '}',
    ].join('\n');
    expect(pagesWithoutPicture(app, "path: '/#/', path: '/#/queue'")).toEqual(['extra']);
    // The real router is still written the way this reads it.
    const real = readFileSync('src/client/App.tsx', 'utf8');
    const all = pagesWithoutPicture(real, '');
    expect(all).toEqual(expect.arrayContaining(['video', 'collections', 'settings']));
    for (const p of Object.keys(NO_PICTURE)) expect(real).toContain(`case '${p}':`);
    expect(pagesWithoutPicture(real, readFileSync('tests/visual/screens.spec.ts', 'utf8'))).toEqual(
      [],
    );
  });
});

describe('what is only listed', () => {
  it('long files come longest first, with their growth', () => {
    const files = [
      { file: 'a.ts', lines: 501, before: 501 },
      { file: 'b.ts', lines: 500, before: 10 },
      { file: 'c.ts', lines: 700, before: 650 },
      { file: 'd.ts', lines: 600, before: 610 },
      { file: 'e.ts', lines: 900, before: null },
    ];
    expect(longFiles(files)).toEqual([
      'e.ts: 900 lines (new)',
      'c.ts: 700 lines (+50)',
      'd.ts: 600 lines (-10)',
      'a.ts: 501 lines (same)',
    ]);
  });

  it('a spec is to be compared when it changed, or a changed source file cites one of its IDs', () => {
    const specs = [
      { file: 'docs/specs/one.md', content: '### ABC-1 — One' },
      { file: 'docs/specs/two.md', content: '### ABC-12 — Two\n### ABC-3 — Three' },
      { file: 'docs/specs/three.md', content: '### ABC-4 — Four' },
      { file: 'docs/specs/four.md', content: '### ABC-5 — Five' },
      { file: 'docs/specs/five.md', content: '### ABC-6 — Six' },
    ];
    const changed = [
      { file: 'src/a.ts', content: '// ABC-12' },
      { file: 'src/b.ts', content: '// ABC-3.2 and ABC-12' },
      { file: 'src/c.ts', content: '// ABC-6' },
      { file: 'docs/specs/three.md', content: '### ABC-4 — Four, see ABC-5' },
    ];
    expect(changedAreas(specs, changed)).toEqual([
      { spec: 'docs/specs/two.md', files: ['src/a.ts', 'src/b.ts'] },
      { spec: 'docs/specs/five.md', files: ['src/c.ts'] },
      { spec: 'docs/specs/three.md', files: [] },
    ]);
  });
});

describe('npm run audit:drift', () => {
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['scripts/audit-drift.ts', ...args], { encoding: 'utf8' });

  // It starts Git a few times, slow on a busy Mac: time to spare.
  it('reports on this repository and succeeds whatever it finds', () => {
    const r = run('--quick');
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/^Drift audit of [0-9a-f]{7,}, \d{4}-\d\d-\d\d \(reads only\)\n/);
    for (const part of ['Guides:', 'Commands:', 'Skills:', 'Pictures:', 'Guide page:'])
      expect(r.stdout).toContain(`\n  ${part}`);
    expect(r.stdout).toMatch(/\nLong files, only to know[\s\S]+\nSpecs to compare with the code/);
  }, 30_000);

  it('refuses an option it does not know, or a date left out', () => {
    expect(run('--fix').status).toBe(2);
    expect(run('--since').status).toBe(2);
  }, 30_000);
});
