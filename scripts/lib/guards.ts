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
  "Only `gh pr merge` merges: another `gh <name> merge` is an alias or a command the guard doesn't know, which could skip the readiness check (docs/process.md § 11).";
const MERGE_UNSEEN =
  'Write the merge command itself, without variables or `$(…)`, so the guard reads the PR and the repository that get merged (docs/process.md § 11).';
const SUBCOMMAND_UNSEEN =
  'Write the gh command itself (`gh pr view`, not `gh pr $ACT`), so the guard can see what it does (docs/process.md § 11).';
const API_SPLITS =
  'Quote what the shell fills in a `gh api` call (`"$N"`): unquoted, it can split into options the guard can\'t see, such as a merge (docs/process.md § 11).';
const BRANCH_THROUGH_API =
  'Changing a branch through the API (a merge, its refs or its files) skips the PR and its review: push a branch and merge its PR with `sh scripts/gh.sh pr merge …` (docs/process.md § 11).';
const SHELL_STDIN =
  'A shell that reads its commands from stdin, a pipe or a here-document hides them from the guard: run the commands themselves (docs/process.md § 11).';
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

/**
 * Splits a command line into simple commands at `&&`, `||`, `;`, `|`, `&` and new lines, outside quotes. With
 * `keepSubstitutions`, a `$(…)`, `<(…)`, `>(…)` or backtick span stays whole, so what is inside can be read as the
 * command line it is.
 */
export function splitCommands(line: string, keepSubstitutions = false): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (keepSubstitutions && quote !== "'") {
      const end = substitutionEnd(line, i, quote === null);
      if (end !== null) {
        cur += line.slice(i, end + 1);
        i = end;
        continue;
      }
    }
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

/** The index where the substitution starting at `i` ends, or null if none starts there. */
function substitutionEnd(s: string, i: number, unquoted: boolean): number | null {
  const c = s[i]!;
  if ((c === '$' || (unquoted && (c === '<' || c === '>'))) && s[i + 1] === '(')
    return closingParen(s, i + 2);
  if (c !== '`') return null;
  for (let j = i + 1; j < s.length; j++) {
    if (s[j] === '\\') j++;
    else if (s[j] === '`') return j;
  }
  return s.length;
}

/** One word of a simple command: its text without quotes, and whether the shell fills in part of it. */
export interface ShellWord {
  text: string;
  /** `$NAME`, `${…}`, `$(…)` or backticks outside single quotes. */
  expands: boolean;
  /** Some of it outside any quotes, so the shell may split what it fills in into several words (options too). */
  splits: boolean;
}

/** Splits one simple command into words, removing quotes. `$(…)` and backticks are kept as plain text. */
export function shellWords(cmd: string): ShellWord[] {
  const out: ShellWord[] = [];
  let cur = '';
  let has = false;
  let fills = false;
  let splits = false;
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
      if (has) out.push({ text: cur, expands: fills, splits });
      cur = '';
      has = false;
      fills = false;
      splits = false;
      continue;
    }
    if (substitutes(i)) fills = splits = true;
    cur += c;
    has = true;
  }
  if (has) out.push({ text: cur, expands: fills, splits });
  return out;
}

/**
 * Splits off here-document bodies, which are data, not commands (a commit message, a PR body): the command
 * without them, and the bodies the shell expands (an unquoted delimiter), whose `$(…)` and backticks still run.
 * Only a `<<` the shell reads as one counts: not in quotes, a comment, `<<<` or `$((…))`. A delimiter with no
 * closing line isn't taken as one, so nothing after it is hidden.
 */
export function hereDocs(command: string): { text: string; expanded: string[] } {
  const expanded: string[] = [];
  let out = '';
  // Where the scanner is: ' or " quotes, backticks, $(…) or <(…), plain ( … ), or $((…)) arithmetic.
  const stack: ("'" | '"' | '`' | '$(' | '(' | '((')[] = [];
  const inArithmetic = () => {
    for (let k = stack.length - 1; k >= 0; k--) {
      if (stack[k] === '((') return true;
      if (stack[k] === '$(' || stack[k] === '`') return false;
    }
    return false;
  };
  let pending: { word: string; tabs: boolean; expands: boolean }[] = [];
  /** Reads the bodies of the pending here-documents from `at`, the start of the line after their `<<`. */
  const bodies = (at: number): number => {
    for (const h of pending) {
      let line = at;
      let close = -1;
      for (;;) {
        const nl = command.indexOf('\n', line);
        const end = nl < 0 ? command.length : nl;
        const text = command.slice(line, end);
        if ((h.tabs ? text.replace(/^\t+/, '') : text) === h.word) {
          close = end;
          break;
        }
        if (nl < 0) break;
        line = nl + 1;
      }
      if (close < 0) break; // no closing line: not a here-document, so the rest is read as commands
      if (h.expands) expanded.push(command.slice(at, Math.max(at, line - 1)));
      out += command.slice(line, close);
      at = close;
      if (at < command.length) {
        out += '\n';
        at++;
      }
    }
    pending = [];
    return at;
  };
  let i = 0;
  while (i < command.length) {
    const c = command[i]!;
    const top = stack.at(-1);
    if (top === "'") {
      if (c === "'") stack.pop();
      out += c;
      i++;
      continue;
    }
    if (c === '\\') {
      out += command.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (c === '$' && command[i + 1] === '(') {
      const arithmetic = command[i + 2] === '(';
      stack.push(arithmetic ? '((' : '$(');
      out += arithmetic ? '$((' : '$(';
      i += arithmetic ? 3 : 2;
      continue;
    }
    if (top === '"') {
      if (c === '"') stack.pop();
      else if (c === '`') stack.push('`');
      out += c;
      i++;
      continue;
    }
    // Unquoted: the top level, $(…), backticks or ( … ).
    if (c === '\n') {
      out += c;
      i = pending.length > 0 ? bodies(i + 1) : i + 1;
      continue;
    }
    if (c === '#' && (i === 0 || /[\s;&|(]/.test(command[i - 1]!))) {
      const nl = command.indexOf('\n', i);
      const end = nl < 0 ? command.length : nl;
      out += command.slice(i, end);
      i = end;
      continue;
    }
    if (c === "'" || c === '"') stack.push(c);
    else if (c === '`') {
      if (top === '`') stack.pop();
      else stack.push('`');
    } else if ((c === '<' || c === '>') && command[i + 1] === '(') {
      stack.push('$(');
      out += c + '(';
      i += 2;
      continue;
    } else if (c === '(') stack.push('(');
    else if (c === ')') {
      if (top === '((' && command[i + 1] === ')') {
        stack.pop();
        out += '))';
        i += 2;
        continue;
      }
      if (top === '(' || top === '$(') stack.pop();
    } else if (c === '<' && command[i + 1] === '<' && !inArithmetic()) {
      let j = i + 2;
      const tabs = command[j] === '-';
      if (tabs) j++;
      while (command[j] === ' ' || command[j] === '\t') j++;
      // The delimiter is one word (none in `<<<`: it stops at the third `<`); any quoting in it means the body
      // is kept as written.
      let word = '';
      let quoted = false;
      let q: string | null = null;
      for (; j < command.length; j++) {
        const d = command[j]!;
        if (q) {
          if (d === q) q = null;
          else word += d;
          continue;
        }
        if (d === "'" || d === '"') {
          q = d;
          quoted = true;
        } else if (d === '\\') {
          quoted = true;
          word += command[j + 1] ?? '';
          j++;
        } else if (/[\s;&|<>()]/.test(d)) break;
        else word += d;
      }
      if (word !== '' && !word.includes('\n')) pending.push({ word, tabs, expands: !quoted });
      out += command.slice(i, j);
      i = j;
      continue;
    }
    out += c;
    i++;
  }
  return { text: out, expanded };
}

/** Splits one simple command into words, removing quotes. `$(…)` and backticks are kept as plain text. */
export function words(cmd: string): string[] {
  return shellWords(cmd).map((w) => w.text);
}

const PREFIX_WORDS = new Set([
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

/**
 * Programs that run the command after them: their options that take a value, and how many words come before the
 * command (`timeout 60 gh …`).
 */
const WRAPPERS = new Map<string, { values: string[]; words?: number }>([
  ['env', { values: ['-u', '--unset', '-C', '--chdir'] }],
  [
    'sudo',
    {
      values: [
        '-u',
        '--user',
        '-g',
        '--group',
        '-C',
        '-D',
        '--chdir',
        '-h',
        '--host',
        '-p',
        '-r',
        '-t',
        '-U',
      ],
    },
  ],
  ['command', { values: [] }],
  ['exec', { values: ['-a'] }],
  ['builtin', { values: [] }],
  ['time', { values: ['-f', '--format', '-o', '--output'] }],
  ['nohup', { values: [] }],
  ['nice', { values: ['-n', '--adjustment'] }],
  ['timeout', { values: ['-s', '--signal', '-k', '--kill-after'], words: 1 }],
  ['stdbuf', { values: ['-i', '--input', '-o', '--output', '-e', '--error'] }],
  [
    'xargs',
    {
      values: [
        '-a',
        '--arg-file',
        '-d',
        '--delimiter',
        '-E',
        '-I',
        '-L',
        '-n',
        '--max-args',
        '-P',
        '--max-procs',
        '-s',
        '--max-chars',
      ],
    },
  ],
]);

/** What a simple command runs (see program). */
export interface Program {
  name: string;
  /** The word that names the program, as written (with its path). */
  word: string;
  args: string[];
  /** For `gh.sh`: the script's path as written, to check it is `scripts/gh.sh` of the folder the command runs in. */
  ghSh?: string;
  /** For `sh -c '…'`, `bash -ec '…'`, `eval …` or `env -S '…'`: the command string, checked like any command. */
  script?: string;
  /** A shell with no script and no `-c`: it reads its commands from stdin, a pipe or a here-document. */
  stdin?: boolean;
}

const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh']);
/** A shell's long options that take a value (`bash --rcfile <file>`). */
const SHELL_LONG_VALUE_OPTS = new Set(['--rcfile', '--init-file']);

/**
 * The program a simple command runs, after `VAR=value`, `if`, `do` and the like, and after wrappers such as `env`,
 * `sudo`, `timeout 60` or `xargs` with their options. A shell's own options are skipped
 * (`bash -euo pipefail scripts/gh.sh …` runs `gh.sh`); `sh -c '…'`, `eval …` and `env -S '…'` hand back the
 * command string to check; `sh scripts/gh.sh`, `. scripts/gh.sh` and `source scripts/gh.sh` → `gh`.
 */
export function program(w: string[]): Program | null {
  let i = 0;
  while (i < w.length) {
    const x = w[i]!;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(x) || PREFIX_WORDS.has(x)) {
      i++;
      continue;
    }
    const name = x.split('/').pop()!;
    const wrap = WRAPPERS.get(name);
    if (!wrap) break;
    i++;
    let looksUp = false;
    while (i < w.length && w[i]!.startsWith('-') && w[i] !== '-') {
      const o = w[i++]!;
      if (o === '--') break;
      if (name === 'command' && /^-[pvV]+$/.test(o) && /[vV]/.test(o)) looksUp = true;
      if (name === 'env' && (o === '-S' || o === '--split-string'))
        return { name, word: x, args: w.slice(i), script: w[i] ?? '' };
      if (name === 'env' && (/^-S./.test(o) || o.startsWith('--split-string=')))
        return { name, word: x, args: w.slice(i), script: o.replace(/^-S|^--split-string=/, '') };
      if (wrap.values.includes(o)) i++;
    }
    // `command -v sh` prints where `sh` is and runs nothing.
    if (looksUp) return { name, word: x, args: w.slice(i) };
    i += wrap.words ?? 0;
  }
  const v = w.slice(i);
  if (v.length === 0) return null;
  let word = v[0]!;
  let first = word.replace(/^\(+/, '');
  let args = v.slice(1);
  if (first === 'eval') return { name: 'eval', word, args, script: args.join(' ') };
  if ((first === '.' || first === 'source') && args[0] !== undefined) {
    first = word = args[0];
    args = args.slice(1);
  } else if (SHELLS.has(first.split('/').pop()!)) {
    let j = 0;
    let runsString = false;
    let readsStdin = false;
    let info = false;
    while (j < args.length && /^[-+]/.test(args[j]!)) {
      const o = args[j]!;
      j++;
      if (o === '-') readsStdin = true;
      if (o === '--' || o === '-') break;
      if (o.startsWith('--')) {
        if (SHELL_LONG_VALUE_OPTS.has(o)) j++;
        if (o === '--version' || o === '--help') info = true;
        continue;
      }
      // A cluster such as `-euo pipefail` or `-co pipefail`: each o or O takes the next word as its value.
      if (o[0] === '-' && o.includes('c')) runsString = true;
      if (o[0] === '-' && o.includes('s')) readsStdin = true;
      j += (o.slice(1).match(/[oO]/g) ?? []).length;
    }
    if (runsString) return { name: first, word, args, script: args[j] ?? '' };
    // Redirections are not the script: `bash <<'EOF'`, `sh < cmds.sh`, `bash 2>/dev/null`.
    while (j < args.length && /^\d*(<|>|&>)/.test(args[j]!))
      j += /^\d*(<<?-?|>>?|<>|&>>?|>&|<&)$/.test(args[j]!) ? 2 : 1;
    if (readsStdin || args[j] === undefined)
      return info && !readsStdin
        ? { name: first, word, args }
        : { name: first, word, args, stdin: true };
    first = word = args[j]!;
    args = args.slice(j + 1);
  }
  const base = first.split('/').pop()!;
  return base === 'gh.sh' ? { name: 'gh', word, args, ghSh: first } : { name: base, word, args };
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

/**
 * The index of the `)` that closes a `$(` or `<(` whose body starts at `from` (or the end), respecting quotes and
 * backslashes inside it.
 */
function closingParen(s: string, from: number): number {
  let depth = 1;
  let quote: '"' | "'" | null = null;
  for (let j = from; j < s.length; j++) {
    const c = s[j]!;
    if (c === '\\' && quote !== "'") {
      j++;
      continue;
    }
    if (quote) {
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return j;
  }
  return s.length;
}

/**
 * The commands inside `$(…)`, backticks and process substitutions `<(…)` / `>(…)` of `part`, outside single
 * quotes, so they are checked too. In the body of a here-document (`hereDoc`), quotes are plain text.
 */
export function substitutions(part: string, hereDoc = false): string[] {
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
    if (hereDoc && (c === '"' || c === "'")) continue;
    if (c === '"') quote = quote === '"' ? null : '"';
    else if (c === "'" && !quote) quote = "'";
    else if (c === '`') {
      const end = part.indexOf('`', i + 1);
      out.push(part.slice(i + 1, end < 0 ? part.length : end));
      i = end < 0 ? part.length : end;
    } else if (
      (c === '$' && part[i + 1] === '(' && part[i + 2] !== '(') ||
      (!quote && (c === '<' || c === '>') && part[i + 1] === '(')
    ) {
      const end = closingParen(part, i + 2);
      out.push(part.slice(i + 2, end));
      i = end;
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

/** GraphQL mutations that merge a PR or change a branch. */
const BRANCH_MUTATIONS =
  /\b(enqueuePullRequest|mergeBranch|updateRefs?|createCommitOnBranch|createRef|deleteRef)\b/;
/** REST endpoints whose writes change a branch: a branch merge, its refs, its files. */
const BRANCH_ENDPOINT =
  /(^|\/)(merges|merge-upstream|git\/refs(\/[^?]*)?|contents(\/[^?]*)?)\/?(\?.*)?$/;

/**
 * Whether `gh api <args>` merges a PR or changes a branch, or could without the guard seeing it. `fills` says
 * whether the shell fills in part of a word (a variable, `$(…)`), `splits` whether it may also split it into
 * several words. Null when it does neither.
 */
function apiMerge(
  args: readonly string[],
  fills: (word: string) => boolean,
  splits: (word: string) => boolean,
): string | null {
  if (args.some((a) => splits(a))) return API_SPLITS;
  const { positionals, options } = readArgs(args, API_VALUE_OPTIONS);
  const endpoint = positionals[0] ?? null;
  const filled = (value: string) => args.some((a) => fills(a) && a.endsWith(value));
  if (endpoint?.value === 'graphql') {
    if (args.some((a) => /\b(mergePullRequest|enablePullRequestAutoMerge)\b/.test(a)))
      return MERGE_THROUGH_PR_MERGE;
    if (args.some((a) => BRANCH_MUTATIONS.test(a))) return BRANCH_THROUGH_API;
    const unseen =
      options.some((o) => o.name === '--input') ||
      options.some(
        (o) => (o.name === '-F' || o.name === '--field') && /^query=@/.test(o.value ?? ''),
      ) ||
      // A field the shell fills in may be the query (gh keeps the last one), unless its own name says otherwise.
      options.some(
        (o) =>
          API_DATA.has(o.name) &&
          typeof o.value === 'string' &&
          filled(o.value) &&
          (/^([A-Za-z_][A-Za-z0-9_[\]]*)=/.exec(o.value)?.[1] ?? 'query') === 'query',
      );
    return unseen ? GRAPHQL_UNSEEN : null;
  }
  const method =
    options
      .filter((o) => o.name === '-X' || o.name === '--method')
      .pop()
      ?.value?.toUpperCase() ?? (options.some((o) => API_DATA.has(o.name)) ? 'POST' : 'GET');
  if (endpoint === null || method === 'GET' || method === 'HEAD') return null;
  if (/(^|\/)pulls\/[^/]+\/merge\/?(\?.*)?$/.test(endpoint.value)) return MERGE_THROUGH_PR_MERGE;
  if (BRANCH_ENDPOINT.test(endpoint.value)) return BRANCH_THROUGH_API;
  return fills(args[endpoint.index]!) ? API_UNSEEN : null;
}

const isRepoOption = valueOptions('-R', '--repo');
/**
 * gh commands with no subcommand: the word after them is an argument (`gh browse "$F"`, `gh help merge`). `co` is
 * left out: it is an alias, which can be set to stand for something else.
 */
const ONE_WORD_COMMANDS = new Set([
  'a11y',
  'accessibility',
  'browse',
  'completion',
  'help',
  'status',
  'version',
]);

function checkGh(
  args: string[],
  prReady: (selector: string | null) => Readiness,
  how: {
    viaGhSh: boolean;
    setsRepo: boolean;
    fills: (word: string) => boolean;
    splits: (word: string) => boolean;
  },
): Verdict {
  // gh's own options may come before the subcommand (`gh pr -R o/r merge 3`): find the words that name it.
  const lead = readArgs(args, isRepoOption);
  const [g, a] = lead.positionals;
  const group = g?.value;
  const action = a?.value;
  // `gh $CMD …` or `gh pr $ACT …`: the guard can't see what runs. (For `gh api` the second word is the endpoint.)
  const oneWord = group !== undefined && ONE_WORD_COMMANDS.has(group);
  if (
    (g && how.fills(args[g.index]!)) ||
    (a && group !== 'api' && !oneWord && how.fills(args[a.index]!))
  )
    return deny(SUBCOMMAND_UNSEEN);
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
    const why = apiMerge(args.slice(g!.index + 1), how.fills, how.splits);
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
      (stands[0]?.value === 'pr' && stands.length < 2) ||
      // A `$1` placeholder in the subcommand lets the caller pick it (`gh x pr merge 5` for `x` = `$1`).
      stands.slice(0, 2).some((s) => s.value.includes('$'))
    )
      return deny(ALIAS_MERGE);
  }
  if (action === 'merge' && group !== 'pr' && !oneWord) return deny(NOT_PR_MERGE);
  if (group === 'pr' && action === 'merge') {
    if (rest.some((x) => how.fills(x))) return deny(MERGE_UNSEEN);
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

/**
 * `part` without the `)` that close a `( … )` group, or nothing opened in it: they end a command and aren't part of
 * its words. Those of `$(…)`, `<(…)` and `>(…)` stay.
 */
function withoutGroupEnd(part: string): string {
  const open: boolean[] = []; // whether each open parenthesis is a substitution's
  const out = [...part.split('')];
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < part.length; i++) {
    const c = part[i]!;
    if (c === '\\' && quote !== "'") i++;
    else if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") quote = c;
    else if ((c === '$' || c === '<' || c === '>') && part[i + 1] === '(') {
      open.push(true);
      i++;
    } else if (c === '(') open.push(false);
    else if (c === ')' && !open.pop()) out[i] = ' ';
  }
  return out.join('').trim();
}

/** The folder `cd` or `pushd` with these arguments goes to. */
function cdTarget(cwd: string, home: string, args: string[]): string {
  const to = args.find((a) => !a.startsWith('-'));
  return to === undefined ? home : resolveDir(cwd, home, to);
}

/** The verdict for one Bash tool call: the strictest verdict of its simple commands. */
export function checkBash(command: string, ctx: BashContext): Verdict {
  // A command line may be read more than once. GitHub is asked about each PR once: its time budget is per question.
  const answers = new Map<string, Readiness>();
  const prReady: BashContext['prReady'] = (dir, selector) => {
    const key = JSON.stringify([dir, selector]);
    let r = answers.get(key);
    if (!r) answers.set(key, (r = ctx.prReady(dir, selector)));
    return r;
  };
  return checkLine(command, { ...ctx, prReady });
}

function checkLine(command: string, ctx: BashContext): Verdict {
  let result: Verdict = ALLOW;
  let cwd = ctx.cwd;
  const outer = ctx.outerExpands === true;
  const docs = hereDocs(command);
  // The shell expands `$(…)` and backticks in the body of an unquoted here-document: those commands run.
  for (const body of docs.expanded)
    for (const sub of substitutions(body, true)) {
      const v = checkLine(sub, { ...ctx, outerExpands: outer });
      if (v.decision === 'deny') return v;
      if (v.decision === 'ask') result = v;
    }
  // A substitution both splits below read whole is checked once per folder: GitHub and git have a time budget.
  const checked = new Map<string, Verdict>();
  const checkSub = (sub: string, dir: string): Verdict => {
    const key = `${dir}\0${sub}`;
    let v = checked.get(key);
    if (!v) checked.set(key, (v = checkLine(sub, { ...ctx, cwd: dir, outerExpands: outer })));
    return v;
  };
  // The second split also cuts at a `;` or `|` inside `$(…)`, where no substitution can be read whole. So they are
  // read first from a split that keeps them, following `cd`.
  let subCwd = ctx.cwd;
  for (const part of splitCommands(docs.text, true)) {
    for (const sub of substitutions(part)) {
      const v = checkSub(sub, subCwd);
      if (v.decision === 'deny') return v;
      if (v.decision === 'ask') result = v;
    }
    // Emptied of what runs inside them: `x=$(true; cd sub)` doesn't move this shell.
    const own = substitutions(part).reduce((text, inner) => text.replace(inner, ''), part);
    const p = program(words(withoutGroupEnd(own)));
    if (p?.name === 'cd' || p?.name === 'pushd') subCwd = cdTarget(subCwd, ctx.home, p.args);
  }
  for (const part of splitCommands(docs.text).map(withoutGroupEnd)) {
    for (const sub of substitutions(part)) {
      const v = checkSub(sub, cwd);
      if (v.decision === 'deny') return v;
      if (v.decision === 'ask') result = v;
    }
    const ws = shellWords(part);
    const p = program(ws.map((w) => w.text));
    if (!p) continue;
    const filled = new Set(ws.filter((w) => w.expands).map((w) => w.text));
    const split = new Set(ws.filter((w) => w.splits).map((w) => w.text));
    // `$CMD`, `eval $CMD`: the program's own name comes from the shell. (`"$HOME/bin/tool"` names `tool`.)
    if (/[$`]/.test(p.name) && (outer || filled.has(p.word))) return deny(PROGRAM_UNSEEN);
    if (p.stdin) return deny(SHELL_STDIN);
    if (p.name === 'cd' || p.name === 'pushd') {
      cwd = cdTarget(cwd, ctx.home, p.args);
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
      v = checkLine(p.script, { ...ctx, cwd, outerExpands: outer || expands(part) });
    } else if (p.name === 'gh') {
      const dir = cwd;
      const own = resolveDir(cwd, ctx.home, 'scripts/gh.sh');
      v = checkGh(p.args, (selector) => ctx.prReady(dir, selector), {
        viaGhSh: p.ghSh !== undefined && resolveDir(cwd, ctx.home, p.ghSh) === own,
        setsRepo: /\bGH_REPO=/.test(command),
        fills: (word) => outer || filled.has(word),
        splits: (word) => outer || split.has(word),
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
