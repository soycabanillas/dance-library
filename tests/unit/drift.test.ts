// The drift audit (scripts/audit-drift.ts, /dl-maintenance). Tooling, so the tests carry no requirement ID.
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  dueAreas,
  isRecord,
  longFiles,
  lostLines,
  missingNames,
  namesIn,
  NO_ID,
  NO_PICTURE,
  parseCompared,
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
      '`scripts/gone.ts:12-20`',
      '`scripts/gone.ts:12:3`',
      '`scripts/gone.ts#L3`',
      '`./scripts/gone.ts`',
      '- Say ` once\n- then `scripts/gone.ts`',
      '| Say ` once |\n| `src/gone` |',
      '1. Say ` once\n2. then `src/gone`',
      'Say ` once\n## Then `src/gone`',
      '## Say ` once\nThen `src/gone`',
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
    // The record ends with the item.
    for (const next of ['- [ ] Write', '## Next:', '1. See', '| See', 'See'])
      expect(missing(`- [x] Done\n${next} \`scripts/gone.ts\``), next).toHaveLength(1);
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
    expect(pagesWithoutPicture(app, "path: '/#/queue'")).toEqual(['', 'extra']);
    // The real router is still written the way this reads it.
    const real = readFileSync('src/client/App.tsx', 'utf8');
    const all = pagesWithoutPicture(real, '');
    expect(all).toEqual(expect.arrayContaining(['', 'video', 'collections', 'settings']));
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

  it('a file that changed is searched for IDs with the lines it lost', () => {
    const patch = [
      'diff --git a/src/a b.ts b/src/a b.ts',
      '--- a/src/a b.ts',
      '+++ b/src/a b.ts',
      '@@ -1,2 +1 @@',
      '-// ABC-1',
      '--- two',
      '+// ABC-2',
      'diff --git a/src/icon.png b/src/icon.png',
      'Binary files differ',
    ].join('\n');
    expect([...lostLines(patch)]).toEqual([
      ['src/a b.ts', '// ABC-1\n-- two'],
      ['src/icon.png', ''],
    ]);
  });

  it('a damaged record of what was compared is told from a good one', () => {
    const commit = '0123456789012345678901234567890123456789';
    const good = { 'docs/specs/one.md': { commit, at: '2026-01-01T10:00:00Z' } };
    expect(parseCompared(JSON.stringify(good))).toEqual(good);
    expect(parseCompared('{}')).toEqual({});
    for (const bad of [
      '',
      '{"docs/specs/one.md": {"commit"',
      'null',
      '{"a": null}',
      `{"a": {"commit": "${commit}"}}`,
      '{"a": {"commit": "HEAD", "at": "2026-01-01T10:00:00Z"}}',
    ])
      expect(parseCompared(bad), bad).toBeNull();
  });

  it('a spec is due when it was never compared, or it or its code changed since', () => {
    const spec = (name: string, id: string) => ({
      file: `docs/specs/${name}.md`,
      content: `### ${id} — X`,
    });
    const specs = [
      spec('same', 'ABC-1'),
      spec('few', 'ABC-2'),
      spec('many', 'ABC-12'),
      spec('itself', 'ABC-4'),
      spec('older', 'ABC-5'),
      spec('never', 'ABC-6'),
    ];
    const at = (day: number) => ({ commit: 'new', at: `2026-01-0${day}T10:00:00Z` });
    const compared = {
      'docs/specs/same.md': at(2),
      'docs/specs/few.md': at(2),
      'docs/specs/many.md': at(2),
      'docs/specs/itself.md': at(2),
      'docs/specs/older.md': { ...at(1), commit: 'old' },
      [NO_ID]: at(2),
    };
    const recent = [
      { file: 'src/a.ts', text: '// ABC-12 and ABC-2.1' },
      { file: 'src/b.ts', text: '// ABC-12', deleted: true },
      { file: 'src/c.ts', text: 'no requirement' },
      { file: 'src/icon.png', text: '' },
      { file: 'docs/specs/itself.md', text: '### ABC-4 — X, see ABC-1' },
    ];
    const since = (commit: string | null) =>
      commit === 'new' ? recent : [...recent, { file: 'src/d.ts', text: '// ABC-5, ABC-6' }];
    const due = dueAreas(specs, compared, since);
    expect(
      due.map((a) => `${a.name}${a.specChanged ? ' changed' : ''}: ${a.files.join(', ')}`),
    ).toEqual([
      'docs/specs/never.md: src/d.ts',
      'docs/specs/older.md: src/d.ts',
      'docs/specs/itself.md changed: ',
      'docs/specs/many.md: src/a.ts, src/b.ts (deleted)',
      'docs/specs/few.md: src/a.ts',
      `${NO_ID}: src/c.ts`,
    ]);
    // Never compared, it's due even when no source file cites it.
    expect(dueAreas([spec('alone', 'ABC-9')], {}, () => []).map((a) => a.name)).toEqual([
      'docs/specs/alone.md',
    ]);
  });
});

describe('npm run audit:drift', () => {
  const run = (script: string, ...args: string[]) =>
    spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
  const SCRIPT = 'scripts/audit-drift.ts';

  // These start Git and Node a few times, slow on a busy Mac: time to spare.
  it('reports on this repository and succeeds whatever it finds', () => {
    const r = run(SCRIPT, '--quick');
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/^Drift audit of [0-9a-f]{7,}, \d{4}-\d\d-\d\d \(reads only\)\n/);
    for (const part of ['Guides:', 'Commands:', 'Skills:', 'Pictures:', 'Guide page:'])
      expect(r.stdout).toContain(`\n  ${part}`);
    expect(r.stdout).toMatch(/\nLong files, only to know[\s\S]+\n(?:To compare with|No spec to)/);
  }, 30_000);

  it('remembers what was compared, then lists what changed since, also what is gone', () => {
    const dir = mkdtempSync(join(tmpdir(), 'dl-drift-'));
    try {
      const write = (file: string, text: string) => {
        mkdirSync(dirname(join(dir, file)), { recursive: true });
        writeFileSync(join(dir, file), text);
      };
      const g = (...args: string[]) =>
        execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
      const commit = () => {
        g('add', '-A');
        g('commit', '-q', '-m', 'x');
        return g('rev-parse', 'HEAD');
      };
      cpSync('scripts', join(dir, 'scripts'), { recursive: true });
      write('package.json', '{ "type": "module", "scripts": {} }');
      write('CLAUDE.md', 'x');
      write('docs/working-with-claude.md', 'Use `/dl-x`.');
      write('.claude/skills/dl-x/SKILL.md', 'x');
      write('tests/visual/screens.spec.ts', '');
      write('docs/specs/one.md', '### ABC-1 — One');
      write('docs/specs/two.md', '### ABC-2 — Two');
      for (const [i, name] of ['three', 'four', 'five'].entries())
        write(`docs/specs/${name}.md`, `### ABC-${i + 3} — X`);
      write('src/client/App.tsx', 'no requirement');
      write('src/a.ts', '// ABC-1');
      write('src/b.ts', '// ABC-2\nexport {};');
      g('init', '-q', '-b', 'main');
      g('config', 'user.email', 'test@example.test');
      g('config', 'user.name', 'Test');
      const first = commit();
      // A commit this clone doesn't have (any more): as if it was never compared.
      const lost = {
        commit: '0123456789012345678901234567890123456789',
        at: '2026-01-01T10:00:00Z',
      };
      write('.git/info/drift-audit.json', JSON.stringify({ 'docs/specs/one.md': lost }));
      const script = join(dir, SCRIPT);
      const due = () =>
        run(script, '--quick')
          .stdout.split('\n')
          .filter((l) => /compared|No spec|Next time/.test(l))
          .map((l) => l.trim().replace(/ on \d{4}-\d\d-\d\d/, ''));
      expect(due()).toEqual([
        'docs/specs/one.md (never compared): src/a.ts',
        'docs/specs/two.md (never compared): src/b.ts',
        'no-id, source files that cite no ID (never compared): src/client/App.tsx',
        'docs/specs/five.md (never compared): no source file changed',
        'docs/specs/four.md (never compared): no source file changed',
        'Next time: docs/specs/three.md',
      ]);

      const specs = ['one', 'two', 'three', 'four', 'five'].map((n) => `docs/specs/${n}.md`);
      specs.push(NO_ID);
      expect(run(script, '--compared', 'main', 'docs/specs/gone.md').stderr).toContain('No spec');
      expect(run(script, '--compared', 'gone', ...specs).status).toBe(2);
      expect(run(script, '--compared', 'main').status).toBe(2);
      expect(due()).toHaveLength(6);
      write('.git/info/drift-audit.json', '{ "docs/specs/one.md": {');
      expect(due()).toHaveLength(7);
      expect(due()[0]).toContain(
        'drift-audit.json is damaged: every spec counts as never compared',
      );
      expect(run(script, '--compared', 'main', ...specs).status).toBe(0);
      const record = parseCompared(readFileSync(join(dir, '.git/info/drift-audit.json'), 'utf8'));
      expect(Object.keys(record!)).toEqual(specs);
      expect(new Set(Object.values(record!).map((c) => c.at)).size).toBe(1);
      expect(due()).toEqual([
        'No spec to compare with the code: nothing changed since they were compared.',
      ]);
      expect(g('status', '--porcelain')).toBe('');

      renameSync(join(dir, 'src/a.ts'), join(dir, 'src/z.ts'));
      write('src/b.ts', 'export {};');
      write('src/client/App.tsx', 'still none');
      write('src/canción.ts', '// ABC-3');
      // Settings of the user's own Git don't change the answer.
      g('config', 'diff.noprefix', 'true');
      g('config', 'diff.external', 'false');
      commit();
      const at = `compared at ${first.slice(0, 7)}`;
      expect(due()).toEqual([
        `docs/specs/one.md (${at}): src/a.ts (deleted), src/z.ts`,
        `docs/specs/three.md (${at}): src/canción.ts`,
        `docs/specs/two.md (${at}): src/b.ts`,
        `no-id, source files that cite no ID (${at}): src/client/App.tsx`,
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it('refuses what it does not know', () => {
    for (const args of [['--fix'], ['--compared'], ['docs/specs/mac.md']]) {
      const r = run(SCRIPT, ...args);
      expect(r.status, args.join(' ')).toBe(2);
      expect(r.stderr).toContain('Usage: npm run audit:drift');
    }
  }, 30_000);
});
