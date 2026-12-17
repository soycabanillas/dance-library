// Whether a pull request may be merged (docs/process.md § 6 item 11, § 11): open, not a draft, CI green on its head,
// and an independent review (/dl-review) recorded for exactly that head. Pure rules plus a lookup that takes the
// GitHub call and the git history as parameters, so the guard in scripts/lib/guards.ts and scripts/check-pr-ready.ts
// share them and tests/unit/pr-ready.test.ts covers success, failure and timeout without the network.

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
 * The files that the branch's own commits changed between two commits (`git log --first-parent --no-merges
 * --name-only from..to`), so merges of main or of a stacked base don't count. Throws when `from` isn't in the
 * history of `to` or the history can't be read.
 */
export type ChangedFiles = (from: string, to: string) => string[];

export const REVIEW_HEADING = '## Independent review';

/** `gh pr view --json files` lists at most this many files; a longer list may hide code. */
export const GH_FILES_CAP = 100;

const HEADERS = { rules: '**Rules review**', bugs: '**Bug review**' } as const;
const MARKER =
  /^\s*<!--\s*dl-review:(rules|bugs):([0-9a-f]{7,40})\s*-->[ \t]*\r?\n[ \t]*(\*\*(?:Rules|Bug) review\*\*)/;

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

/** The text of the description's "Independent review" section, without HTML comments, or null when missing. */
export function reviewSection(body: string): string | null {
  const text = body.replace(/\r\n/g, '\n');
  const start = text.indexOf(`\n${REVIEW_HEADING}`);
  const at = text.startsWith(REVIEW_HEADING) ? 0 : start < 0 ? -1 : start + 1;
  if (at < 0) return null;
  const rest = text.slice(at + REVIEW_HEADING.length);
  const end = rest.search(/^## /m);
  return (end < 0 ? rest : rest.slice(0, end)).replace(/<!--[\s\S]*?-->/g, '').trim();
}

/** `Reviewed commit: <sha>` in the review section. */
export function reviewedCommit(section: string): string | null {
  return /^Reviewed commit:\s*`?([0-9a-f]{7,40})`?\s*$/im.exec(section)?.[1] ?? null;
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

/**
 * Whether a bug review covers `head`: one of its markers names the head, or names a commit after which the branch
 * changed only Markdown (docs/process.md § 6: a delta of docs needs the rules reviewer alone). Null when covered,
 * else the problem. Fails closed: history that can't be read means "not covered".
 */
function bugReviewGap(
  bugs: readonly string[],
  head: string,
  changed?: ChangedFiles,
): string | null {
  const short = head.slice(0, 7);
  if (bugs.length === 0)
    return 'The PR has code, but no bug review comment (/code-review) is on it.';
  if (bugs.some((s) => sameCommit(s, head))) return null;
  const latest = bugs[bugs.length - 1]!.slice(0, 7);
  if (!changed)
    return `The bug review is of ${latest}, not of the head ${short}: review the commits since (/dl-review).`;
  let firstCode: string | undefined;
  let error: string | undefined;
  for (const sha of [...bugs].reverse()) {
    try {
      const code = changed(sha, head).find((f) => !isMarkdown(f));
      if (code === undefined) return null;
      firstCode ??= `${sha.slice(0, 7)} (${code})`;
    } catch (e) {
      error ??= `${sha.slice(0, 7)}: ${(e instanceof Error ? e.message : String(e)).split('\n')[0]}`;
    }
  }
  return firstCode
    ? `Code changed since the bug review of ${firstCode}: review the commits since (/dl-review).`
    : `Couldn't tell what changed since the bug review (${error ?? latest}). Fetch and try again.`;
}

export function evaluateReadiness(pr: PrFacts, changed?: ChangedFiles): Readiness {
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

  const markers = reviewMarkers(pr.comments);
  if (!markers.rules.some((s) => sameCommit(s, head)))
    problems.push(`No rules review comment for ${short} on the PR (run /dl-review).`);
  if (!isDocsOnly(pr.files)) {
    const gap = bugReviewGap(markers.bugs, head, changed);
    if (gap) problems.push(gap);
  }

  return { ready: problems.length === 0, problems, number: pr.number, head };
}

// ---------------------------------------------------------------------------------------------------------------
// Asking GitHub

/** Runs `gh <args>` and returns its stdout. Throws on failure or timeout. */
export type GhRunner = (args: string[], timeoutMs: number) => string;

export const PR_FIELDS = 'number,state,isDraft,headRefOid,body,statusCheckRollup,comments,files';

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
    !(typeof p.body === 'string' || p.body === null || p.body === undefined)
  )
    throw new Error("GitHub answered without the PR's number, state, draft flag or head commit");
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
  };
}

/**
 * Asks GitHub about the PR (`selector` is what was given to `gh pr merge`: a number, URL or branch; null means the
 * current branch's PR) and evaluates it. Never throws: when GitHub can't be asked in time or answers something
 * unexpected, the PR is not ready, so the merge is refused (fail closed).
 */
export function lookupReadiness(
  run: GhRunner,
  selector: string | null,
  timeoutMs = 10_000,
  changed?: ChangedFiles,
): Readiness {
  try {
    const args = ['pr', 'view', ...(selector === null ? [] : [selector]), '--json', PR_FIELDS];
    return evaluateReadiness(parsePrJson(run(args, timeoutMs)), changed);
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

const MERGE_VALUE_OPTS = new Set([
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
]);

/** Reads the arguments of `gh pr merge <args>`, in the forms `--opt value`, `--opt=value` and `-Xvalue`. */
export function mergeArgs(args: readonly string[]): MergeArgs {
  const out: MergeArgs = { selector: null, matchHeadCommit: null, repo: null };
  const take = (name: string, value: string) => {
    if (name === '--match-head-commit') out.matchHeadCommit = value;
    if (name === '-R' || name === '--repo') out.repo = value;
  };
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    const eq = a.startsWith('--') ? a.indexOf('=') : -1;
    if (eq > 0 && MERGE_VALUE_OPTS.has(a.slice(0, eq))) take(a.slice(0, eq), a.slice(eq + 1));
    else if (MERGE_VALUE_OPTS.has(a)) take(a, args[++i] ?? '');
    else if (/^-[tbFAR]./.test(a)) take(a.slice(0, 2), a.slice(2));
    else if (a.startsWith('-')) continue;
    else out.selector ??= a;
  }
  return out;
}

/** The PR `gh pr merge <args>` names (see mergeArgs). */
export function mergeSelector(args: readonly string[]): string | null {
  return mergeArgs(args).selector;
}
