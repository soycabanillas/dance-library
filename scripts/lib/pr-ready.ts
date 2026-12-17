// Whether a pull request may be merged (docs/process.md § 6 item 11, § 11): open, not a draft, CI green on its head,
// and an independent review (/dl-review) recorded for exactly that head. Pure rules plus a lookup that takes the
// GitHub call as a parameter, so the guard in scripts/lib/guards.ts and scripts/check-pr-ready.ts share them and
// tests/unit/pr-ready.test.ts covers success, failure and timeout without the network.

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
}

export const REVIEW_HEADING = '## Independent review';

/** Hidden markers the reviewers put in their PR comments: `<!-- dl-review:rules:<sha> -->`, `…:bugs:<sha> -->`. */
export function reviewMarkers(comments: readonly string[]): { rules: string[]; bugs: string[] } {
  const rules: string[] = [];
  const bugs: string[] = [];
  for (const c of comments)
    for (const m of c.matchAll(/<!--\s*dl-review:(rules|bugs):([0-9a-f]{7,40})\s*-->/g))
      (m[1] === 'rules' ? rules : bugs).push(m[2]!);
  return { rules, bugs };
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

/** A PR that changes only Markdown (docs, skills' SKILL.md) gets the rules reviewer alone (docs/process.md § 6). */
export function isDocsOnly(files: readonly string[]): boolean {
  return files.length > 0 && files.every((f) => f.toLowerCase().endsWith('.md'));
}

const sameCommit = (short: string, full: string) =>
  short.length >= 7 && full.toLowerCase().startsWith(short.toLowerCase());

const GREEN = new Set(['SUCCESS', 'SKIPPED', 'NEUTRAL']);

export function evaluateReadiness(pr: PrFacts): Readiness {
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
  if (!isDocsOnly(pr.files) && markers.bugs.length === 0)
    problems.push('The PR has code, but no bug review comment (/code-review) is on it.');

  return { ready: problems.length === 0, problems, number: pr.number };
}

// ---------------------------------------------------------------------------------------------------------------
// Asking GitHub

/** Runs `gh <args>` and returns its stdout. Throws on failure or timeout. */
export type GhRunner = (args: string[], timeoutMs: number) => string;

export const PR_FIELDS = 'number,state,isDraft,headRefOid,body,statusCheckRollup,comments,files';

interface GhPr {
  number: number;
  state: string;
  isDraft: boolean;
  headRefOid: string;
  body: string | null;
  statusCheckRollup: {
    __typename?: string;
    name?: string | null;
    context?: string | null;
    status?: string | null;
    conclusion?: string | null;
    state?: string | null;
  }[];
  comments: { body: string }[];
  files: { path: string }[] | null;
}

/** Reads `gh pr view --json <PR_FIELDS>` output. */
export function parsePrJson(json: string): PrFacts {
  const p = JSON.parse(json) as GhPr;
  if (typeof p.number !== 'number' || typeof p.headRefOid !== 'string')
    throw new Error('GitHub answered without a PR number or head commit');
  return {
    number: p.number,
    state: p.state,
    isDraft: p.isDraft,
    headRefOid: p.headRefOid,
    body: p.body ?? '',
    checks: (p.statusCheckRollup ?? []).map((c) =>
      c.__typename === 'StatusContext' || (c.context && !c.name)
        ? { name: c.context ?? '?', status: null, conclusion: c.state ?? null }
        : { name: c.name ?? '?', status: c.status ?? null, conclusion: c.conclusion ?? null },
    ),
    comments: (p.comments ?? []).map((c) => c.body),
    files: (p.files ?? []).map((f) => f.path),
  };
}

/**
 * Asks GitHub about the PR (`selector` is what was given to `gh pr merge`: a number, URL or branch; null means the
 * current branch's PR) and evaluates it. Never throws: when GitHub can't be asked in time, the PR is not ready, so
 * the merge is refused (fail closed).
 */
export function lookupReadiness(
  run: GhRunner,
  selector: string | null,
  timeoutMs = 10_000,
): Readiness {
  let facts: PrFacts;
  try {
    const args = ['pr', 'view', ...(selector === null ? [] : [selector]), '--json', PR_FIELDS];
    facts = parsePrJson(run(args, timeoutMs));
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
  return evaluateReadiness(facts);
}

/** The PR `gh pr merge <args>` names: its first argument that is neither an option nor an option's value. */
export function mergeSelector(args: readonly string[]): string | null {
  const withValue = new Set([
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
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (withValue.has(a)) i++;
    else if (a.startsWith('-')) continue;
    else return a;
  }
  return null;
}
