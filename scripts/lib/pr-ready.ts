// Whether a pull request may be merged (docs/process.md § 6 item 11, § 11): open, not a draft, CI green on its head,
// an independent review (/dl-review) recorded for exactly that head, what the review left named by its issues, and
// no issue that the merge would close.
// Pure rules plus a lookup that takes the GitHub call and the git history as parameters, so the guard in
// scripts/lib/guards.ts and scripts/check-pr-ready.ts share them and tests/unit/pr-ready.test.ts covers success,
// failure and timeout without the network.
import { readArgs, valueOptions } from './cli-args.ts';
import { releasedIssues } from './release.ts';

export interface PrCheck {
  /** Check run name or status context. */
  name: string;
  /** COMPLETED, IN_PROGRESS, QUEUED… (check runs); absent for status contexts. */
  status: string | null;
  /** SUCCESS, FAILURE, SKIPPED, NEUTRAL… (check runs) or SUCCESS, PENDING, FAILURE, ERROR (status contexts). */
  conclusion: string | null;
}

export interface PrFacts {
  number: number;
  state: string;
  isDraft: boolean;
  headRefOid: string;
  body: string;
  checks: PrCheck[];
  comments: string[];
  files: string[];
  /** The branch the PR merges into, and its tip. */
  base: BaseRef;
  /** The issues GitHub would close when the PR is merged: a closing word before them, or linked by hand. */
  closes?: number[];
}

export interface BaseRef {
  name: string;
  oid: string;
}

export interface Readiness {
  ready: boolean;
  /** What stops the merge, in plain words. Empty when ready. */
  problems: string[];
  /** The PR number, when GitHub answered. */
  number?: number;
  /** The PR's head commit (full id), when GitHub answered. The merge must name it with `--match-head-commit`. */
  head?: string;
}

/**
 * What the branch's own work changed, read from git (scripts/guards/gh-helpers.ts). Renames count as a deletion
 * and an addition, so code renamed to `.md` is still code. A merge counts with the files it changes, unless it is
 * a clean merge of commits already on `main` or on the PR's base. Each throws when it can't tell, so callers fail
 * closed.
 */
export interface History {
  /** Files changed from `from` (which must be in the history of `to`) to `to`. */
  changedSince(from: string, to: string, base: BaseRef): string[];
  /** Files changed since the branch left its base (`git merge-base <base> <to>`). */
  changedOnBranch(to: string, base: BaseRef): string[];
}

export const REVIEW_HEADING = '## Independent review';
export const LATER_HEADING = '## Left for later';

/** `gh pr view --json files` lists at most this many files; a longer list may hide code. */
export const GH_FILES_CAP = 100;

const HEADERS = { rules: '**Rules review**', bugs: '**Bug review**' } as const;
const MARKER =
  /^\s*<!--\s*dl-review:(rules|bugs):([0-9a-fA-F]{7,64})\s*-->[ \t]*\r?\n[ \t]*(\*\*(?:Rules|Bug) review\*\*)/;

/**
 * The reviewers' comments: each starts with a hidden marker, `<!-- dl-review:rules:<sha> -->` or
 * `<!-- dl-review:bugs:<sha> -->`, and the next line starts with `**Rules review**` or `**Bug review**`. A marker
 * anywhere else (a reply quoting one, a finding about the format) doesn't count. Oldest first, like the comments.
 */
export function reviewMarkers(comments: readonly string[]): { rules: string[]; bugs: string[] } {
  const found = { rules: [] as string[], bugs: [] as string[] };
  for (const c of comments) {
    const m = MARKER.exec(c);
    const kind = m?.[1] as 'rules' | 'bugs' | undefined;
    if (m && kind && m[3] === HEADERS[kind]) found[kind].push(m[2]!);
  }
  return found;
}

/**
 * `line` without its HTML comments; `open` says one from an earlier line is still open. Outside a comment, a `<!--`
 * inside a code span (`` `<!--` ``) is text; inside one, backticks are text, so it ends at the first `-->`.
 */
function stripComments(line: string, open: boolean): { text: string; open: boolean } {
  let text = '';
  let i = 0;
  for (;;) {
    if (open) {
      const end = line.indexOf('-->', i);
      if (end < 0) return { text, open: true };
      i = end + 3;
    }
    const rest = line.slice(i).replace(/(`+)(.+?)\1/g, (m) => ' '.repeat(m.length));
    const start = rest.indexOf('<!--');
    if (start < 0) return { text: text + line.slice(i), open: false };
    text += line.slice(i, i + start);
    i += start + 4;
    open = true;
  }
}

/**
 * The description's section under `heading` (a line that is exactly the heading), up to the next `## ` heading
 * outside a code block; null when missing. `text` is without HTML comments, its lines as they are indented; `raw`
 * is every line as written, comments included, which is what GitHub and the deploy read.
 */
function descriptionSection(body: string, heading: string): { text: string; raw: string } | null {
  // Code fences as CommonMark reads them: up to 3 spaces of indent; a backtick fence's info string has no
  // backtick; the closing fence has the same character, at least as many, and nothing after it. HTML comments
  // outside code are dropped first, so a heading or a `Reviewed commit:` line inside one doesn't count.
  let fence: string | null = null; // the fence that opened the code block we are in
  let comment = false; // inside an HTML comment that started on an earlier line
  let section: string[] | null = null;
  const written: string[] = [];
  for (const raw of body.replace(/\r\n/g, '\n').split('\n')) {
    let line = raw;
    if (fence === null) {
      ({ text: line, open: comment } = stripComments(raw, comment));
      if (line.trim() === '' && raw.trim() !== '') {
        if (section !== null) written.push(raw);
        continue; // all comment: no line at all
      }
    }
    const wasCode = fence !== null;
    if (fence === null) {
      const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (open && !(open[1]![0] === '`' && open[2]!.includes('`'))) fence = open[1]!;
    } else {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1];
      if (close && close[0] === fence[0] && close.length >= fence.length) fence = null;
    }
    if (!wasCode && fence === null) {
      if (section === null && line.trimEnd() === heading) {
        section = [];
        continue;
      }
      if (section !== null && line.startsWith('## ')) break;
    }
    if (section !== null) {
      section.push(line);
      written.push(raw);
    }
  }
  return section === null ? null : { text: section.join('\n'), raw: written.join('\n') };
}

/** The text of the description's "Independent review" section; null when missing. */
export function reviewSection(body: string): string | null {
  return descriptionSection(body, REVIEW_HEADING)?.text.trim() ?? null;
}

/** An issue's number as GitHub links it: `#12`, not the end of an address or the start of a colour. */
const ISSUE = /(?<![\w#/.-])#\d+(?!\w)/;

/** Leading tabs as the columns Markdown gives them: each reaches the next multiple of four. */
const untab = (line: string): string =>
  line.replace(/^[ \t]+/, (space) => {
    let column = 0;
    for (const c of space) column = c === '\t' ? column + 4 - (column % 4) : column + 1;
    return ' '.repeat(column);
  });

/**
 * The text as one line of prose: without fenced code blocks and code spans (a quoted `Later: #12` is not an
 * answer), without Markdown's marks, a link as its text.
 */
function prose(text: string): string {
  const lines: string[] = [];
  let fence: string | null = null;
  for (const line of text.split('\n')) {
    if (fence === null) {
      const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (open && !(open[1]![0] === '`' && open[2]!.includes('`'))) fence = open[1]!;
      else lines.push(line);
    } else {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1];
      if (close && close[0] === fence[0] && close.length >= fence.length) fence = null;
    }
  }
  return (
    lines
      .join('\n')
      // A code span: a run of backticks up to the next run of the same length, within one paragraph.
      .replace(/(?<!`)(`+)(?!`)(?:(?!\n[ \t]*\n)[^])*?(?<!`)\1(?!`)/g, ' ')
      .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
      .replace(/[*_]/g, '')
      .replace(/\s+/g, ' ')
  );
}

/**
 * The issues that the review section's `Later:` answers name, however they are marked, wrapped or joined
 * (`**Later:** #12`, `Later: #12, and #15`). `bare` is a `Later:` that names none, as written.
 */
function laterAnswers(review: string): { issues: string[]; bare: string | null } {
  const text = prose(review);
  const issues: string[] = [];
  let bare: string | null = null;
  for (const label of text.matchAll(/\blater ?: ?/gi)) {
    let rest = text.slice(label.index + label[0].length);
    let found = 0;
    for (;;) {
      const next = /^(?:issues? )?#(\d+)(?!\w) ?(?:[,;&] ?)?(?:and )?/i.exec(rest);
      if (next === null) break;
      issues.push(`#${next[1]}`);
      rest = rest.slice(next[0].length);
      found += 1;
    }
    if (found === 0) bare ??= `${label[0].trim()} ${rest.slice(0, 30).trim()}`.trim();
  }
  return { issues, bare };
}

/**
 * What a review leaves is in an issue (docs/process.md § 6 › What happens to the findings): the description's "Left
 * for later" section says "Nothing", or is a list whose every entry names one. An entry starts with a list marker at
 * the section's own indent (GitHub shows a list indented as a whole as a normal one). A line indented as far as the
 * entry's text, a sub-entry included, belongs to the entry above, as GitHub reads it; one indented less starts a
 * new entry or is refused, so a leftover can't sit in a sentence beside an entry.
 *
 * Every issue that the review section leaves a finding in (`Later: #12`) is named here, and a `Later:` that names
 * no issue is refused. These issues stay open, so the deploy must not close them: no line that it reads as
 * released (`releasedIssues` in scripts/lib/release.ts: `Issue: #12`) is in this section, comments included, nor
 * names one of them anywhere in the description. (What the merge itself would close, GitHub says:
 * `evaluateReadiness`.) Null when all is well, else the first problem. It reads the text only: it can't tell
 * whether the number is an issue, or an open one.
 */
export function leftForLaterProblem(body: string): string | null {
  const how = 'write "Nothing." or one list entry per issue, such as "- #12: what it holds"';
  const where = `the description's "${LATER_HEADING}" section`;
  const section = descriptionSection(body, LATER_HEADING);
  if (section === null) return `The description has no "${LATER_HEADING}" section: ${how}.`;
  if (releasedIssues(section.raw).length > 0)
    return `A line of ${where} starts with "Issue:", and the deploy would close that issue as released: ${how}.`;
  const text = section.text;
  if (text.trim() === '') return `${where[0]!.toUpperCase()}${where.slice(1)} is empty: ${how}.`;
  if (!/^nothing\.?$/i.test(text.trim())) {
    const written = text
      .split('\n')
      .filter((l) => l.trim() !== '')
      .map(untab);
    const indent = Math.min(...written.map((l) => /^ */.exec(l)![0].length));
    // `inside`: the column where an entry's text starts. Lines at least that far in are part of the entry.
    const items: { text: string; entry: boolean; inside: number }[] = [];
    for (const line of written.map((l) => l.slice(indent))) {
      const last = items[items.length - 1];
      if (last?.entry && /^ */.exec(line)![0].length >= last.inside) {
        last.text += ` ${line.trim()}`;
        continue;
      }
      const marker = /^( {0,3}(?:[-*+]|\d+[.)]))([ \t]+)/.exec(line);
      if (marker === null) items.push({ text: line.trim(), entry: false, inside: 0 });
      else {
        // Markdown: more than four spaces after the marker start a code block one space in.
        const inside = marker[1]!.length + (marker[2]!.length > 4 ? 1 : marker[2]!.length);
        items.push({ text: line.slice(marker[0].length).trim(), entry: true, inside });
      }
    }
    const bad = items.find((item) => !item.entry || !ISSUE.test(item.text));
    if (bad !== undefined) {
      const shown = bad.text.length > 60 ? `${bad.text.slice(0, 60)}…` : bad.text;
      return `"${shown}" in ${where} ${bad.entry ? 'names no issue' : "isn't a list entry"}: ${how}.`;
    }
  }
  const named = new Set([...text.matchAll(new RegExp(ISSUE, 'g'))].map((m) => m[0]));
  const answers = laterAnswers(descriptionSection(body, REVIEW_HEADING)?.text ?? '');
  if (answers.bare !== null)
    return `"${answers.bare}" in the review section names no issue: write "Later: #12" for a finding left in an issue, and put a quoted example in backticks.`;
  const unnamed = answers.issues.find((issue) => !named.has(issue));
  if (unnamed !== undefined)
    return `The review section leaves a finding in ${unnamed}, and ${where} doesn't name it: ${how}.`;
  const left = new Set([...named, ...answers.issues]);
  const released = releasedIssues(body.replace(/\r\n/g, '\n')).find((n) => left.has(`#${n}`));
  if (released !== undefined)
    return `#${released} is left for later, and an "Issue:" line of the description would have the deploy close it as released: leave what is left in an issue of its own.`;
  return null;
}

/** `Reviewed commit: <sha>` in the review section. */
export function reviewedCommit(section: string): string | null {
  return /^Reviewed commit:\s*`?([0-9a-fA-F]{7,64})`?\s*$/im.exec(section)?.[1] ?? null;
}

const isMarkdown = (f: string) => f.toLowerCase().endsWith('.md');

/**
 * A PR that changes only Markdown (docs, skills' SKILL.md) gets the rules reviewer alone (docs/process.md § 6). A
 * list as long as GitHub's cap counts as code, since the files past the cap are unknown.
 */
export function isDocsOnly(files: readonly string[]): boolean {
  return files.length > 0 && files.length < GH_FILES_CAP && files.every(isMarkdown);
}

const sameCommit = (short: string, full: string) =>
  short.length >= 7 && full.toLowerCase().startsWith(short.toLowerCase());

const GREEN = new Set(['SUCCESS', 'SKIPPED', 'NEUTRAL']);

const firstLine = (e: unknown) => (e instanceof Error ? e.message : String(e)).split('\n')[0]!;

/**
 * Whether the latest bug review covers `head`: it names the head, or a commit after which the branch's own work
 * changed only Markdown (docs/process.md § 6: a delta of docs needs the rules reviewer alone). Null when covered,
 * else the problem. Fails closed: history that can't be read means "not covered".
 */
function bugReviewGap(
  bugs: readonly string[],
  head: string,
  base: BaseRef,
  history?: History,
): string | null {
  const short = head.slice(0, 7);
  if (bugs.length === 0)
    return 'The PR has code, but no bug review comment (/code-review) is on it.';
  const latest = bugs[bugs.length - 1]!;
  if (sameCommit(latest, head)) return null;
  const at = latest.slice(0, 7);
  if (!history)
    return `The latest bug review is of ${at}, not of the head ${short}: review the commits since (/dl-review).`;
  try {
    const code = history.changedSince(latest, head, base).find((f) => !isMarkdown(f));
    if (code === undefined) return null;
    return `Code changed since the bug review of ${at} (${code}): review the commits since (/dl-review).`;
  } catch (e) {
    return `Couldn't tell what changed since the bug review of ${at} (${firstLine(e)}). Fetch and try again.`;
  }
}

/**
 * Whether the PR changes only Markdown: GitHub's file list says so, and, when the history is known, so does git
 * (GitHub lists a renamed file only under its new name). Returns the problem when git can't tell.
 */
function docsOnly(pr: PrFacts, history?: History): { docs: boolean; problem?: string } {
  if (!isDocsOnly(pr.files)) return { docs: false };
  if (!history) return { docs: true };
  try {
    return { docs: history.changedOnBranch(pr.headRefOid, pr.base).every(isMarkdown) };
  } catch (e) {
    return {
      docs: false,
      problem: `Couldn't confirm from git that the PR changes only Markdown (${firstLine(e)}). Fetch and try again.`,
    };
  }
}

export function evaluateReadiness(pr: PrFacts, history?: History): Readiness {
  const problems: string[] = [];
  const head = pr.headRefOid;
  const short = head.slice(0, 7);
  if (pr.state !== 'OPEN')
    problems.push(`PR #${pr.number} is ${pr.state.toLowerCase()}, not open.`);
  if (pr.isDraft) problems.push(`PR #${pr.number} is a draft.`);

  if (pr.checks.length === 0) problems.push(`No CI checks have run on ${short} yet.`);
  for (const c of pr.checks) {
    const done = c.status === null || c.status === 'COMPLETED';
    if (!done || c.conclusion === 'PENDING' || c.conclusion === null)
      problems.push(`CI check "${c.name}" hasn't finished on ${short}.`);
    else if (!GREEN.has(c.conclusion))
      problems.push(`CI check "${c.name}" is ${c.conclusion.toLowerCase()} on ${short}.`);
  }

  const section = reviewSection(pr.body);
  if (section === null)
    problems.push(`The description has no "${REVIEW_HEADING}" section (run /dl-review).`);
  else {
    const reviewed = reviewedCommit(section);
    if (reviewed === null)
      problems.push(`The "${REVIEW_HEADING}" section has no "Reviewed commit: <sha>" line.`);
    if (reviewed !== null && !sameCommit(reviewed, head))
      problems.push(
        `The review is of ${reviewed.slice(0, 7)}, but the PR's head is ${short}: review the commits since (/dl-review).`,
      );
  }

  // docs/process.md § 4: the deploy closes issues (an `Issue:` line), so one that the merge would close is a slip,
  // such as a closing word quoted before a number. GitHub says which, so no pattern here can miss a form of it.
  if (pr.closes?.length)
    problems.push(
      `Merging would close ${pr.closes.map((n) => `#${n}`).join(' and ')}: GitHub found a closing word such as "fixes" before the number in the description, or the issue is linked to the PR. Reword it, or unlink the issue; the deploy closes the issues of an "Issue:" line.`,
    );

  const later = leftForLaterProblem(pr.body);
  if (later) problems.push(later);

  const markers = reviewMarkers(pr.comments);
  if (!markers.rules.some((s) => sameCommit(s, head)))
    problems.push(`No rules review comment for ${short} on the PR (run /dl-review).`);
  const kind = docsOnly(pr, history);
  if (kind.problem) problems.push(kind.problem);
  else if (!kind.docs) {
    const gap = bugReviewGap(markers.bugs, head, pr.base, history);
    if (gap) problems.push(gap);
  }

  return { ready: problems.length === 0, problems, number: pr.number, head };
}

// ---------------------------------------------------------------------------------------------------------------
// Asking GitHub

/** Runs `gh <args>` and returns its stdout. Throws on failure or timeout. */
export type GhRunner = (args: string[], timeoutMs: number) => string;

export const PR_FIELDS =
  'number,state,isDraft,headRefOid,baseRefName,baseRefOid,body,statusCheckRollup,comments,files,closingIssuesReferences';

interface GhCheck {
  __typename?: string;
  name?: string | null;
  context?: string | null;
  status?: string | null;
  conclusion?: string | null;
  state?: string | null;
}

const isList = (v: unknown): v is unknown[] => Array.isArray(v);
const listOr = (v: unknown, what: string): unknown[] => {
  if (v === undefined || v === null) return [];
  if (!isList(v)) throw new Error(`GitHub answered with ${what} that isn't a list`);
  return v;
};
const textOf = (v: unknown, key: string): string => {
  const t = (v as Record<string, unknown> | null)?.[key];
  if (typeof t !== 'string') throw new Error(`GitHub answered with an entry without its ${key}`);
  return t;
};

/** Reads `gh pr view --json <PR_FIELDS>` output. Throws on anything it doesn't expect, so the lookup fails closed. */
export function parsePrJson(json: string): PrFacts {
  const p = JSON.parse(json) as Record<string, unknown> | null;
  if (
    typeof p !== 'object' ||
    p === null ||
    typeof p.number !== 'number' ||
    typeof p.headRefOid !== 'string' ||
    !/^[0-9a-f]{40,64}$/i.test(p.headRefOid) ||
    typeof p.state !== 'string' ||
    typeof p.isDraft !== 'boolean' ||
    typeof p.baseRefName !== 'string' ||
    typeof p.baseRefOid !== 'string' ||
    !/^[0-9a-f]{40,64}$/i.test(p.baseRefOid) ||
    !(typeof p.body === 'string' || p.body === null || p.body === undefined)
  )
    throw new Error(
      "GitHub answered without the PR's number, state, draft flag, head commit or base branch",
    );
  return {
    number: p.number,
    state: p.state,
    isDraft: p.isDraft,
    headRefOid: p.headRefOid,
    body: p.body ?? '',
    checks: listOr(p.statusCheckRollup, 'checks').map((raw) => {
      const c = (raw ?? {}) as GhCheck;
      return c.__typename === 'StatusContext' || (c.context && !c.name)
        ? { name: c.context ?? '?', status: null, conclusion: c.state ?? null }
        : { name: c.name ?? '?', status: c.status ?? null, conclusion: c.conclusion ?? null };
    }),
    comments: listOr(p.comments, 'comments').map((c) => textOf(c, 'body')),
    files: listOr(p.files, 'files').map((f) => textOf(f, 'path')),
    base: { name: p.baseRefName, oid: p.baseRefOid },
    closes: listOr(p.closingIssuesReferences, 'closing issues').map((c) => {
      const n = (c as Record<string, unknown> | null)?.number;
      if (typeof n !== 'number')
        throw new Error('GitHub answered with an entry without its number');
      return n;
    }),
  };
}

/**
 * Asks GitHub about the PR (`selector` is what was given to `gh pr merge`: a number or branch; null means the
 * current branch's PR) and evaluates it. Never throws: when GitHub can't be asked in time or answers something
 * unexpected, the PR is not ready, so the merge is refused (fail closed).
 */
export function lookupReadiness(
  run: GhRunner,
  selector: string | null,
  timeoutMs = 10_000,
  history?: History,
): Readiness {
  try {
    const args = ['pr', 'view', ...(selector === null ? [] : [selector]), '--json', PR_FIELDS];
    return evaluateReadiness(parsePrJson(run(args, timeoutMs)), history);
  } catch (e) {
    const err = e as { code?: string; signal?: string; message?: string; stderr?: unknown };
    const raw = err.stderr;
    const stderr = (
      typeof raw === 'string' ? raw : Buffer.isBuffer(raw) ? raw.toString('utf8') : ''
    )
      .split('\n')
      .find((l) => l.trim() !== '');
    const why =
      err.code === 'ETIMEDOUT' || err.signal === 'SIGTERM'
        ? `GitHub didn't answer within ${timeoutMs >= 1000 ? `${Math.round(timeoutMs / 1000)} s` : `${timeoutMs} ms`}`
        : (stderr ?? (err.message ?? String(e)).split('\n')[0]!).trim();
    return {
      ready: false,
      problems: [`Couldn't check the PR on GitHub (${why}). Try again; never merge unchecked.`],
    };
  }
}

export interface MergeArgs {
  /** The PR named: the first argument that is neither an option nor an option's value; null: the branch's PR. */
  selector: string | null;
  /** The value of `--match-head-commit`, if given. */
  matchHeadCommit: string | null;
  /** The value of `-R/--repo`, if given. */
  repo: string | null;
}

/** The options of `gh pr merge` that take a value (gh 2.x). */
export const MERGE_VALUE_OPTIONS = valueOptions(
  '-t',
  '--subject',
  '-b',
  '--body',
  '-F',
  '--body-file',
  '-A',
  '--author-email',
  '--match-head-commit',
  '-R',
  '--repo',
);

/** Reads the arguments of `gh pr merge <args>` as gh does (scripts/lib/cli-args.ts), clusters like `-sR` included. */
export function mergeArgs(args: readonly string[]): MergeArgs {
  const { positionals, options } = readArgs(args, MERGE_VALUE_OPTIONS);
  const last = (...names: string[]) =>
    options.filter((o) => names.includes(o.name)).pop()?.value ?? null;
  return {
    selector: positionals[0]?.value ?? null,
    matchHeadCommit: last('--match-head-commit'),
    repo: last('-R', '--repo'),
  };
}

/** The PR `gh pr merge <args>` names (see mergeArgs). */
export function mergeSelector(args: readonly string[]): string | null {
  return mergeArgs(args).selector;
}
