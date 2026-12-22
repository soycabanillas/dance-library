// Pure parsing helpers for the traceability check (scripts/check-traceability.ts).
// Kept separate so they can be unit-tested.

import { parseCriteria, requirementOf, type Criterion } from './criteria.ts';

export const ID_PATTERN = /\b([A-Z]{3}-\d+)\b/g;

/** Requirement IDs in the phase-1 section ("## 3. Phase 1" up to the next "## " heading). */
export function phase1Ids(requirementsMd: string): string[] {
  const start = requirementsMd.search(/^## 3\. Phase 1/m);
  if (start < 0) throw new Error('requirements: "## 3. Phase 1" section not found');
  const rest = requirementsMd.slice(start + 3);
  const endRel = rest.search(/^## /m);
  const section = endRel < 0 ? rest : rest.slice(0, endRel);
  const ids = new Set<string>();
  for (const m of section.matchAll(/\*\*([A-Z]{3}-\d+)\*\*/g)) ids.add(m[1]!);
  return [...ids];
}

/**
 * Requirement IDs in the section of one phase ("## <n>. Phase <phase>" up to the next "## " heading).
 * Phase 1 is section 3, phase 2 is section 4, and so on.
 */
export function phaseIds(requirementsMd: string, phase: number): string[] {
  const start = requirementsMd.search(new RegExp(`^## \\d+\\. Phase ${phase}\\b`, 'm'));
  if (start < 0) throw new Error(`requirements: "Phase ${phase}" section not found`);
  const rest = requirementsMd.slice(start + 3);
  const endRel = rest.search(/^## /m);
  const section = endRel < 0 ? rest : rest.slice(0, endRel);
  const ids = new Set<string>();
  for (const m of section.matchAll(/\*\*([A-Z]{3}-\d+)\*\*/g)) ids.add(m[1]!);
  return [...ids];
}

/** IDs that must be traced: those of the given phases, in phase order. */
export function tracedIds(requirementsMd: string, phases: readonly number[]): string[] {
  return [...new Set(phases.flatMap((p) => phaseIds(requirementsMd, p)))];
}

/** All requirement IDs defined anywhere in the requirements file. */
export function allRequirementIds(requirementsMd: string): Set<string> {
  const ids = new Set<string>();
  for (const m of requirementsMd.matchAll(/\*\*([A-Z]{3}-\d+)\*\*/g)) ids.add(m[1]!);
  return ids;
}

/**
 * IDs whose requirement was removed: the line that defines them says `_(removed in X)_` (docs/process.md § 5).
 * Removed IDs stay known (old tests may not name them, and they are never reused) but need no tests.
 */
export function removedIds(requirementsMd: string): Set<string> {
  const ids = new Set<string>();
  for (const line of requirementsMd.split('\n')) {
    if (!/_\(removed in [^)]*\)_/.test(line)) continue;
    const m = /\*\*([A-Z]{3}-\d+)\*\*/.exec(line);
    if (m) ids.add(m[1]!);
  }
  return ids;
}

/**
 * Every requirement ID that must be traced: all IDs defined in the file (phase sections and "Since 1.0.0"), in
 * order, except removed ones.
 */
export function activeRequirementIds(requirementsMd: string): string[] {
  const removed = removedIds(requirementsMd);
  return [...allRequirementIds(requirementsMd)].filter((id) => !removed.has(id));
}

/** A Deferred row that only marks a requirement being built on a branch (docs/process.md § 5). */
export function isInProgress(reason: string): boolean {
  return /^in progress\b/i.test(reason.trim());
}

/** IDs with an acceptance-criteria heading (`### ID — …`) in a spec file. */
export function specIds(specMd: string): string[] {
  const ids: string[] = [];
  for (const m of specMd.matchAll(/^#{2,4}\s+([A-Z]{3}-\d+)\b/gm)) ids.push(m[1]!);
  return ids;
}

export interface TestTitleRef {
  ids: string[];
  title: string;
  skipped: boolean;
  only: boolean;
}

/**
 * Finds test titles that start with requirement or criterion IDs, e.g. it('ORG-3: …'), test("ADD-1, LNK-6: …"),
 * describe(`BRW-2: …`), it('ORG-4.1, ORG-4.2: …'). Titles must start with one or more IDs separated by commas, then
 * a colon.
 */
export function testTitleRefs(source: string): TestTitleRef[] {
  const refs: TestTitleRef[] = [];
  const re =
    /\b(it|test|describe)(\.(?:skip|only|todo|fails|concurrent|serial))?\s*\(\s*(['"`])((?:[A-Z]{3}-\d+(?:\.\d+)?)(?:\s*,\s*[A-Z]{3}-\d+(?:\.\d+)?)*)\s*:((?:(?!\3)[^\n])*)\3/g;
  for (const m of source.matchAll(re)) {
    const modifier = m[2] ?? '';
    refs.push({
      ids: m[4]!.split(',').map((s) => s.trim()),
      title: `${m[4]}:${m[5]}`,
      skipped: modifier === '.skip' || modifier === '.todo',
      only: modifier === '.only',
    });
  }
  return refs;
}

/** Any `.only(` usage at all (forbidden). */
export function hasOnly(source: string): boolean {
  return /\b(it|test|describe)\.only\s*\(/.test(source);
}

/** A skipped or unfinished describe block: the titles in it would count as coverage though none of them runs. */
export function hasSkippedDescribe(source: string): boolean {
  return /\bdescribe\.(?:skip|todo|fixme)\s*\(/.test(source);
}

/** Deferred requirement and criterion IDs from the "## Deferred" table in plan.md: `| ID | reason |`. */
export function deferredIds(planMd: string): Map<string, string> {
  const out = new Map<string, string>();
  const start = planMd.search(/^## Deferred/m);
  if (start < 0) return out;
  const rest = planMd.slice(start + 3);
  const endRel = rest.search(/^## /m);
  const section = endRel < 0 ? rest : rest.slice(0, endRel);
  for (const line of section.split('\n')) {
    const m = /^\|\s*([A-Z]{3}-\d+(?:\.\d+)?)\s*\|\s*(.*?)\s*\|\s*$/.exec(line);
    if (m) out.set(m[1]!, m[2]!);
  }
  return out;
}

/** Why a criterion may have no test yet (docs/process.md § 5): checked by hand, a later issue, or a known bug. */
export const CRITERION_DEFERRAL = /^(?:By hand: \S|Later: #\d+\b|Bug #\d+:|In progress\b)/i;

/** Unit and integration tests cite criteria once their spec file numbers them; E2E journeys may keep bare IDs. */
export const citesCriteria = (testFile: string) => /^tests\/(?:unit|integration)\//.test(testFile);

export interface TraceResult {
  ok: boolean;
  errors: string[];
  matrix: Map<string, string[]>; // ID -> test file paths
  /** Criteria of the spec files that number them, in file order, with the test files that cite each. */
  criteria: { criterion: Criterion; files: string[]; deferred?: string }[];
}

export function evaluate(input: {
  requirementsMd: string;
  specs: { file: string; content: string }[];
  tests: { file: string; content: string }[];
  planMd: string;
  /** Phases whose IDs must be traced, or 'all' for every active ID in the file. Default: phase 1 only. */
  phases?: readonly number[] | 'all';
  /** Before merging: an "In progress" Deferred row is an error (CI and the deploy run this). */
  release?: boolean;
}): TraceResult {
  const errors: string[] = [];
  const traced =
    input.phases === 'all'
      ? activeRequirementIds(input.requirementsMd)
      : input.phases
        ? tracedIds(input.requirementsMd, input.phases)
        : phase1Ids(input.requirementsMd);
  const known = allRequirementIds(input.requirementsMd);
  const deferred = deferredIds(input.planMd);
  const specCovered = new Set(input.specs.flatMap((s) => specIds(s.content)));
  const matrix = new Map<string, string[]>(traced.map((id) => [id, []]));

  // Numbered criteria (docs/process.md § 5): the requirements of the spec files that number them are checked per
  // criterion. scripts/check-traceability.ts refuses a file that doesn't.
  const parsed = input.specs.map((s) => parseCriteria(s.file, s.content));
  const numbered = new Set(parsed.filter((p) => p.optedIn).flatMap((p) => p.requirements));
  const criteria = new Map<string, Criterion>();
  for (const p of parsed) {
    errors.push(...p.errors);
    for (const c of p.criteria) {
      const first = criteria.get(c.id);
      if (first)
        errors.push(`${c.file}:${c.line}: ${c.id} is already used (${first.file}:${first.line})`);
      else criteria.set(c.id, c);
    }
  }
  const criterionFiles = new Map<string, string[]>([...criteria.keys()].map((id) => [id, []]));

  for (const t of input.tests) {
    if (hasOnly(t.content)) errors.push(`${t.file}: uses .only (forbidden)`);
    if (hasSkippedDescribe(t.content))
      errors.push(
        `${t.file}: skips a whole describe block, whose tests would still count as coverage: skip its tests one by one`,
      );
    for (const ref of testTitleRefs(t.content)) {
      for (const id of ref.ids) {
        const requirement = requirementOf(id);
        if (!known.has(requirement)) {
          errors.push(
            `${t.file}: test "${ref.title.trim()}" names unknown requirement ${requirement}`,
          );
          continue;
        }
        if (id !== requirement && !criteria.has(id)) {
          errors.push(
            numbered.has(requirement)
              ? `${t.file}: test "${ref.title.trim()}" names unknown criterion ${id}`
              : `${t.file}: test "${ref.title.trim()}" names ${id}, but ${requirement}'s spec file doesn't number its criteria`,
          );
          continue;
        }
        if (id === requirement && numbered.has(id) && citesCriteria(t.file)) {
          errors.push(
            `${t.file}: test "${ref.title.trim()}" names ${id}: a unit or integration test cites its criteria (${id}.1, …), docs/process.md § 5`,
          );
          continue;
        }
        if (ref.skipped) continue;
        const files = matrix.get(requirement);
        if (files && !files.includes(t.file)) files.push(t.file);
        const cited = criterionFiles.get(id);
        if (cited && !cited.includes(t.file)) cited.push(t.file);
      }
    }
  }

  for (const [id, reason] of deferred) {
    const requirement = requirementOf(id);
    if (!reason.trim()) errors.push(`plan.md: deferred ${id} has no reason`);
    if (!known.has(requirement)) errors.push(`plan.md: deferred ${id} is not a requirement ID`);
    else if (id !== requirement && !criteria.has(id)) {
      errors.push(`plan.md: deferred ${id} is not a numbered criterion`);
    } else if (id !== requirement && !CRITERION_DEFERRAL.test(reason.trim())) {
      errors.push(
        `plan.md: deferred ${id} starts its reason with "By hand: <where>", "Later: #<issue>", "Bug #<issue>:" or, while its branch is built, "In progress (<branch>)" (docs/process.md § 5)`,
      );
    } else if (id === requirement && numbered.has(id) && !isInProgress(reason)) {
      errors.push(
        `plan.md: ${id} numbers its criteria: defer them one by one, not the whole requirement`,
      );
    }
    if (input.release && isInProgress(reason))
      errors.push(
        `plan.md: ${id} is still "${reason.trim()}": add its tests and remove the row before merging (docs/process.md § 5)`,
      );
  }

  const active = new Set(traced);
  for (const id of traced) {
    if (!specCovered.has(id)) errors.push(`${id}: no acceptance criteria in docs/specs/*.md`);
    if (numbered.has(id) && !deferred.has(id)) continue; // checked per criterion below
    if ((matrix.get(id) ?? []).length === 0 && !deferred.has(id)) {
      errors.push(
        `${id}: no test (title must start with "${id}:") and not deferred in docs/plan.md`,
      );
    }
  }
  for (const [id, c] of criteria) {
    if (!active.has(c.requirement) || deferred.has(c.requirement)) continue;
    if ((criterionFiles.get(id) ?? []).length === 0 && !deferred.has(id)) {
      errors.push(
        `${id}: no test (a test title must start with "${id}:") and not deferred in docs/plan.md`,
      );
    }
  }
  return {
    ok: errors.length === 0,
    errors,
    matrix,
    criteria: [...criteria.values()].map((criterion) => ({
      criterion,
      files: criterionFiles.get(criterion.id) ?? [],
      deferred: deferred.get(criterion.id),
    })),
  };
}
