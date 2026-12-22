import { describe, expect, it } from 'vitest';
import { parseCriteria, unnumberedSpecs } from '../../scripts/lib/criteria.ts';
import { titlesOnly } from '../../scripts/lib/titles-only.ts';
import { evaluate, testTitleRefs } from '../../scripts/lib/traceability.ts';

// Test sources are written with upper-case IT/TEST so the real traceability scan of this file doesn't pick them
// up; `src()` turns them back into it/test.
const src = (s: string) => s.replaceAll('IT(', 'it(').replaceAll('TEST(', 'test(');
const md = (...lines: string[]) => lines.join('\n');
const errors = (file: string, text: string) =>
  parseCriteria(file, text).errors.map((e) => e.replace(/^[^:]+:/, ''));

describe('numbered criteria in a spec file', () => {
  const spec = md(
    '# Spec — Area (ABC)',
    '',
    '<!-- criteria -->',
    '',
    'Words used below:',
    '',
    '- **Thing:** a definition, not a criterion.',
    '',
    '### ABC-1 — First',
    '',
    '- Note: **Your steps, once:** read me.',
    '  - also ignored',
    '- `ABC-1.1` **Given** a thing, **then** it works,',
    '  and keeps working.',
    '  - a detail of it',
    '    1. a numbered detail',
    '- **A switch**, off by default:',
    '  - `ABC-1.2` it turns on;',
    '  - `ABC-1.3` [it] turns off.',
    '    - `ABC-1.4` and remembers.',
    '    - Note: why.',
    '',
    '```',
    '- `ABC-1.9` in a code block',
    '```',
    '',
    '## Words',
    '',
    '- a bullet after the sections',
  );

  it('reads criteria, notes, group labels and details; ignores what is outside the sections', () => {
    const r = parseCriteria('docs/specs/abc.md', spec);
    expect(r.optedIn).toBe(true);
    expect(r.errors).toEqual([]);
    expect(r.requirements).toEqual(['ABC-1']);
    expect(r.criteria.map((c) => [c.id, c.requirement, c.line])).toEqual([
      ['ABC-1.1', 'ABC-1', 13],
      ['ABC-1.2', 'ABC-1', 18],
      ['ABC-1.3', 'ABC-1', 19],
      ['ABC-1.4', 'ABC-1', 20],
    ]);
    expect(r.criteria[0]?.text).toBe('**Given** a thing, **then** it works, and keeps working.');
  });

  it('checks nothing in a file that has not opted in', () => {
    const r = parseCriteria('a.md', md('### ABC-1 — x', '', '- a bullet', 'some text'));
    expect(r).toMatchObject({ optedIn: false, requirements: ['ABC-1'], criteria: [], errors: [] });
  });

  it('refuses a spec file with requirements that does not number its criteria', () => {
    const plain = md('### ABC-1 — x', '', '- a bullet');
    const marked = md('<!-- criteria -->', '', '### ABC-1 — x', '', '- `ABC-1.1` a bullet');
    expect(
      unnumberedSpecs([
        { file: 'docs/specs/plain.md', content: plain },
        { file: 'docs/specs/marked.md', content: marked },
        // The line has to stand on its own, as written; a file without requirements needs none.
        { file: 'docs/specs/inline.md', content: `See <!-- criteria -->\n${plain}` },
        { file: 'docs/specs/words.md', content: '# Words\n\n- a definition' },
      ]).map((e) => e.replace(/ line: .*/, '')),
    ).toEqual([
      'docs/specs/plain.md: has no <!-- criteria -->',
      'docs/specs/inline.md: has no <!-- criteria -->',
    ]);
  });

  it('refuses a bullet that is none of the three, and text that is not a bullet', () => {
    expect(
      errors(
        'a.md',
        md(
          '<!-- criteria -->',
          '### ABC-1 — x',
          '- `ABC-1.1` fine',
          '- a sentence without an ID',
          '- a label',
          '  - `ABC-1.2` numbered',
          '  - not numbered',
          'A paragraph.',
        ),
      ),
    ).toEqual([
      "8: text inside ABC-1's section that isn't a bullet: write it as a criterion, a Note: or a group label",
      '4: a bullet is a criterion (`ID.n`), a Note: or a group label (no ID, and every sub-bullet has one)',
      '5: a bullet is a criterion (`ID.n`), a Note: or a group label (no ID, and every sub-bullet has one)',
    ]);
  });

  it('refuses a sub-heading inside a section and a bullet indented with a tab, and still reads what follows', () => {
    const text = md(
      '<!-- criteria -->',
      '### ABC-1 — x',
      '- `ABC-1.1` one',
      '#### Edge cases',
      '- `ABC-1.2` two',
      '  - `ABC-1.3` three',
      '\t- `ABC-1.4` four',
      '## Words',
      'A paragraph after the sections.',
    );
    expect(errors('a.md', text)).toEqual([
      "4: a heading inside ABC-1's section: write it as a group label bullet, or give it a requirement ID",
      '7: a bullet indented with a tab: indent with spaces',
    ]);
    expect(parseCriteria('a.md', text).criteria.map((c) => c.id)).toEqual([
      'ABC-1.1',
      'ABC-1.2',
      'ABC-1.3',
    ]);
    expect(errors('a.md', text.replace('<!-- criteria -->', ''))).toEqual([]);
  });

  it('wants sub-bullets all numbered or none, and no ID under a detail', () => {
    expect(
      errors(
        'a.md',
        md(
          '<!-- criteria -->',
          '### ABC-1 — x',
          '- `ABC-1.1` parent',
          '  - `ABC-1.2` numbered',
          '  - a detail',
          '- `ABC-1.3` other',
          '  - a detail',
          '    - `ABC-1.4` hidden',
        ),
      ),
    ).toEqual([
      '3: its sub-bullets are all criteria or all details: give each an ID, or none',
      '8: ABC-1.4 is under a bullet that has no ID of its own: number its parent, or make the parent a group label',
    ]);
  });

  it('checks the ID: its requirement, its number, its own text; and that each requirement has one', () => {
    expect(
      errors(
        'a.md',
        md(
          '<!-- criteria -->',
          '### ABC-1 — x',
          '- `ABC-2.1` wrong heading',
          '- `ABC-1.0` zero',
          '- `ABC-1.01` leading zero',
          '- `ABC-1.5` **Switch**:',
          '  - `ABC-1.6` fine',
          '- `ABC-1.7` —',
          '### ABC-3 — nothing numbered',
          '- Note: only a note',
        ),
      ),
    ).toEqual([
      "3: ABC-2.1 is under ABC-1's heading: its ID starts with ABC-1.",
      "4: ABC-1.0 isn't a criterion ID: write ABC-1.<number>, the number from 1",
      "5: ABC-1.01 isn't a criterion ID: write ABC-1.<number>, the number from 1",
      '8: ABC-1.7 has no text of its own: say what it checks, or make it a group label',
      '9: ABC-3 has no numbered criterion',
    ]);
  });
});

describe('traceability per criterion', () => {
  const requirementsMd = md(
    '# R',
    '## 3. Phase 1',
    '- **ABC-1** one',
    '- **ABC-2** two',
    '- **DEF-1** other area',
  );
  const specs = [
    {
      file: 'docs/specs/abc.md',
      content: md(
        '<!-- criteria -->',
        '### ABC-1 — one',
        '- `ABC-1.1` a',
        '- `ABC-1.2` b',
        '### ABC-2 — two',
        '- `ABC-2.1` c',
      ),
    },
    { file: 'docs/specs/def.md', content: md('### DEF-1 — other', '- not numbered') },
  ];
  const run = (tests: Record<string, string>, planMd = '', release = false) =>
    evaluate({
      requirementsMd,
      specs,
      tests: Object.entries(tests).map(([file, content]) => ({ file, content: src(content) })),
      planMd,
      phases: 'all',
      release,
    });
  const plan = (...rows: string[]) =>
    md('## Deferred', '', '| ID | Reason |', '| --- | --- |', ...rows);

  it('reads criteria in test titles', () => {
    expect(testTitleRefs(src(`IT('ABC-1.1, ABC-1.2, DEF-1: x', () => {})`))[0]?.ids).toEqual([
      'ABC-1.1',
      'ABC-1.2',
      'DEF-1',
    ]);
  });

  it('passes when every criterion has a test or a reason, and maps criteria and requirements', () => {
    const r = run(
      {
        'tests/unit/a.test.ts': `IT('ABC-1.1, ABC-1.2: x', () => {}); IT('DEF-1: y', () => {});`,
        'tests/e2e/a.spec.ts': `TEST('ABC-2: journey', async () => {});`,
      },
      plan('| ABC-2.1 | By hand: on the phone, Settings › Phones |'),
    );
    expect(r.errors).toEqual([]);
    expect(r.matrix.get('ABC-1')).toEqual(['tests/unit/a.test.ts']);
    expect(r.matrix.get('ABC-2')).toEqual(['tests/e2e/a.spec.ts']);
    expect(r.criteria.map((c) => [c.criterion.id, c.files, c.deferred])).toEqual([
      ['ABC-1.1', ['tests/unit/a.test.ts'], undefined],
      ['ABC-1.2', ['tests/unit/a.test.ts'], undefined],
      ['ABC-2.1', [], 'By hand: on the phone, Settings › Phones'],
    ]);
  });

  it('wants each criterion covered: a bare ID or a skipped test is not enough', () => {
    const r = run({
      'tests/e2e/a.spec.ts': `TEST('ABC-1: journey', async () => {});`,
      'tests/unit/a.test.ts': `IT.skip('ABC-1.1: x', () => {}); IT('ABC-1.2, ABC-2.1, DEF-1: y', () => {});`,
    });
    expect(r.errors).toEqual([
      'ABC-1.1: no test (a test title must start with "ABC-1.1:") and not deferred in docs/plan.md',
    ]);
  });

  it('refuses a skipped describe block, whose tests would count though none runs', () => {
    const skipped = `describe${'.skip'}('area', () => { IT('ABC-1.1, ABC-1.2, ABC-2.1, DEF-1: y', () => {}); });`;
    expect(run({ 'tests/unit/a.test.ts': skipped }).errors).toEqual([
      'tests/unit/a.test.ts: skips a whole describe block, whose tests would still count as coverage: skip its tests one by one',
    ]);
  });

  it('refuses a bare ID of a numbered requirement in unit and integration tests', () => {
    const r = run({
      'tests/integration/a.test.ts': `IT('ABC-1: x', () => {}); IT('ABC-1.1, ABC-1.2, ABC-2.1, DEF-1: y', () => {});`,
    });
    expect(r.errors).toEqual([
      'tests/integration/a.test.ts: test "ABC-1: x" names ABC-1: a unit or integration test cites its criteria (ABC-1.1, …), docs/process.md § 5',
    ]);
  });

  it('refuses unknown criteria, criteria of a file that does not number them, and duplicates', () => {
    const r = evaluate({
      requirementsMd,
      specs: [
        ...specs,
        {
          file: 'docs/specs/more.md',
          content: md('<!-- criteria -->', '### ABC-1 — again', '- `ABC-1.2` dup'),
        },
      ],
      tests: [
        {
          file: 'tests/unit/a.test.ts',
          content: src(`IT('ABC-1.1, ABC-1.2, ABC-1.3, ABC-2.1, DEF-1, DEF-1.1: x', () => {})`),
        },
      ],
      planMd: '',
      phases: 'all',
    });
    expect(r.errors).toEqual([
      'docs/specs/more.md:3: ABC-1.2 is already used (docs/specs/abc.md:4)',
      'tests/unit/a.test.ts: test "ABC-1.1, ABC-1.2, ABC-1.3, ABC-2.1, DEF-1, DEF-1.1: x" names unknown criterion ABC-1.3',
      'tests/unit/a.test.ts: test "ABC-1.1, ABC-1.2, ABC-1.3, ABC-2.1, DEF-1, DEF-1.1: x" names DEF-1.1, but DEF-1\'s spec file doesn\'t number its criteria',
    ]);
  });

  it('defers a criterion only with one of the three reasons, and a numbered requirement only while in progress', () => {
    const tests = { 'tests/unit/a.test.ts': `IT('ABC-1.2, DEF-1: x', () => {})` };
    expect(
      run(
        tests,
        plan(
          '| ABC-1.1 | Later: #12 |',
          '| ABC-2.1 | Bug #13: the chips are 28 px |',
          '| DEF-1 | needs a phone |',
        ),
      ).errors,
    ).toEqual([]);
    expect(
      run(
        tests,
        plan('| ABC-1.1 | needs a phone |', '| ABC-2 | By hand: x |', '| ABC-1.9 | Later: #1 |'),
      ).errors,
    ).toEqual([
      'plan.md: deferred ABC-1.1 starts its reason with "By hand: <where>", "Later: #<issue>", "Bug #<issue>:" or, while its branch is built, "In progress (<branch>)" (docs/process.md § 5)',
      'plan.md: ABC-2 numbers its criteria: defer them one by one, not the whole requirement',
      'plan.md: deferred ABC-1.9 is not a numbered criterion',
    ]);
    const building = plan(
      '| ABC-1.1 | In progress (feature/x) |',
      '| ABC-2 | In progress (feature/x) |',
    );
    expect(run(tests, building).errors).toEqual([]);
    expect(run(tests, building, true).errors).toEqual([
      'plan.md: ABC-1.1 is still "In progress (feature/x)": add its tests and remove the row before merging (docs/process.md § 5)',
      'plan.md: ABC-2 is still "In progress (feature/x)": add its tests and remove the row before merging (docs/process.md § 5)',
    ]);
  });
});

describe('titles-only comparison of a test file', () => {
  const before = src(
    [
      "import { describe, expect, it } from 'vitest';",
      "import { make } from './helpers.ts';",
      '',
      'const seed = () => make(1);',
      '',
      "describe('area', () => {",
      "  IT('first: works', () => {",
      '    expect(seed()).toBe(1);',
      '  });',
      "  IT('second', () => {",
      '    expect(/a+/.test(`a${1}`)).toBe(true);',
      '  });',
      '});',
    ].join('\n'),
  );
  const edit = (from: string, to: string) => before.replace(from, src(to));

  it('passes retitled tests and describes, also when Prettier rewraps the call', () => {
    const after = edit(
      "  it('first: works', () => {\n    expect(seed()).toBe(1);\n  });",
      "  IT(\n    'first, and a much longer title that no longer fits on the line: works',\n    () => {\n      expect(seed()).toBe(1);\n    },\n  );",
    ).replace("describe('area'", "describe('the area'");
    expect(titlesOnly('a.test.ts', before, after)).toEqual({
      problems: [],
      retitled: [
        'area → the area',
        'first: works → first, and a much longer title that no longer fits on the line: works',
      ],
      added: [],
    });
  });

  it('passes added tests and imported names', () => {
    const after = edit(
      "import { make } from './helpers.ts';",
      "import { make, other } from './helpers.ts';\nimport { x } from './x.ts';",
    ).replace('});\n', src("});\nIT('new', () => {});\n"));
    expect(titlesOnly('a.test.ts', before, after)).toMatchObject({ problems: [], added: ['new'] });
  });

  it('fails a changed assertion, helper, removed test, added statement, lost import or .only', () => {
    const check = (after: string) => titlesOnly('a.test.ts', before, after).problems;
    expect(check(before.replace('toBe(1)', 'toBe(2)'))).toEqual([
      "a.test.ts: changed or removed: it('first: works', () => {",
    ]);
    expect(check(before.replace('make(1)', 'make(2)'))).toEqual([
      'a.test.ts: changed or removed: const seed = () => make(1);',
      'a.test.ts: added, and not a test: const seed = () => make(2);',
    ]);
    expect(check(before.replace(/ {2}it\('second'[\s\S]*?\n {2}\}\);\n/, ''))).toEqual([
      "a.test.ts: changed or removed: it('second', () => {",
    ]);
    expect(check(before.replace('const seed', 'vi.useFakeTimers();\nconst seed'))).toEqual([
      'a.test.ts: added, and not a test: vi.useFakeTimers();',
    ]);
    expect(
      check(before.replace('{ make }', '{ make as build }').replace('make(1)', 'build(1)')),
    ).toEqual([
      "a.test.ts: an import lost make as make: import { make as build } from './helpers.ts';",
      'a.test.ts: changed or removed: const seed = () => make(1);',
      'a.test.ts: added, and not a test: const seed = () => build(1);',
    ]);
    // Written in two pieces, so the real check for .only doesn't find it in this file.
    const only = 'it' + '.only';
    expect(check(before.replace("it('second'", `${only}('second'`))).toEqual([
      "a.test.ts: changed or removed: it('second', () => {",
      `a.test.ts: .only runs one test alone: ${only}('second', () => {`,
    ]);
  });

  it('fails a moved test and a new test that is skipped', () => {
    const check = (after: string) => titlesOnly('a.test.ts', before, after).problems;
    const second = /\n {2}it\('second'[\s\S]*?\n {2}\}\);/.exec(before)?.[0] ?? '';
    expect(second).not.toBe('');
    const moved = before
      .replace(second, '')
      .replace("describe('area', () => {", `describe('area', () => {${second}`);
    expect(check(moved)).toEqual(["a.test.ts: moved: it('second', () => {"]);
    const skip = `it${'.skip'}('later', () => {});`;
    expect(check(before.replace('});\n', `});\n${skip}\n`))).toEqual([
      `a.test.ts: added as skipped: a new test runs, or isn't added: ${skip}`,
    ]);
  });
});
