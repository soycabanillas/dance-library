// Acceptance criteria one by one (docs/process.md § 5 › Numbered criteria). Every spec file numbers each criterion
// under its requirement's heading (`ORG-4.1`), and tests cite those numbers. The file says so with the line
// `<!-- criteria -->`; one without it is refused (`unnumberedSpecs`). Pure parsing, so it can be unit-tested;
// scripts/lib/traceability.ts and scripts/check-traceability.ts use it.
//
// Under a `### ID — title` heading, every bullet is one of:
//   - a criterion: it starts with `ID.n` in backticks. Its sub-bullets are either all criteria themselves (each with
//     an ID) or all details of it (none with an ID);
//   - a note: it starts with `Note:`; the check ignores it and what's under it;
//   - a group label: no ID, and every sub-bullet is a criterion (or a note).
// Text that isn't a bullet can't stand inside a requirement's section. Bullets before the first `### ID` heading
// (definitions, decisions) are ignored.

export const CRITERIA_MARKER = '<!-- criteria -->';

/** `ORG-4.1`: a requirement ID, a dot and the criterion's number. */
export const CRITERION_ID = /^[A-Z]{3}-\d+\.[1-9]\d*$/;

export interface Criterion {
  id: string;
  /** The requirement it belongs to (`ORG-4`). */
  requirement: string;
  file: string;
  line: number;
  text: string;
}

export interface SpecCriteria {
  file: string;
  /** The file has the `<!-- criteria -->` line. */
  optedIn: boolean;
  /** Requirement IDs with a heading in the file. */
  requirements: string[];
  criteria: Criterion[];
  errors: string[];
}

interface Item {
  line: number;
  indent: number;
  text: string;
  children: Item[];
}

/** The file has the line that says it numbers its criteria. */
export function optedIn(md: string): boolean {
  return md.split('\n').some((l) => l.trim() === CRITERIA_MARKER);
}

/**
 * Every spec file numbers its criteria: an error for each one that has requirements and no `<!-- criteria -->` line.
 * Without the line nothing in the file is checked, so forgetting it would pass unnoticed.
 */
export function unnumberedSpecs(specs: readonly { file: string; content: string }[]): string[] {
  return specs
    .map((s) => parseCriteria(s.file, s.content))
    .filter((p) => !p.optedIn && p.requirements.length > 0)
    .map(
      (p) =>
        `${p.file}: has no ${CRITERIA_MARKER} line: every spec file numbers its acceptance criteria (docs/process.md § 5)`,
    );
}

/** The requirement a criterion ID belongs to: `ORG-4.1` → `ORG-4`. */
export const requirementOf = (id: string) => id.replace(/\.\d+$/, '');

/** Reads the criteria of a spec file. One without the `<!-- criteria -->` line gives its headings alone. */
export function parseCriteria(file: string, md: string): SpecCriteria {
  const result: SpecCriteria = {
    file,
    optedIn: optedIn(md),
    requirements: [],
    criteria: [],
    errors: [],
  };
  const sections: { requirement: string; line: number; level: number; items: Item[] }[] = [];
  let section: (typeof sections)[number] | undefined;
  let stack: Item[] = [];
  let last: Item | undefined;
  let fence = false;
  const lines = md.split('\n');
  const error = (line: number, message: string) =>
    result.errors.push(`${file}:${line}: ${message}`);

  lines.forEach((raw, i) => {
    const line = i + 1;
    if (/^\s*(```|~~~)/.test(raw)) fence = !fence;
    if (fence || /^\s*(```|~~~)/.test(raw)) return;
    const heading = /^(#{1,6})\s+(.*)$/.exec(raw);
    if (heading) {
      const id = /^([A-Z]{3}-\d+)\b/.exec(heading[2] ?? '')?.[1];
      const level = (heading[1] ?? '').length;
      if (!id && section && level > section.level && result.optedIn) {
        // A sub-heading would end the section and hide the bullets after it from the check.
        error(
          line,
          `a heading inside ${section.requirement}'s section: write it as a group label bullet, or give it a requirement ID`,
        );
        last = undefined;
        return;
      }
      section = id && level >= 2 ? { requirement: id, line, level, items: [] } : undefined;
      if (section) {
        sections.push(section);
        result.requirements.push(section.requirement);
      }
      stack = [];
      last = undefined;
      return;
    }
    if (!section || !raw.trim()) return;
    const bullet = /^([ \t]*)(?:[-*+]|\d+[.)])\s+(.*)$/.exec(raw);
    if (bullet?.[1]?.includes('\t') && result.optedIn) {
      // How deep a tab nests a bullet depends on the reader: the check would guess.
      error(line, 'a bullet indented with a tab: indent with spaces');
      last = undefined;
      return;
    }
    if (bullet) {
      const item: Item = {
        line,
        indent: (bullet[1] ?? '').length,
        text: bullet[2] ?? '',
        children: [],
      };
      while (stack.length && (stack.at(-1)?.indent ?? 0) >= item.indent) stack.pop();
      const parent = stack.at(-1);
      if (parent) parent.children.push(item);
      else section.items.push(item);
      stack.push(item);
      last = item;
    } else if (/^\s/.test(raw) && last) {
      last.text += ` ${raw.trim()}`;
    } else if (result.optedIn) {
      error(
        line,
        `text inside ${section.requirement}'s section that isn't a bullet: write it as a criterion, a Note: or a group label`,
      );
      last = undefined;
    }
  });
  if (!result.optedIn) return result;

  const idOf = (item: Item) => /^`([A-Z]{3}-\d+\.\d+)`/.exec(item.text)?.[1];
  const isNote = (item: Item) => /^Note:/.test(item.text);
  const plain = (text: string) =>
    text
      .replace(/^`[^`]*`/, '')
      .replace(/[*_`]/g, '')
      .replace(/[\s.,;:()–—-]+/g, ' ')
      .trim();

  /** Details may not hide an ID deeper down. */
  const noIdsBelow = (items: Item[]) => {
    for (const item of items) {
      const id = idOf(item);
      if (id)
        error(
          item.line,
          `${id} is under a bullet that has no ID of its own: number its parent, or make the parent a group label`,
        );
      noIdsBelow(item.children);
    }
  };

  const criterion = (item: Item, id: string, requirement: string) => {
    if (!CRITERION_ID.test(id)) {
      error(
        item.line,
        `${id} isn't a criterion ID: write ${requirement}.<number>, the number from 1`,
      );
    } else if (requirementOf(id) !== requirement) {
      error(
        item.line,
        `${id} is under ${requirement}'s heading: its ID starts with ${requirement}.`,
      );
    }
    const text = item.text.replace(/^`[^`]*`\s*/, '');
    if (!plain(text))
      error(
        item.line,
        `${id} has no text of its own: say what it checks, or make it a group label`,
      );
    result.criteria.push({ id, requirement, file, line: item.line, text });
    subBullets(item, requirement);
  };

  /** The sub-bullets of a criterion: all criteria, or all details. */
  const subBullets = (parent: Item, requirement: string) => {
    const counted = parent.children.filter((c) => !isNote(c));
    const numbered = counted.filter((c) => idOf(c));
    if (numbered.length === 0) return noIdsBelow(counted);
    if (numbered.length < counted.length) {
      error(
        parent.line,
        'its sub-bullets are all criteria or all details: give each an ID, or none',
      );
      return;
    }
    for (const c of counted) criterion(c, idOf(c) ?? '', requirement);
  };

  for (const s of sections) {
    const before = result.criteria.length;
    for (const item of s.items) {
      const id = idOf(item);
      if (id) criterion(item, id, s.requirement);
      else if (isNote(item)) continue;
      else {
        const counted = item.children.filter((c) => !isNote(c));
        if (counted.length === 0 || counted.some((c) => !idOf(c))) {
          error(
            item.line,
            'a bullet is a criterion (`ID.n`), a Note: or a group label (no ID, and every sub-bullet has one)',
          );
        } else {
          for (const c of counted) criterion(c, idOf(c) ?? '', s.requirement);
        }
      }
    }
    if (result.criteria.length === before)
      error(s.line, `${s.requirement} has no numbered criterion`);
  }
  return result;
}
