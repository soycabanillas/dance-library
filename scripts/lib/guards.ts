// Pure rules behind the guards (docs/process.md § 11): the Claude Code PreToolUse hook (scripts/guards/claude-hook.ts)
// and the git hooks in .githooks/ (scripts/guards/git-hook.ts). No I/O here: the callers pass what they read from git,
// so every rule is unit-tested (tests/unit/guards.test.ts).

import { posix } from 'node:path';
import { readArgs, valueOptions } from './cli-args.ts';
import { mergeArgs, type Readiness } from './pr-ready.ts';

export type Verdict =
  | { decision: 'allow' }
  | { decision: 'deny'; reason: string }
  | { decision: 'ask'; reason: string };

const ALLOW: Verdict = { decision: 'allow' };
const deny = (reason: string): Verdict => ({ decision: 'deny', reason });
const ask = (reason: string): Verdict => ({ decision: 'ask', reason });

export const MAIN = 'main';

/** Branches from the build phases. They stay local and are never pushed (docs/process.md § 3). */
export const NEVER_PUSH_BRANCHES: readonly string[] = [
  'claude/phase-2-collections-9aed43',
  'claude/ig-collections-sync-b3a25f',
  'claude/ig-sync-collector-slices',
  'claude/phase-3-phones-d33d56',
];

/** Files that never change once committed: migrations (append-only) and the version-1 backup fixture. */
export function isProtectedPath(repoPath: string): boolean {
  const p = repoPath.replace(/\\/g, '/').replace(/^\.\//, '');
  return (
    /^src\/server\/db\/migrations\/[^/]+\.sql$/.test(p) || p.startsWith('tests/fixtures/backup-v1/')
  );
}

export const PROTECTED_REASON =
  'Committed migrations and tests/fixtures/backup-v1 never change (docs/process.md § 9). Add a new migration ' +
  '(then npm run migrations:lock) or a new fixture instead.';

const NO_VERIFY =
  '--no-verify skips the git hooks that enforce docs/process.md. Fix what they report instead.';
const ON_MAIN =
  'Never commit on main: work on a branch in a worktree and merge through a PR (docs/process.md § 3).';
const PUSH_MAIN =
  'main changes only through a merged PR (docs/process.md § 3). Push your branch and open a PR.';
const FORCE = 'Force-pushing is never allowed (docs/process.md § 11). Add a new commit instead.';
const PRIVATE = 'The repository stays private (docs/process.md § 10).';
const MERGE_THROUGH_PR_MERGE =
  'Merge with `sh scripts/gh.sh pr merge <N> --squash --match-head-commit <head>`, so the readiness check runs (docs/process.md § 11).';
const MERGE_THROUGH_GH_SH =
  "Merge with `sh scripts/gh.sh pr merge …` from the repository's folder: that script runs as the owner of origin, always on this folder's repository, the one the readiness check reads (docs/process.md § 11).";
const GRAPHQL_UNSEEN =
  "Write the GraphQL query itself on the command line (`-f query='…'`), not from a file, stdin, a variable or `$(…)`, so the guard can see it is not a merge (docs/process.md § 11).";
const ALIAS_MERGE =
  "A gh alias the guard can't read (from stdin, a file or a variable), or one that merges, calls the API, runs a shell or stands for `gh pr`, would skip the readiness check on `gh pr merge` (docs/process.md § 11).";
const NOT_PR_MERGE =
  'Only `gh pr merge` merges: another `gh <name> merge` is an alias, which would skip the readiness check (docs/process.md § 11).';
const API_UNSEEN =
  'Write the endpoint of a `gh api` call that writes on the command line, not in a variable or `$(…)`, so the guard can see it is not a merge (docs/process.md § 11).';
const PROGRAM_UNSEEN =
  "The shell fills in the program this command runs (a variable or `$(…)`), so the guard can't check it: write the command itself (docs/process.md § 11).";
const MERGE_OTHER_REPO =
  "Merge only this repository's PRs, by number from its folder, without a URL, -R/--repo or GH_REPO, so the readiness check reads the PR that gets merged (docs/process.md § 11).";
const oldBranch = (b: string) =>
  `${b} is an old build-phase branch; it stays local (docs/process.md § 3).`;

// ---------------------------------------------------------------------------------------------------------------
// Shell parsing: enough for the commands Claude runs. The git hooks are the backstop for anything it misses.

/** Splits a command line into simple commands at `&&`, `||`, `;`, `|`, `&` and new lines, outside quotes. */
export function splitCommands(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"' && i + 1 < line.length) {
        cur += c + line[++i]!;
        continue;
      }
      cur += c;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      cur += c;
      continue;
    }
    if (c === '\\' && i + 1 < line.length) {
      cur += c + line[++i]!;
      continue;
    }
    if (c === '&' && (line[i + 1] === '>' || line[i - 1] === '>')) {
      cur += c; // &> and 2>&1 are redirections
      continue;
    }
    if (c === ';' || c === '\n' || c === '|' || c === '&') {
      out.push(cur);
      cur = '';
      if ((c === '|' || c === '&') && line[i + 1] === c) i++;
      continue;
    }
    cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

/** One word of a simple command: its text without quotes, and whether the shell fills in part of it. */
export interface ShellWord {
  text: string;
  /** `$NAME`, `${…}`, `$(…)` or backticks outside single quotes. */
  expands: boolean;
}

/** Splits one simple command into words, removing quotes. `$(…)` and backticks are kept as plain text. */
export function shellWords(cmd: string): ShellWord[] {
  const out: ShellWord[] = [];
  let cur = '';
  let has = false;
  let fills = false;
  let quote: '"' | "'" | null = null;
  const substitutes = (i: number) =>
    cmd[i] === '`' || (cmd[i] === '$' && /[A-Za-z_{(0-9@*#?!-]/.test(cmd[i + 1] ?? ''));
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i]!;
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"' && i + 1 < cmd.length) cur += cmd[++i]!;
      else {
        if (quote === '"' && substitutes(i)) fills = true;
        cur += c;
      }
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      has = true;
      continue;
    }
    if (c === '\\' && i + 1 < cmd.length) {
      cur += cmd[++i]!;
      has = true;
      continue;
    }
    if (/\s/.test(c)) {
      if (has) out.push({ text: cur, expands: fills });
      cur = '';
      has = false;
      fills = false;
      continue;
    }
    if (substitutes(i)) fills = true;
    cur += c;
    has = true;
  }
  if (has) out.push({ text: cur, expands: fills });
  return out;
}

/** Splits one simple command into words, removing quotes. `$(…)` and backticks are kept as plain text. */
export function words(cmd: string): string[] {
  return shellWords(cmd).map((w) => w.text);
}

const PREFIX_WORDS = new Set([
  'env',
  'command',
  'exec',
  'sudo',
  'time',
  'nohup',
  'builtin',
  '(',
  '{',
  // Shell keywords that a command may follow: `if gh …; then gh …; fi`, `while …; do gh …; done`.
  'if',
  'then',
  'else',
  'elif',
  'do',
  'while',
  'until',
  '!',
]);

/** What a simple command runs (see program). */
export interface Program {
  name: string;
  args: string[];
  /** For `gh.sh`: the script's path as written, to check it is `scripts/gh.sh` of the folder the command runs in. */
  ghSh?: string;
  /** For `sh -c '…'`, `bash -ec '…'` or `eval …`: the command string the shell runs, checked like any command. */
  script?: string;
}

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);
/** A shell's long options that take a value (`bash --rcfile <file>`). */
const SHELL_LONG_VALUE_OPTS = new Set(['--rcfile', '--init-file']);

/**
 * The program a simple command runs, after `VAR=value`, `env`, `sudo`, `if`, `do` and the like. A shell's own
 * options are skipped (`bash -euo pipefail scripts/gh.sh …` runs `gh.sh`); `sh -c '…'` and `eval …` hand back the
 * command string to check; `sh scripts/gh.sh`, `. scripts/gh.sh` and `source scripts/gh.sh` → `gh`.
 */
export function program(w: string[]): Program | null {
  let i = 0;
  while (i < w.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w[i]!) || PREFIX_WORDS.has(w[i]!))) i++;
  const v = w.slice(i);
  if (v.length === 0) return null;
  let first = v[0]!.replace(/^\(+/, '');
  let args = v.slice(1);
  if (first === 'eval') return { name: 'eval', args, script: args.join(' ') };
  if ((first === '.' || first === 'source') && args[0] !== undefined) {
    first = args[0];
    args = args.slice(1);
  } else if (SHELLS.has(first.split('/').pop()!)) {
    let j = 0;
    let runsString = false;
    while (j < args.length && /^[-+]/.test(args[j]!)) {
      const o = args[j]!;
      j++;
      if (o === '--' || o === '-') break;
      if (o.startsWith('--')) {
        if (SHELL_LONG_VALUE_OPTS.has(o)) j++;
        continue;
      }
      // A cluster such as `-euo pipefail` or `-co pipefail`: each o or O takes the next word as its value.
      if (o[0] === '-' && o.includes('c')) runsString = true;
      j += (o.slice(1).match(/[oO]/g) ?? []).length;
    }
    if (runsString) return { name: first, args, script: args[j] ?? '' };
    if (args[j] !== undefined) {
      first = args[j]!;
      args = args.slice(j + 1);
    }
  }
  const base = first.split('/').pop()!;
  return base === 'gh.sh' ? { name: 'gh', args, ghSh: first } : { name: base, args };
}

/** Whether the shell would substitute something in `part`: `$NAME`, `${…}`, `$(…)` or backticks, outside single quotes. */
export function expands(part: string): boolean {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < part.length; i++) {
    const c = part[i]!;
    if (quote === "'") {
      if (c === "'") quote = null;
      continue;
    }
    if (c === '\\') {
      i++;
      continue;
    }
    if (c === quote) quote = null;
    else if (!quote && (c === '"' || c === "'")) quote = c;
    else if (c === '`') return true;
    else if (c === '$' && /[A-Za-z_{(0-9@*#?!-]/.test(part[i + 1] ?? '')) return true;
  }
  return false;
}

/** The commands inside `$(…)` and backticks of `part`, outside single quotes, so they are checked too. */
export function substitutions(part: string): string[] {
  const out: string[] = [];
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < part.length; i++) {
    const c = part[i]!;
    if (quote === "'") {
      if (c === "'") quote = null;
      continue;
    }
    if (c === '\\') {
      i++;
      continue;
    }
    if (c === '"') quote = quote === '"' ? null : '"';
    else if (c === "'" && !quote) quote = "'";
    else if (c === '`') {
      const end = part.indexOf('`', i + 1);
      out.push(part.slice(i + 1, end < 0 ? part.length : end));
      i = end < 0 ? part.length : end;
    } else if (c === '$' && part[i + 1] === '(' && part[i + 2] !== '(') {
      let depth = 1;
      let j = i + 2;
      for (; j < part.length && depth > 0; j++) {
        if (part[j] === '(') depth++;
        else if (part[j] === ')') depth--;
      }
      out.push(part.slice(i + 2, depth === 0 ? j - 1 : j));
      i = j - 1;
    }
  }
  return out;
}

export interface GitCall {
  /** Folder given with `-C`, if any. */
  dir: string | null;
  /** `-c key=value` given before the subcommand. */
  configs: string[];
  sub: string;
  args: string[];
}

/** Reads `git [-C dir] [-c k=v] [--opt] <sub> args…`. */
export function gitCall(args: string[]): GitCall | null {
  const configs: string[] = [];
  let dir: string | null = null;
  let i = 0;
  while (i < args.length) {
    const t = args[i]!;
    if (t === '-C') {
      dir = dir === null ? (args[i + 1] ?? null) : posix.join(dir, args[i + 1] ?? '');
      i += 2;
    } else if (t === '-c') {
      configs.push(args[i + 1] ?? '');
      i += 2;
    } else if (
      t === '--git-dir' ||
      t === '--work-tree' ||
      t === '--namespace' ||
      t === '--config-env'
    )
      i += 2;
    else if (t.startsWith('--config-env=')) {
      configs.push(t.slice('--config-env='.length));
      i += 1;
    } else if (t.startsWith('-')) i += 1;
    else break;
  }
  if (i >= args.length) return null;
  return { dir, configs, sub: args[i]!, args: args.slice(i + 1) };
}

/** True when a short-option cluster such as `-nm` has `letter` before any option that takes a value. */
function clusterHas(arg: string, letter: string, takesValue: string): boolean {
  if (!/^-[A-Za-z]/.test(arg) || arg.startsWith('--')) return false;
  for (const ch of arg.slice(1)) {
    if (ch === letter) return true;
    if (takesValue.includes(ch)) return false;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------------------------
// Claude Code: Bash commands

export interface BashContext {
  /** Folder the command starts in. */
  cwd: string;
  /** Home folder, for `cd ~`. */
  home: string;
  /** Current branch of the repository at `dir`; null for a detached HEAD or outside a repository. */
  branchAt: (dir: string) => string | null;
  /** Whether `origin` of the repository at `dir` has a `main` branch yet. Asked only for a push to `main`. */
  remoteHasMain: (dir: string) => boolean;
  /**
   * Whether the PR that `gh pr merge` names (null: the PR of the branch checked out at `dir`) may be merged: CI
   * green and an independent review of its head (scripts/lib/pr-ready.ts). Asked only for `gh pr merge`. It must
   * not throw, and answers "not ready" when GitHub can't be asked in time, so the merge is refused (fail closed).
   */
  prReady: (dir: string, selector: string | null) => Readiness;
  /**
   * Set by checkBash for the command string of `sh -c "…"` or `eval …` when the outer shell fills in part of it:
   * then any word of it may come from a variable or `$(…)`.
   */
  outerExpands?: boolean;
}

const isMainRef = (r: string) => r === MAIN || r === `refs/heads/${MAIN}`;
const isTagRef = (r: string) => r.startsWith('refs/tags/') || /^v\d+\.\d+\.\d+$/.test(r);
const shortBranch = (r: string) => r.replace(/^refs\/heads\//, '');

const PUSH_VALUE_OPTS = new Set(['-o', '--push-option', '--repo', '--receive-pack', '--exec']);

function checkGitPush(
  args: string[],
  branch: string | null,
  remoteHasMain: () => boolean,
): Verdict {
  const opts: string[] = [];
  const pos: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (PUSH_VALUE_OPTS.has(a)) i++;
    else if (a.startsWith('-')) opts.push(a);
    else pos.push(a);
  }
  if (opts.includes('--no-verify')) return deny(NO_VERIFY);
  const refspecs = pos.slice(1);
  const forced =
    opts.some(
      (o) =>
        o === '--force' ||
        o.startsWith('--force-') ||
        o.startsWith('--force=') ||
        clusterHas(o, 'f', 'o'),
    ) || refspecs.some((r) => r.startsWith('+'));
  if (forced) return deny(FORCE);
  if (opts.some((o) => o === '--mirror' || o === '--all' || o === '--branches' || o === '--prune'))
    return deny(
      'Push one branch or tag at a time: --all, --mirror and --prune would publish or delete other branches.',
    );
  const deleting = opts.includes('--delete') || opts.some((o) => clusterHas(o, 'd', 'o'));
  const toMain = () => (remoteHasMain() ? deny(PUSH_MAIN) : ALLOW); // the very first push of main is allowed

  for (const spec of refspecs) {
    const colon = spec.indexOf(':');
    const src = colon < 0 ? spec : spec.slice(0, colon);
    let dst = colon < 0 ? spec : spec.slice(colon + 1);
    if (dst === 'HEAD' && branch) dst = branch;
    if (deleting || src === '') {
      if (isMainRef(dst) || isTagRef(dst))
        return deny(
          `Deleting ${dst} on GitHub is never allowed: main and release tags are permanent.`,
        );
      continue;
    }
    if (NEVER_PUSH_BRANCHES.includes(shortBranch(dst))) return deny(oldBranch(shortBranch(dst)));
    if (isMainRef(dst)) {
      const v = toMain();
      if (v.decision !== 'allow') return v;
    }
  }
  if (refspecs.length === 0 && branch !== null) {
    if (NEVER_PUSH_BRANCHES.includes(branch)) return deny(oldBranch(branch));
    if (branch === MAIN) return toMain();
  }
  return ALLOW;
}

/** `git commit -n` (short for --no-verify), also inside a cluster such as `-anm`, but not as an option's value. */
function commitSkipsHooks(args: string[]): boolean {
  const longWithValue = [
    '--message',
    '--file',
    '--author',
    '--date',
    '--template',
    '--reuse-message',
    '--reedit-message',
    '--fixup',
    '--squash',
    '--trailer',
    '--cleanup',
    '--pathspec-from-file',
  ];
  const shortWithValue = 'mFcCt';
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--') return false;
    if (longWithValue.includes(a)) i++;
    else if (/^-[A-Za-z]/.test(a)) {
      if (clusterHas(a, 'n', shortWithValue)) return true;
      if (
        shortWithValue.includes(a[a.length - 1]!) &&
        !a
          .slice(1, -1)
          .split('')
          .some((c) => shortWithValue.includes(c))
      )
        i++;
    }
  }
  return false;
}

function checkGit(call: GitCall, branch: string | null, remoteHasMain: () => boolean): Verdict {
  if (call.configs.some((c) => c.toLowerCase().startsWith('core.hookspath')))
    return deny('Changing core.hooksPath turns off the git hooks (docs/process.md § 11).');
  const { sub, args } = call;
  if (sub === 'config') {
    const i = args.findIndex((a) => a.toLowerCase() === 'core.hookspath');
    if (i >= 0) {
      const value = args[i + 1];
      const removing = args.some((a) => a.startsWith('--unset') || a === '--remove-section');
      if (removing || (value !== undefined && value !== '.githooks'))
        return deny(
          'core.hooksPath must stay .githooks, so the git hooks run (docs/process.md § 11).',
        );
    }
    return ALLOW;
  }
  if (args.includes('--no-verify') || (sub === 'commit' && commitSkipsHooks(args)))
    return deny(NO_VERIFY);
  if (sub === 'push') return checkGitPush(args, branch, remoteHasMain);
  if (branch === MAIN) {
    if (['commit', 'cherry-pick', 'am', 'rebase'].includes(sub)) return deny(ON_MAIN);
    if (sub === 'merge' && !args.includes('--ff-only') && !args.includes('--abort'))
      return deny(
        'On main only `git merge --ff-only` (or `git pull --ff-only`) is allowed: merges go through a PR.',
      );
    if (sub === 'pull' && !args.includes('--ff-only'))
      return deny('On main use `git pull --ff-only`, so nothing is ever merged locally.');
    if (sub === 'revert' && !args.includes('--no-commit') && !args.includes('-n'))
      return deny(ON_MAIN);
  }
  if (['rm', 'mv', 'checkout', 'restore'].includes(sub) && args.some(isProtectedPath))
    return deny(PROTECTED_REASON);
  return ALLOW;
}

/** The options of `gh api` that take a value (gh 2.x). */
const API_VALUE_OPTIONS = valueOptions(
  '-X',
  '--method',
  '-f',
  '--raw-field',
  '-F',
  '--field',
  '-H',
  '--header',
  '--input',
  '-q',
  '--jq',
  '-t',
  '--template',
  '--hostname',
  '--cache',
  '-p',
  '--preview',
);
const API_DATA = new Set(['-f', '--raw-field', '-F', '--field', '--input']);

/**
 * Whether `gh api <args>` merges a PR, or could without the guard seeing it. `fills` says whether the shell fills
 * in part of a word (a variable, `$(…)`). Null when it doesn't merge.
 */
function apiMerge(args: readonly string[], fills: (word: string) => boolean): string | null {
  const { positionals, options } = readArgs(args, API_VALUE_OPTIONS);
  const endpoint = positionals[0] ?? null;
  const filled = (value: string) => args.some((a) => fills(a) && a.endsWith(value));
  if (endpoint?.value === 'graphql') {
    if (args.some((a) => /\b(mergePullRequest|enablePullRequestAutoMerge)\b/.test(a)))
      return MERGE_THROUGH_PR_MERGE;
    const queries = options.filter(
      (o) => API_DATA.has(o.name) && o.name !== '--input' && /^query=/.test(o.value ?? ''),
    );
    const unseen =
      options.some((o) => o.name === '--input') ||
      queries.some((o) => (o.name === '-F' || o.name === '--field') && /^query=@/.test(o.value!)) ||
      queries.some((o) => filled(o.value!)) ||
      // No query the guard can read: one may come from a field the shell fills in (`-f "$Q"`).
      (queries.length === 0 && options.some((o) => API_DATA.has(o.name) && filled(o.value ?? '')));
    return unseen ? GRAPHQL_UNSEEN : null;
  }
  const method =
    options
      .filter((o) => o.name === '-X' || o.name === '--method')
      .pop()
      ?.value?.toUpperCase() ?? (options.some((o) => API_DATA.has(o.name)) ? 'POST' : 'GET');
  const writes = method !== 'GET' && method !== 'HEAD';
  // Extra words the shell fills in may split into options (`gh api <endpoint> $FLAGS`).
  const extra = positionals.slice(1).some((p) => fills(args[p.index]!));
  if (endpoint === null || !(writes || extra)) return null;
  if (/(^|\/)pulls\/[^/]+\/merge\/?(\?.*)?$/.test(endpoint.value)) return MERGE_THROUGH_PR_MERGE;
  return fills(args[endpoint.index]!) ? API_UNSEEN : null;
}

const isRepoOption = valueOptions('-R', '--repo');

function checkGh(
  args: string[],
  prReady: (selector: string | null) => Readiness,
  how: { viaGhSh: boolean; setsRepo: boolean; fills: (word: string) => boolean },
): Verdict {
  // gh's own options may come before the subcommand (`gh pr -R o/r merge 3`): find the words that name it.
  const lead = readArgs(args, isRepoOption);
  const [g, a] = lead.positionals;
  const group = g?.value;
  const action = a?.value;
  const rest = args.slice((a ?? g)?.index === undefined ? args.length : (a ?? g)!.index + 1);
  const makesPublic = rest.some(
    (x, i) =>
      x === '--public' ||
      x === '--visibility=public' ||
      (x === '--visibility' && rest[i + 1] === 'public'),
  );
  if (group === 'repo' && (action === 'create' || action === 'edit') && makesPublic)
    return deny(PRIVATE);
  if (group === 'repo' && action === 'delete')
    return deny('Deleting the repository is never done from Claude Code.');
  if (group === 'api' && args.some((x) => /\bprivate=false\b|\bvisibility=public\b/.test(x)))
    return deny(PRIVATE);
  if (group === 'api') {
    const why = apiMerge(args.slice(g!.index + 1), how.fills);
    if (why) return deny(why);
  }
  if (group === 'alias' && action === 'import') return deny(ALIAS_MERGE);
  if (group === 'alias' && action === 'set') {
    const set = readArgs(rest, () => false);
    const expansion = set.positionals[1];
    const text = expansion?.value ?? '-'; // without one, gh reads it from stdin
    const runsShell = set.options.some((o) => o.name === '-s' || o.name === '--shell');
    const stands = readArgs(words(text), isRepoOption).positionals; // `pr` alone: `gh <alias> merge`
    if (
      runsShell ||
      text === '-' ||
      (expansion !== undefined && how.fills(rest[expansion.index]!)) ||
      /^!|\bmerge\b|\bapi\b/.test(text) ||
      (stands[0]?.value === 'pr' && stands.length < 2)
    )
      return deny(ALIAS_MERGE);
  }
  if (action === 'merge' && group !== 'pr') return deny(NOT_PR_MERGE);
  if (group === 'pr' && action === 'merge') {
    const m = mergeArgs(rest);
    const repoBefore = readArgs(args.slice(0, a!.index), isRepoOption).options.some((o) =>
      isRepoOption(o.name),
    );
    // A URL may name another repository's PR: merge by number (or branch), which is always this folder's.
    const url = m.selector !== null && /^[a-z][a-z0-9+.-]*:\/\//i.test(m.selector);
    if (m.repo !== null || repoBefore || how.setsRepo || url) return deny(MERGE_OTHER_REPO);
    if (!how.viaGhSh) return deny(MERGE_THROUGH_GH_SH);
    const r = prReady(m.selector);
    const pr = r.number ? `PR #${r.number}` : 'The PR';
    if (!r.ready)
      return deny(
        `${pr} can't be merged yet (docs/process.md § 6, item 11): ${r.problems.join(' ')}`,
      );
    if (!r.head || m.matchHeadCommit?.toLowerCase() !== r.head.toLowerCase())
      return deny(
        `${pr} was checked at ${r.head ?? 'an unknown head'}; merge exactly that commit with \`--match-head-commit ${r.head ?? '<full sha>'}\`` +
          (m.matchHeadCommit ? ` (the command names ${m.matchHeadCommit})` : '') +
          ', so nothing pushed after the check can be merged (docs/process.md § 11).',
      );
    return ask(
      'Merging needs the user\'s explicit "merge" in this chat (docs/process.md § 1). Approve only if they said it.',
    );
  }
  return ALLOW;
}

const WRITERS = new Set(['rm', 'mv', 'tee', 'truncate', 'ln', 'unlink', 'shred', 'touch']);
const REDIRECT_TO_PROTECTED =
  />{1,2}\|?\s*["']?(?:\.\/)?(?:src\/server\/db\/migrations\/[^\s"']+\.sql|tests\/fixtures\/backup-v1\/)/;

function writesProtected(name: string, args: string[], raw: string): boolean {
  if (REDIRECT_TO_PROTECTED.test(raw)) return true;
  const targets = args.filter((a) => !a.startsWith('-'));
  if (!targets.some(isProtectedPath)) return false;
  if (name === 'cp' || name === 'install' || name === 'rsync')
    return isProtectedPath(targets[targets.length - 1] ?? '');
  if (WRITERS.has(name)) return true;
  if (['sed', 'perl', 'ruby'].includes(name) && args.some((a) => /^-[a-zA-Z]*i/.test(a)))
    return true;
  return false;
}

function resolveDir(cwd: string, home: string, to: string): string {
  if (to === '~' || to.startsWith('~/')) to = home + to.slice(1);
  return posix.resolve(cwd, to);
}

/** The verdict for one Bash tool call: the strictest verdict of its simple commands. */
export function checkBash(command: string, ctx: BashContext): Verdict {
  let result: Verdict = ALLOW;
  let cwd = ctx.cwd;
  const outer = ctx.outerExpands === true;
  for (const part of splitCommands(command)) {
    for (const sub of substitutions(part)) {
      const v = checkBash(sub, { ...ctx, cwd, outerExpands: false });
      if (v.decision === 'deny') return v;
      if (v.decision === 'ask') result = v;
    }
    const ws = shellWords(part);
    const p = program(ws.map((w) => w.text));
    if (!p) continue;
    if (/[$`]/.test(p.name)) return deny(PROGRAM_UNSEEN);
    if (p.name === 'cd' || p.name === 'pushd') {
      const to = p.args.find((a) => !a.startsWith('-'));
      cwd = to === undefined ? ctx.home : resolveDir(cwd, ctx.home, to);
      continue;
    }
    let v: Verdict = ALLOW;
    if (p.name === 'git') {
      const call = gitCall(p.args);
      if (call) {
        const dir = call.dir === null ? cwd : resolveDir(cwd, ctx.home, call.dir);
        v = checkGit(call, ctx.branchAt(dir), () => ctx.remoteHasMain(dir));
      }
    } else if (p.script !== undefined) {
      v = checkBash(p.script, { ...ctx, cwd, outerExpands: outer || expands(part) });
    } else if (p.name === 'gh') {
      const dir = cwd;
      const own = resolveDir(cwd, ctx.home, 'scripts/gh.sh');
      const filled = new Set(ws.filter((w) => w.expands).map((w) => w.text));
      v = checkGh(p.args, (selector) => ctx.prReady(dir, selector), {
        viaGhSh: p.ghSh !== undefined && resolveDir(cwd, ctx.home, p.ghSh) === own,
        setsRepo: /\bGH_REPO=/.test(command),
        fills: (word) => outer || filled.has(word),
      });
    }
    if (v.decision === 'allow' && writesProtected(p.name, p.args, part)) v = deny(PROTECTED_REASON);
    if (v.decision === 'deny') return v;
    if (v.decision === 'ask') result = v;
  }
  return result;
}

/**
 * The verdict for Edit, Write, MultiEdit or NotebookEdit of `repoPath` (relative to its repository, or null).
 * `isOnMain` says whether the file exists on `main`: a migration added on a feature branch may still be fixed
 * before it is merged; once on `main` it never changes.
 */
export function checkFileEdit(repoPath: string | null, isOnMain: (p: string) => boolean): Verdict {
  if (repoPath === null) return ALLOW;
  if (isProtectedPath(repoPath) && isOnMain(repoPath)) return deny(PROTECTED_REASON);
  return ALLOW;
}

// ---------------------------------------------------------------------------------------------------------------
// Git hooks

export interface StagedChange {
  /** A, M, D, R, C or T, as `git diff --cached --name-status` prints it (without a rename score). */
  status: string;
  path: string;
  /** For renames and copies: the old path. */
  from?: string;
}

/**
 * pre-commit: what refuses a commit before the fast checks run. A protected file may change only while it is not
 * yet on `main` (`isOnMain`), like a migration added earlier on the same feature branch.
 */
export function checkCommit(input: {
  branch: string | null;
  staged: StagedChange[];
  isOnMain: (p: string) => boolean;
}): string[] {
  const errors: string[] = [];
  if (input.branch === MAIN) errors.push(ON_MAIN);
  for (const c of input.staged) {
    const old =
      c.status === 'R' ? c.from : c.status === 'A' || c.status === 'C' ? undefined : c.path;
    if (old !== undefined && isProtectedPath(old) && input.isOnMain(old))
      errors.push(`${old}: ${PROTECTED_REASON}`);
  }
  return errors;
}

export interface PushUpdate {
  localRef: string;
  localSha: string;
  remoteRef: string;
  remoteSha: string;
}

const isZero = (sha: string) => /^0+$/.test(sha);

/** pre-push: refuses pushes to main, rewriting history, deleting main or tags, moving tags, the old branches. */
export function checkPush(
  updates: PushUpdate[],
  isAncestor: (older: string, newer: string) => boolean,
): string[] {
  const errors: string[] = [];
  for (const u of updates) {
    const deleting = isZero(u.localSha);
    const creating = isZero(u.remoteSha);
    if (u.remoteRef.startsWith('refs/tags/')) {
      if (deleting) errors.push(`${u.remoteRef}: release tags are never deleted.`);
      else if (!creating) errors.push(`${u.remoteRef}: release tags are never moved.`);
      continue;
    }
    const branch = shortBranch(u.remoteRef);
    if (deleting) {
      if (branch === MAIN) errors.push('main is never deleted.');
      continue;
    }
    if (NEVER_PUSH_BRANCHES.includes(branch)) errors.push(oldBranch(branch));
    if (branch === MAIN && !creating) errors.push(PUSH_MAIN);
    else if (!creating && !isAncestor(u.remoteSha, u.localSha))
      errors.push(
        `${u.remoteRef}: that would rewrite history (a force-push). Add a new commit instead.`,
      );
  }
  return errors;
}

/** Reads the lines git gives a pre-push hook on stdin. */
export function parsePushUpdates(stdin: string): PushUpdate[] {
  return stdin
    .split('\n')
    .map((l) => l.trim().split(/\s+/))
    .filter((p) => p.length === 4)
    .map(([localRef, localSha, remoteRef, remoteSha]) => ({
      localRef: localRef!,
      localSha: localSha!,
      remoteRef: remoteRef!,
      remoteSha: remoteSha!,
    }));
}

/** Reads `git diff --cached --name-status -z` output. */
export function parseNameStatusZ(out: string): StagedChange[] {
  const parts = out.split('\0').filter((p) => p !== '');
  const changes: StagedChange[] = [];
  for (let i = 0; i < parts.length;) {
    const letter = parts[i++]![0]!;
    if (letter === 'R' || letter === 'C') {
      const from = parts[i++]!;
      changes.push({ status: letter, path: parts[i++]!, from });
    } else changes.push({ status: letter, path: parts[i++]! });
  }
  return changes;
}
