import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  deferredIds,
  evaluate,
  hasOnly,
  phase1Ids,
  phaseIds,
  specIds,
  testTitleRefs,
  tracedIds,
} from '../../scripts/lib/traceability.ts';

// Test sources are written with upper-case IT/TEST so the real traceability scan of this file doesn't
// pick them up; `src()` turns them back into it/test.
const src = (s: string) => s.replaceAll('IT', 'it').replaceAll('TEST', 'test');

const req = `# R
## 3. Phase 1 — Mac app
- **ABC-1** one
- **ABC-2** two
### 3.12 Linked
- **LNK-1** link
## 4. Phase 2
- **COL-1** later
`;

describe('traceability parser', () => {
  it('reads only phase-1 IDs', () => {
    expect(phase1Ids(req)).toEqual(['ABC-1', 'ABC-2', 'LNK-1']);
  });

  it('reads spec headings', () => {
    expect(specIds('### ABC-1 — x\ntext ABC-2\n## LNK-1 y')).toEqual(['ABC-1', 'LNK-1']);
  });

  it('reads test titles with one or several IDs and modifiers', () => {
    const source = src(`IT('ABC-1: does x', () => {});
      TEST("ABC-2, LNK-1: does y", () => {});
      IT.skip('ABC-1: skipped', () => {});
      IT('not traced', () => {});`);
    const refs = testTitleRefs(source);
    expect(refs.map((r) => r.ids)).toEqual([['ABC-1'], ['ABC-2', 'LNK-1'], ['ABC-1']]);
    expect(refs[2]?.skipped).toBe(true);
  });

  it('reads titles that contain other quote characters', () => {
    const refs = testTitleRefs(
      src(`IT('ABC-1: the "New" view', () => {});\nTEST("ABC-2: it's fine", () => {});`),
    );
    expect(refs.map((r) => r.ids)).toEqual([['ABC-1'], ['ABC-2']]);
    expect(refs[0]?.title).toBe('ABC-1: the "New" view');
  });

  it('detects .only', () => {
    expect(hasOnly(src(`IT.only('x', () => {})`))).toBe(true);
    expect(hasOnly(src(`IT('x', () => {})`))).toBe(false);
  });

  it('reads the deferred table', () => {
    const plan = `## Deferred\n\n| ID | Reason |\n| --- | --- |\n| ABC-2 | needs hardware |\n## Other`;
    expect([...deferredIds(plan)]).toEqual([['ABC-2', 'needs hardware']]);
  });

  it('fails when an ID has no test, passes when deferred', () => {
    const base = {
      requirementsMd: req,
      specs: [{ file: 's.md', content: '### ABC-1 a\n### ABC-2 b\n### LNK-1 c' }],
      tests: [{ file: 't.test.ts', content: src(`IT('ABC-1, LNK-1: x', () => {})`) }],
    };
    const failing = evaluate({ ...base, planMd: '' });
    expect(failing.ok).toBe(false);
    expect(failing.errors.join('\n')).toContain('ABC-2: no test');
    const deferred = evaluate({ ...base, planMd: '## Deferred\n| ABC-2 | reason |' });
    expect(deferred.ok).toBe(true);
  });

  it('fails on unknown IDs, missing specs and .only', () => {
    const r = evaluate({
      requirementsMd: req,
      specs: [{ file: 's.md', content: '### ABC-1 a' }],
      tests: [
        {
          file: 't.test.ts',
          content: src(`IT.only('ABC-1, ABC-2, LNK-1: x', () => {}); IT('ZZZ-9: y', () => {})`),
        },
      ],
      planMd: '',
    });
    const text = r.errors.join('\n');
    expect(text).toContain('uses .only');
    expect(text).toContain('unknown requirement ZZZ-9');
    expect(text).toContain('ABC-2: no acceptance criteria');
  });

  it('reads the IDs of any phase, and of several phases together', () => {
    expect(phaseIds(req, 1)).toEqual(['ABC-1', 'ABC-2', 'LNK-1']);
    expect(phaseIds(req, 2)).toEqual(['COL-1']);
    expect(tracedIds(req, [1, 2])).toEqual(['ABC-1', 'ABC-2', 'LNK-1', 'COL-1']);
    expect(() => phaseIds(req, 3)).toThrow('"Phase 3" section not found');
  });

  it('checks phase-2 IDs too when phases 1 and 2 are traced', () => {
    const base = {
      requirementsMd: req,
      specs: [{ file: 's.md', content: '### ABC-1 a\n### ABC-2 b\n### LNK-1 c' }],
      tests: [{ file: 't.test.ts', content: src(`IT('ABC-1, ABC-2, LNK-1: x', () => {})`) }],
      planMd: '',
    };
    expect(evaluate(base).ok).toBe(true); // default: phase 1 only
    const both = evaluate({ ...base, phases: [1, 2] });
    expect(both.ok).toBe(false);
    expect(both.errors.join('\n')).toContain('COL-1: no acceptance criteria');
    expect(both.errors.join('\n')).toContain('COL-1: no test');
    expect([...both.matrix.keys()]).toEqual(['ABC-1', 'ABC-2', 'LNK-1', 'COL-1']);
    const done = evaluate({
      ...base,
      phases: [1, 2],
      specs: [...base.specs, { file: 'c.md', content: '### COL-1 c' }],
      tests: [...base.tests, { file: 'c.test.ts', content: src(`TEST('COL-1: y', () => {})`) }],
    });
    expect(done.ok).toBe(true);
  });

  it('finds the phase-3 IDs in the real requirements, so the check covers them', () => {
    const real = readFileSync(join(import.meta.dirname, '../../docs/requirements.md'), 'utf8');
    expect(phaseIds(real, 3)).toEqual([
      'PHN-1',
      'PHN-2',
      'PHN-3',
      'OFF-1',
      'OFF-2',
      'OFF-3',
      'OFF-4',
      'OFF-5',
    ]);
    const script = readFileSync(
      join(import.meta.dirname, '../../scripts/check-traceability.ts'),
      'utf8',
    );
    expect(script).toContain('const PHASES = [1, 2, 3] as const;');
  });
});
