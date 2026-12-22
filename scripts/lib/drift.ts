// The drift audit (`npm run audit:drift`, /dl-maintenance): where the guides, the specs and the code stopped matching
// without a check noticing. Pure; scripts/audit-drift.ts reads the repository and prints the report. Tests in
// tests/unit/drift.test.ts.
import { posix } from 'node:path';
import { specIds } from './traceability.ts';

/** Something a guide names: a file or folder of the repository, a link to one, an npm script or a skill. */
export interface Named {
  line: number;
  kind: 'file' | 'link' | 'script' | 'skill';
  name: string;
}

/** Guides that record a moment (the phases' diary, decisions, releases): what they name may be gone since. */
export const isRecord = (file: string) =>
  /^(?:docs\/(?:history|decisions)\/|CHANGELOG\.md$)/.test(file);

/** Names that look like a file of the repository and aren't one. */
export const NOT_FILES: Readonly<Record<string, string>> = {
  'docs/runbook-typo': 'an example of a branch name (docs/process.md § 3)',
  'Node.js': 'the program',
  '.claude/worktrees': "the sessions' worktrees, on this Mac only",
};

/** The files written by hand that are looked up by the end of their path (`adapters/process.ts`, `styles.css`). */
const CODE_FILE = /[\w*}>-]\.(?:tsx?|m?js|css|sh|sql|ya?ml|md)$/;

/** A heading, a list item and a table row are read by themselves: a stray backtick in one reaches no other. */
const HEADING = /^\s*#{1,6}\s/;
const ITEM_OR_ROW = /^\s*(?:[-*+]\s|\d+[.)]\s|\|)/;

/**
 * The files, npm scripts and skills a Markdown text names. A folder counts only inside code (`…` or a fenced block),
 * since "docs/tests" can be two words; done items of a checklist (`- [x]`) are a record, like the diary.
 */
export function namesIn(md: string): Named[] {
  const found: Named[] = [];
  const add = (line: number, kind: Named['kind'], name: string) => {
    if (!found.some((f) => f.line === line && f.kind === kind && f.name === name))
      found.push({ line, kind, name });
  };
  const words = (line: number, text: string, code: boolean) => {
    for (const word of text.split(/\s+/)) {
      const name = word
        .replace(/^['"(]+|['"),;:.]+$/g, '')
        // `x.ts#L3`, `x.ts:12`, `x.ts:12-20`, `x.ts:12:3` and `./x.ts` name x.ts.
        .replace(/#.*$/, '')
        .replace(/:\d+(?:[-–:]\d+)*$/, '')
        .replace(/^\.\//, '');
      if (!/^[\w@.*{},<>/-]+$/.test(name) || /^\.{0,2}\//.test(name)) continue;
      if (code || CODE_FILE.test(name)) add(line, 'file', name);
    }
  };
  const block = (start: number, text: string) => {
    const at = (index: number) => start + text.slice(0, index).split('\n').length - 1;
    for (const m of text.matchAll(/`([^`]+)`/g)) words(at(m.index), m[1]!, true);
    for (const m of text.matchAll(/\]\((?![a-z]+:|#)([^)#\s]+)/g)) add(at(m.index), 'link', m[1]!);
    text.split('\n').forEach((l, i) => words(start + i, l.replace(/`[^`]*`/g, ' '), false));
    commands(start, text);
  };
  const commands = (start: number, text: string) => {
    const at = (index: number) => start + text.slice(0, index).split('\n').length - 1;
    for (const m of text.matchAll(/\bnpm run\s+([a-z][\w:-]*)/g)) add(at(m.index), 'script', m[1]!);
    for (const m of text.matchAll(/(?<![\w/.-])\/(dl-[a-z0-9-]*[a-z0-9])/g))
      add(at(m.index), 'skill', m[1]!);
  };

  let fenced = false;
  let done = false;
  let paragraph: string[] = [];
  let start = 1;
  const flush = () => {
    if (paragraph.length) block(start, paragraph.join('\n'));
    paragraph = [];
  };
  md.split('\n').forEach((line, i) => {
    if (/^\s*```/.test(line)) {
      flush();
      fenced = !fenced;
      return;
    }
    if (fenced) {
      words(i + 1, line, true);
      commands(i + 1, line);
      return;
    }
    const starts = HEADING.test(line) || ITEM_OR_ROW.test(line);
    if (starts) flush();
    // A done item goes on in the indented lines below it.
    if (starts || !/^\s+\S/.test(line)) done = /^\s*[-*+] \[x\]/i.test(line);
    if (!line.trim() || done) return flush();
    if (!paragraph.length) start = i + 1;
    paragraph.push(line);
    if (HEADING.test(line)) flush();
  });
  flush();
  return found.sort((a, b) => a.line - b.line);
}

/** `src/*.ts`, `{a,b}.ts` and `<id>` as a pattern for the end of a path. */
function pathPattern(name: string): RegExp {
  const source = name
    .replace(/\/$/, '')
    .replace(/[.+?^$()|[\]\\]/g, '\\$&')
    .replace(/<[^>]*>/g, '[^/]+')
    .replace(/\{([^}]*)\}/g, (_m, list: string) => `(?:${list.split(',').join('|')})`)
    .replace(/\*\*\/?|\*/g, (m) => (m === '*' ? '[^/]*' : '.*'));
  return new RegExp(`(?:^|/)${source}$`);
}

export interface Repository {
  /** Every tracked file. */
  files: readonly string[];
  scripts: readonly string[];
  skills: readonly string[];
  /** Whether Git ignores a path: a file made on this Mac, so it's missing on purpose. */
  ignored: (path: string) => boolean;
}

/** What the guides name that the repository doesn't have, one line each. */
export function missingNames(
  guides: readonly { file: string; content: string }[],
  repo: Repository,
): string[] {
  const paths = new Set(repo.files);
  for (const f of repo.files)
    for (let i = f.lastIndexOf('/'); i > 0; i = f.lastIndexOf('/', i - 1)) paths.add(f.slice(0, i));
  const roots = new Set([...paths].filter((p) => !repo.files.includes(p) && !p.includes('/')));
  const all = [...paths];
  /** A link is followed from its guide's folder; a name may be the end of a path. */
  const leads = (guide: string, address: string) =>
    paths.has(posix.join(posix.dirname(guide), address).replace(/\/$/, ''));
  const exists = (name: string): boolean => {
    const plain = name.replace(/\/$/, '');
    const rooted = name.includes('/') && roots.has(name.split('/')[0]!);
    // Anything else is a word, or a file of the library, a phone or another program.
    if (!rooted && !CODE_FILE.test(name)) return true;
    // A name with a gap to fill in, such as `NNNN_name.sql`.
    if (/NNNN/.test(name)) return true;
    if (plain in NOT_FILES) return true;
    const pattern = pathPattern(name);
    return all.some((p) => pattern.test(p)) || repo.ignored(plain);
  };
  return guides
    .filter((g) => !isRecord(g.file))
    .flatMap((g) =>
      namesIn(g.content)
        .filter((n) => {
          if (n.kind === 'script') return !repo.scripts.includes(n.name);
          if (n.kind === 'skill') return !repo.skills.includes(n.name);
          if (n.kind === 'link') return !leads(g.file, n.name);
          return !exists(n.name);
        })
        .map((n) => {
          const name = {
            file: n.name,
            link: n.name,
            script: `npm run ${n.name}`,
            skill: `/${n.name}`,
          }[n.kind];
          return `${g.file}:${n.line} names ${name}, which doesn't exist`;
        }),
    );
}

/**
 * The npm scripts that CLAUDE.md's table of commands leaves out. One that a listed command runs is part of it
 * (`typecheck` in `check:fast`), and npm runs `prepare` itself.
 */
export function unlistedScripts(claudeMd: string, scripts: Record<string, string>): string[] {
  const table = claudeMd.split('\n').filter((l) => l.startsWith('|'));
  const run = (text: string) =>
    [...text.matchAll(/\bnpm (?:run ([\w:-]+)|(test|start)\b)/g)].map((m) => m[1] ?? m[2]!);
  const listed = new Set(['prepare']);
  const visit = (name: string) => {
    if (listed.has(name)) return;
    listed.add(name);
    run(scripts[name] ?? '').forEach(visit);
  };
  table.forEach((row) => run(row.split('|')[1] ?? '').forEach(visit));
  return Object.keys(scripts).filter((s) => !listed.has(s));
}

/** The skills a text (the user's guide) doesn't name. */
export const skillsNotIn = (text: string, skills: readonly string[]): string[] =>
  skills.filter((s) => !new RegExp(`/${s}(?![\\w-])`).test(text));

/** Pages without a picture on purpose (docs/testing.md › Screenshots). */
export const NO_PICTURE: Readonly<Record<string, string>> = {
  new: 'the Library page with another filter',
  offline: "this browser's storage and the service worker, which the screenshot browser blocks",
};

/**
 * The pages of the app's router (`case 'queue':` in App.tsx's `Page`; `case undefined:` is the library, '') that no
 * screenshot test opens (`path: '/#/queue'`). It doesn't see a page inside another, such as a collection or the clip
 * editor: those count with their first part.
 */
export function pagesWithoutPicture(appTsx: string, screensSpec: string): string[] {
  const page = /function Page\([\s\S]*?\n\}/.exec(appTsx)?.[0] ?? '';
  const routes = [...page.matchAll(/^\s*case (?:'([\w-]+)'|undefined):/gm)].map((m) => m[1] ?? '');
  const opened = new Set([...screensSpec.matchAll(/\/#\/([\w-]*)/g)].map((m) => m[1]!));
  return routes.filter((r) => !opened.has(r) && !(r in NO_PICTURE));
}

/** A file longer than this is worth a look when it keeps growing. Only reported. */
export const LONG_FILE = 500;

/** The long source files, longest first, with how much they grew (`before`: null when the file is new). */
export function longFiles(
  files: readonly { file: string; lines: number; before: number | null }[],
): string[] {
  return files
    .filter((f) => f.lines > LONG_FILE)
    .sort((a, b) => b.lines - a.lines)
    .map(({ file, lines, before }) => {
      const change = before === null ? 'new' : lines === before ? 'same' : signed(lines - before);
      return `${file}: ${lines} lines (${change})`;
    });
}
const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

/** A file that changed: the text to look for IDs in is what it holds now and the lines it lost. */
export interface Change {
  file: string;
  text: string;
  deleted?: boolean;
}

/** Each file of a patch (`git diff --no-renames`) with the lines it lost: code that's gone can be drift too. */
export function lostLines(patch: string): Map<string, string> {
  const lost = new Map<string, string>();
  for (const part of patch.split(/^diff --git /m).slice(1)) {
    const lines = part.split('\n');
    // "a/<file> b/<file>", the same file twice.
    const file = lines[0]!.slice(2, 2 + (lines[0]!.length - 5) / 2);
    const removed = lines.filter((l) => l.startsWith('-') && !l.startsWith('--- a/'));
    lost.set(file, removed.map((l) => l.slice(1)).join('\n'));
  }
  return lost;
}

/** When a spec was last compared with the code, and at which commit. */
export interface Compared {
  commit: string;
  at: string;
}

/** What drift-audit.json holds, by spec; null when the file is damaged. */
export function parseCompared(json: string): Record<string, Compared> | null {
  try {
    const all = Object.entries(JSON.parse(json) as Record<string, Partial<Compared> | null>);
    const good = all.every(
      ([, c]) => /^[0-9a-f]{40}$/.test(c?.commit ?? '') && !Number.isNaN(Date.parse(c?.at ?? '')),
    );
    return good ? (Object.fromEntries(all) as Record<string, Compared>) : null;
  } catch {
    return null;
  }
}

/** The source files that cite no ID, compared like a spec. */
export const NO_ID = 'no-id';
/** So many are compared at a time; the others wait for the next one. */
export const AT_ONCE = 5;

const PICTURE = /\.(?:png|svg|ico|jpg|webp)$/;

export interface Area {
  /** A spec file, or NO_ID. */
  name: string;
  compared: Compared | null;
  specChanged: boolean;
  files: string[];
}

/**
 * The specs to compare with the code: each one never compared, and each one that changed since, or whose IDs a source
 * file changed since then cites (or cited). Never compared first, then the ones compared longest ago, then the ones
 * that changed themselves and the ones with most files, so every spec gets its turn.
 */
export function dueAreas(
  specs: readonly { file: string; content: string }[],
  compared: Readonly<Record<string, Compared>>,
  changesSince: (commit: string | null) => readonly Change[],
): Area[] {
  const citing = (ids: readonly string[]) => (c: Change) =>
    ids.some((id) => new RegExp(`\\b${id}\\b`).test(c.text));
  const area = (name: string, wanted: (c: Change) => boolean): Area => {
    const last = compared[name] ?? null;
    const changes = changesSince(last?.commit ?? null);
    return {
      name,
      compared: last,
      specChanged: last !== null && changes.some((c) => c.file === name),
      files: changes
        .filter((c) => c.file.startsWith('src/') && !PICTURE.test(c.file) && wanted(c))
        .map((c) => (c.deleted ? `${c.file} (deleted)` : c.file)),
    };
  };
  const any = citing(specs.flatMap((s) => specIds(s.content)));
  return [
    ...specs.map((s) => area(s.file, citing(specIds(s.content)))),
    area(NO_ID, (c) => !any(c)),
  ]
    .filter((a) => a.files.length > 0 || a.specChanged || (!a.compared && a.name !== NO_ID))
    .sort(
      (a, b) =>
        (a.compared?.at ?? '').localeCompare(b.compared?.at ?? '') ||
        Number(b.specChanged) - Number(a.specChanged) ||
        b.files.length - a.files.length,
    );
}
