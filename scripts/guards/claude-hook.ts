// Claude Code PreToolUse hook (.claude/settings.json). Reads the tool call as JSON on stdin and, when a rule of
// docs/process.md § 11 applies, prints a "deny" or "ask" decision with the reason. Prints nothing otherwise, so the
// normal permission rules still decide (this hook never approves anything by itself).
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { checkBash, checkFileEdit, type Verdict } from '../lib/guards.ts';
import { branchAt, git, onMain, remoteHasMain } from './git-helpers.ts';
import { prReady } from './gh-helpers.ts';

interface HookInput {
  tool_name?: string;
  tool_input?: { command?: unknown; file_path?: unknown; notebook_path?: unknown };
  cwd?: string;
}

/** The repository that holds `file` and the file's path inside it, or null when it is in no repository. */
function inRepo(file: string): { root: string; rel: string } | null {
  let dir = dirname(file);
  while (!existsSync(dir) && dirname(dir) !== dir) dir = dirname(dir);
  const root = git(dir, ['rev-parse', '--show-toplevel'])?.trim();
  if (!root) return null;
  // git prints the real path (/private/var/… for /var/…), so compare real paths.
  const rel = relative(root, join(realpathSync(dir), relative(dir, file)));
  return rel.startsWith('..') ? null : { root, rel };
}

function decide(input: HookInput): Verdict {
  const cwd = input.cwd ?? process.cwd();
  const tool = input.tool_name ?? '';
  const ti = input.tool_input ?? {};
  if (tool === 'Bash' && typeof ti.command === 'string')
    return checkBash(ti.command, { cwd, home: homedir(), branchAt, remoteHasMain, prReady });
  const path =
    typeof ti.file_path === 'string'
      ? ti.file_path
      : typeof ti.notebook_path === 'string'
        ? ti.notebook_path
        : null;
  if (path !== null) {
    const found = inRepo(isAbsolute(path) ? path : resolve(cwd, path));
    return found ? checkFileEdit(found.rel, onMain(found.root)) : { decision: 'allow' };
  }
  return { decision: 'allow' };
}

let verdict: Verdict;
try {
  verdict = decide(JSON.parse(readFileSync(0, 'utf8')) as HookInput);
} catch (e) {
  verdict = {
    decision: 'ask',
    reason: `The project guard could not check this call: ${(e as Error).message}`,
  };
}
if (verdict.decision !== 'allow')
  console.log(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: verdict.decision,
        permissionDecisionReason: verdict.reason,
      },
    }),
  );
