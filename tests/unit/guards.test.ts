// Guards that enforce docs/process.md § 11: the rules behind the Claude Code hook and the git hooks.
// These are tooling, not app requirements, so the tests carry no requirement ID.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  checkBash,
  checkCommit,
  checkFileEdit,
  checkPush,
  isProtectedPath,
  parseNameStatusZ,
  parsePushUpdates,
  expands,
  hereDocs,
  program,
  shellWords,
  splitCommands,
  substitutions,
  words,
  type BashContext,
} from '../../scripts/lib/guards.ts';
import { gitHistory } from '../../scripts/guards/gh-helpers.ts';
import type { Readiness } from '../../scripts/lib/pr-ready.ts';

const HEAD = 'abcdef1234567890abcdef1234567890abcdef12';
const ctx = (
  over: Partial<BashContext> & { branch?: string | null; hasMain?: boolean } = {},
): BashContext => ({
  cwd: '/repo/wt',
  home: '/Users/me',
  branchAt: () => (over.branch === undefined ? 'feat/1-thing' : over.branch),
  remoteHasMain: () => over.hasMain ?? true,
  prReady: () => ({ ready: true, problems: [], number: 3, head: HEAD }),
  ...over,
});
const decision = (cmd: string, c: BashContext = ctx()) => checkBash(cmd, c).decision;

describe('shell parsing', () => {
  it('leaves here-document bodies out: they are data, not commands', () => {
    const body = [
      'fix: the guard',
      '',
      '`gh pr merge` by URL is refused now.',
      'git push --force is never used.',
      '$CMD as a program is refused; `$(…)` is read now.',
      'sh scripts/gh.sh pr merge 3',
    ].join('\n');
    expect(decision(`git commit -m "$(cat <<'EOF'\n${body}\nEOF\n)"`)).toBe('allow');
    expect(decision(`sh scripts/gh.sh pr create --body "$(cat <<'EOF'\n${body}\nEOF\n)"`)).toBe(
      'allow',
    );
    expect(decision(`cat > notes.md <<'EOF'\n$HOME is where\ngh pr merge 3\nEOF`)).toBe('allow');
    expect(decision(`cat <<-EOF\n\tgit push --force\n\tEOF\necho done`)).toBe('allow');
    // An unquoted delimiter: the shell runs the body's $(…) and backticks.
    expect(decision(`cat <<EOF\nnote $(sh scripts/gh.sh pr merge 3)\nEOF`)).toBe('deny');
    expect(decision('cat <<EOF\n`git push --force origin x`\nEOF')).toBe('deny');
    // With no closing line it isn't a here-document, so nothing after it is hidden.
    expect(decision('cat <<EOF\ngh pr merge 3')).toBe('deny');
    // Commands after the closing line are checked again.
    expect(decision(`cat <<'EOF'\nx\nEOF\ngh pr merge 3`)).toBe('deny');
    // Only a `<<` the shell reads as one: not in quotes, a comment, `<<<` or arithmetic.
    expect(decision(`echo "<<X"\ngh pr merge 3\nX`)).toBe('deny');
    expect(decision(`echo '<<X'\ngh pr merge 3\nX`)).toBe('deny');
    expect(decision(`echo "see <<X here"\ngh pr merge 3\nX`)).toBe('deny');
    expect(decision(`echo 'see <<X here'\ngh pr merge 3\nX`)).toBe('deny');
    expect(decision(`# <<X\ngh pr merge 3\nX`)).toBe('deny');
    expect(decision(`cat <<<X\ngh pr merge 3\nX`)).toBe('deny');
    expect(decision(`echo $((1<<X))\ngh pr merge 3\nX`)).toBe('deny');
    // In an expanded body quotes are plain text, so an apostrophe hides nothing.
    expect(decision(`cat <<EOF\nit's $(sh scripts/gh.sh pr merge 3)\nEOF`)).toBe('deny');
    expect(decision(`cat <<EOF\nit's "$(date)"\nEOF`)).toBe('allow');
    expect(hereDocs(`a <<'A' <<B\n1\nA\n2 $(c)\nB\nd`)).toEqual({
      text: `a <<'A' <<B\nA\nB\nd`,
      expanded: ['2 $(c)'],
    });
  });

  it('refuses a shell that reads its commands from stdin, a pipe or a here-document', () => {
    const v = checkBash(`echo 'gh pr merge 3' | sh`, ctx());
    expect(v.decision === 'deny' && v.reason).toContain('reads its commands from stdin');
    expect(decision(`bash <<'EOF'\ngh pr merge 3\nEOF`)).toBe('deny');
    expect(decision('bash -s < cmds.sh')).toBe('deny');
    expect(decision('sh < cmds.sh')).toBe('deny');
    expect(decision('bash --version')).toBe('allow');
    expect(decision('bash scripts/x.sh 2>/dev/null')).toBe('allow');
    expect(decision(`command bash <<'EOF'\ngh pr merge 3\nEOF`)).toBe('deny');
  });

  it('lets command -v and -V look a program up: they run nothing', () => {
    expect(decision('command -v sh')).toBe('allow');
    expect(decision('command -V bash')).toBe('allow');
    expect(decision('command -p -v bash')).toBe('allow');
    expect(decision('command -pv gh')).toBe('allow');
    expect(decision('command -v gh && gh pr merge 3')).toBe('deny');
    expect(decision('command -p gh pr merge 3')).toBe('deny');
  });

  it('sees the command after wrappers and their options', () => {
    const at = `--match-head-commit ${HEAD}`;
    expect(decision('timeout 60 gh pr merge 1')).toBe('deny');
    expect(decision('timeout -k 5 60 gh pr merge 1')).toBe('deny');
    expect(decision('echo 3 | xargs -n 1 gh pr merge')).toBe('deny');
    expect(decision('nice -n 10 gh pr merge 1')).toBe('deny');
    expect(decision('env -i -u GH_TOKEN gh pr merge 1')).toBe('deny');
    expect(decision(`env -S 'gh pr merge 1'`)).toBe('deny');
    expect(decision('stdbuf -oL gh pr merge 1')).toBe('deny');
    expect(decision(`timeout 60 sh scripts/gh.sh pr merge 3 ${at}`)).toBe('ask');
    expect(decision('timeout 60 npm test')).toBe('allow');
    expect(program(['sudo', '-u', 'me', 'time', '-p', 'git', 'status'])?.name).toBe('git');
  });

  it('reads $(…) with quotes inside it, and process substitution', () => {
    expect(decision(`x="$(echo ")"; gh pr merge 1)"`)).toBe('deny');
    expect(decision('cat <(gh pr merge 1)')).toBe('deny');
    expect(decision('diff <(git show HEAD:a) >(tee b)')).toBe('allow');
    expect(substitutions(`a "$(b ")" c)" <(d) "<(e)"`)).toEqual(['b ")" c', 'd']);
  });

  it('sees a merge after a ; or | inside $(…), backticks or process substitution', () => {
    // No PR number: a `)` left on the last word must not be read as the merge's argument.
    for (const command of [
      'x=$(git fetch; gh pr merge)',
      'x=$(true;gh pr merge)',
      'x=$(true\ngh pr merge)',
      'x=$(git fetch | gh pr merge)',
      'x=$(true && gh pr merge) && echo done',
      'echo $(echo $(date); gh pr merge)',
      'echo ${x:-$(true; gh pr merge)}',
      'x=$(echo ")"; gh pr merge)',
      'x=`true; gh pr merge`',
      'cat <(true; gh pr merge)',
      'x=$(true; git push origin main)',
      'x=$(true; git commit --no-verify)',
    ])
      expect(decision(command), command).toBe('deny');
    expect(decision('x=$(git fetch; git log --oneline | head -1)')).toBe('allow');
    expect(decision(`echo '$(true; gh pr merge)'`)).toBe('allow');
  });

  it('asks GitHub about one merge once, however it is wrapped', () => {
    const merge = `sh scripts/gh.sh pr merge 3 --squash --match-head-commit ${HEAD}`;
    for (const command of [
      `x=$(${merge} | cat)`,
      `x=$(${merge}; echo done)`,
      `echo $(echo $(${merge} ) )`,
    ]) {
      let calls = 0;
      const c = ctx({
        prReady: () => {
          calls++;
          return { ready: true, problems: [], number: 3, head: HEAD };
        },
      });
      expect(decision(command, c), command).toBe('ask');
      expect(calls, command).toBe(1);
    }
  });

  it('reads the command before the ) that closes a ( … ) group', () => {
    for (const command of [
      '(gh pr merge)',
      '(env gh pr merge)',
      '(nohup gh pr merge)',
      '(GH_TOKEN=x gh pr merge 3)',
      '(timeout 60 git push origin main)',
      '(cd sub && gh pr merge)',
      '( (true; gh pr merge) )',
      'x=$(true; (gh pr merge))',
      '(gh pr merge) 2>&1',
      '(gh pr merge)>/dev/null',
      '(gh pr merge) 2>&1 | tee log',
      '(gh pr merge) # done',
      'x=$( (gh pr merge) 2>&1 )',
      '(git push origin main)',
      '(git push origin main) 2>&1',
      '(git commit --no-verify) > log',
    ])
      expect(decision(command), command).toBe('deny');
    expect(decision('x=$(which bash)')).toBe('allow');
    expect(decision('(cd sub && npm test) 2>&1')).toBe('allow');
    expect(decision('echo $((1+2))')).toBe('allow');
  });

  it('follows a cd past brackets in a comment or a case pattern, and past a quoted backtick', () => {
    const c = ctx({ branchAt: (dir) => (dir === '/main' ? 'main' : 'feat/1-thing') });
    for (const command of [
      'cd /main # (the main checkout)\ngit commit -m y',
      '(cd /main; case x in a) true;; esac; git commit -m y)',
      "cd /main; echo '`'; x=`true; date`; git commit -m y",
    ])
      expect(decision(command, c), command).toBe('deny');
  });

  it('keeps refusing what is first in backticks cut in two', () => {
    for (const command of [
      'echo `gh pr merge; true`',
      'echo `git push origin main && echo ok`',
      'echo `git commit --no-verify | cat`',
      'gh pr `echo merge; true`',
    ])
      expect(decision(command), command).toBe('deny');
  });

  it('splits command lines outside quotes and keeps redirections', () => {
    expect(splitCommands('a && b || c; d | e & f')).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(splitCommands('git commit -m "a && b; c"')).toEqual(['git commit -m "a && b; c"']);
    expect(splitCommands('npm test 2>&1 | tail -3')).toEqual(['npm test 2>&1', 'tail -3']);
    expect(splitCommands('echo x\ngit push')).toEqual(['echo x', 'git push']);
  });

  it('splits words and removes quotes', () => {
    expect(words(`git commit -m 'one two' "three"`)).toEqual([
      'git',
      'commit',
      '-m',
      'one two',
      'three',
    ]);
    expect(words('a\\ b c')).toEqual(['a b', 'c']);
  });
});

describe('Claude Code hook: git', () => {
  it('blocks commits on main and allows them on a branch', () => {
    expect(decision('git commit -m x', ctx({ branch: 'main' }))).toBe('deny');
    expect(decision('git commit -m x')).toBe('allow');
    expect(decision('git cherry-pick abc', ctx({ branch: 'main' }))).toBe('deny');
  });

  it('follows cd and git -C to the repository the command really runs in', () => {
    const c = ctx({
      branchAt: (d) => (d === '/Users/me/Developer/DanceVideos' ? 'main' : 'feat/1-x'),
    });
    expect(decision('cd ~/Developer/DanceVideos && git commit -m x', c)).toBe('deny');
    expect(decision('git -C /Users/me/Developer/DanceVideos commit -m x', c)).toBe('deny');
    expect(decision('cd /tmp && git commit -m x', c)).toBe('allow');
  });

  it('on main allows only fast-forward pulls and merges', () => {
    const main = ctx({ branch: 'main' });
    expect(decision('git pull --ff-only', main)).toBe('allow');
    expect(decision('git pull', main)).toBe('deny');
    expect(decision('git merge origin/main', main)).toBe('deny');
    expect(decision('git merge --ff-only origin/main', main)).toBe('allow');
    expect(decision('git status && git log --oneline -3', main)).toBe('allow');
  });

  it('blocks --no-verify and -n on commit, and changing core.hooksPath', () => {
    expect(decision('git commit --no-verify -m x')).toBe('deny');
    expect(decision('git commit -nm x')).toBe('deny');
    expect(decision('git commit -m -n')).toBe('allow'); // -n is the message here
    expect(decision('git push --no-verify')).toBe('deny');
    expect(decision('git -c core.hooksPath=/dev/null commit -m x')).toBe('deny');
    expect(decision('git config core.hooksPath /tmp/none')).toBe('deny');
    expect(decision('git config --unset core.hooksPath')).toBe('deny');
    expect(decision('git config core.hooksPath .githooks')).toBe('allow');
    expect(decision('git config --get core.hooksPath')).toBe('allow');
  });

  it('blocks every form of force-push', () => {
    for (const cmd of [
      'git push --force',
      'git push -f origin feat/1-x',
      'git push -uf origin feat/1-x',
      'git push --force-with-lease',
      'git push origin +feat/1-x',
      'git push origin +HEAD:feat/1-x',
    ])
      expect(decision(cmd), cmd).toBe('deny');
    expect(decision('git push -u origin feat/1-x')).toBe('allow');
  });

  it('blocks pushes to main once GitHub has it, and allows the very first one', () => {
    expect(decision('git push origin main')).toBe('deny');
    expect(decision('git push origin HEAD:main')).toBe('deny');
    expect(decision('git push origin HEAD:refs/heads/main')).toBe('deny');
    expect(decision('git push', ctx({ branch: 'main' }))).toBe('deny');
    expect(decision('git push origin main', ctx({ hasMain: false }))).toBe('allow');
    expect(decision('git push -u origin chore/process-and-runbook')).toBe('allow');
  });

  it('allows pushing a release tag but never deleting main or a tag', () => {
    expect(decision('git push origin v1.1.0')).toBe('allow');
    expect(decision('git push origin --delete v1.0.0')).toBe('deny');
    expect(decision('git push origin :refs/tags/v1.0.0')).toBe('deny');
    expect(decision('git push origin --delete main')).toBe('deny');
    expect(decision('git push origin --delete feat/1-x')).toBe('allow');
    expect(decision('git push --all origin')).toBe('deny');
    expect(decision('git push --mirror origin')).toBe('deny');
  });

  it('never pushes the old build-phase branches', () => {
    expect(decision('git push origin claude/phase-3-phones-d33d56')).toBe('deny');
    expect(decision('git push', ctx({ branch: 'claude/phase-2-collections-9aed43' }))).toBe('deny');
  });

  it('blocks removing or overwriting committed migrations and the backup fixture from the shell', () => {
    expect(decision('git rm src/server/db/migrations/0001_init.sql')).toBe('deny');
    expect(decision('rm tests/fixtures/backup-v1/backup-manifest.json')).toBe('deny');
    expect(decision("sed -i '' 's/a/b/' src/server/db/migrations/0002_seed_categories.sql")).toBe(
      'deny',
    );
    expect(decision('echo x >> src/server/db/migrations/0003_collections.sql')).toBe('deny');
    expect(decision('cp /tmp/x.sql src/server/db/migrations/0001_init.sql')).toBe('deny');
    expect(decision('cp src/server/db/migrations/0001_init.sql /tmp/copy.sql')).toBe('allow');
    expect(decision('cat src/server/db/migrations/0001_init.sql')).toBe('allow');
    expect(decision("sed -n '1,5p' src/server/db/migrations/0001_init.sql")).toBe('allow');
  });
});

describe('Claude Code hook: gh', () => {
  it('keeps the repository private', () => {
    expect(decision('gh repo create soy/dance-library --public')).toBe('deny');
    expect(decision('gh repo edit --visibility public')).toBe('deny');
    expect(decision('sh scripts/gh.sh repo edit --visibility=public')).toBe('deny');
    expect(decision('gh api -X PATCH repos/o/r -f private=false')).toBe('deny');
    expect(decision('gh repo delete o/r --yes')).toBe('deny');
    expect(decision('gh repo create o/dance-library --private')).toBe('allow');
  });

  it('asks before merging a PR, so only an explicit "merge" from you gets approved', () => {
    const at = `--match-head-commit ${HEAD}`;
    expect(decision(`sh scripts/gh.sh pr merge 3 --squash ${at}`)).toBe('ask');
    expect(decision(`sh scripts/gh.sh pr merge 3 --squash --delete-branch ${at}`)).toBe('ask');
    expect(
      decision(`gh pr view 3 && sh scripts/gh.sh pr merge 3 --match-head-commit=${HEAD}`),
    ).toBe('ask');
    expect(decision(`sh scripts/gh.sh pr merge 3 ${at} && git push --force`)).toBe('deny');
    expect(decision('gh pr create --fill')).toBe('allow');
  });

  it("sees through a shell's options, sh -c '…' and eval", () => {
    const at = `--match-head-commit ${HEAD}`;
    expect(decision(`sh -e scripts/gh.sh pr merge 3 --squash ${at}`)).toBe('ask');
    expect(decision('sh -e scripts/gh.sh pr merge 3 --squash')).toBe('deny');
    expect(decision('bash -x -o pipefail scripts/gh.sh pr merge 3')).toBe('deny');
    expect(decision(`bash -c 'sh scripts/gh.sh pr merge 3 --squash'`)).toBe('deny');
    expect(decision(`bash -ec "sh scripts/gh.sh pr merge 3 ${at}"`)).toBe('ask');
    expect(decision(`zsh -c 'git push --force origin x'`)).toBe('deny');
    expect(decision(`eval "gh pr merge 3 ${at}"`)).toBe('deny');
    expect(decision(`sh -c 'npm test'`)).toBe('allow');
    expect(program(['sh', '-e', 'scripts/gh.sh', 'pr', 'view'])).toEqual({
      name: 'gh',
      word: 'scripts/gh.sh',
      args: ['pr', 'view'],
      ghSh: 'scripts/gh.sh',
    });
    expect(program(['bash', '-lc', 'echo hi'])?.script).toBe('echo hi');
  });

  it("reads a shell's option clusters and long options with a value", () => {
    const at = `--match-head-commit ${HEAD}`;
    expect(decision(`bash -euo pipefail -c 'gh pr merge 7 --squash'`)).toBe('deny');
    expect(decision(`bash -co pipefail 'gh pr merge 3'`)).toBe('deny');
    expect(decision(`bash --rcfile /dev/null -c 'gh pr merge 3 --squash'`)).toBe('deny');
    expect(decision(`bash --init-file x -c 'gh pr merge 3'`)).toBe('deny');
    expect(decision(`bash -euo pipefail scripts/gh.sh pr merge 3 ${at}`)).toBe('ask');
    expect(program(['bash', '-euo', 'pipefail', '-c', 'echo hi'])?.script).toBe('echo hi');
  });

  it('reads . and source, shell keywords, and the commands inside $(…) and backticks', () => {
    const at = `--match-head-commit ${HEAD}`;
    expect(decision('. scripts/gh.sh pr merge 3 --squash')).toBe('deny');
    expect(decision(`source scripts/gh.sh pr merge 3 ${at}`)).toBe('ask');
    expect(decision('source ~/.zshrc')).toBe('allow');
    expect(decision('if true; then gh pr merge 3; fi')).toBe('deny');
    expect(decision('while true; do sh scripts/gh.sh pr merge 3; done')).toBe('deny');
    expect(decision('echo "$(sh scripts/gh.sh pr merge 3 --squash)"')).toBe('deny');
    expect(decision('echo `git push --force origin x`')).toBe('deny');
    expect(decision('X=$(git rev-parse HEAD) && echo "$X"')).toBe('allow');
    expect(substitutions(`a "$(b "c")" '$(d)' \`e\` $((1+2)) $(f $(g))`)).toEqual([
      'b "c"',
      'e',
      'f $(g)',
    ]);
  });

  it('refuses a gh subcommand or merge word the shell fills in', () => {
    const at = `--match-head-commit ${HEAD}`;
    expect(decision(`ACT=merge; sh scripts/gh.sh pr $ACT 5 --squash ${at}`)).toBe('deny');
    expect(decision('ARGS="pr merge 3 --squash"; gh $ARGS')).toBe('deny');
    const v = checkBash(`sh scripts/gh.sh pr merge 5 ${at} $X`, ctx());
    expect(v.decision === 'deny' && v.reason).toContain('Write the merge command itself');
    expect(decision('gh pr view "$N" --json state')).toBe('allow');
    expect(decision('gh api "repos/o/r/pulls/$N" --jq .state')).toBe('allow');
    // A command of one word takes arguments, not a subcommand.
    expect(decision('gh browse "$F"')).toBe('allow');
    expect(decision('gh help "$T"')).toBe('allow');
    expect(decision('gh browse merge')).toBe('allow');
    expect(decision('gh help merge')).toBe('allow');
    // `co` is an alias, which can be set to stand for something else.
    expect(decision('gh co "$N"')).toBe('deny');
    expect(decision('gh co merge')).toBe('deny');
    expect(decision('sh scripts/gh.sh browse "$F" --no-browser')).toBe('allow');
    expect(decision('gh "$G" view 3')).toBe('deny');
    expect(decision('gh issue "$ACT" 3')).toBe('deny');
  });

  it('refuses gh api calls that change a branch, and unquoted variables in gh api', () => {
    expect(decision('gh api -X POST repos/o/r/merges -f base=main -f head=x')).toBe('deny');
    expect(decision('gh api -X PATCH repos/o/r/git/refs/heads/main -f sha=abc')).toBe('deny');
    expect(decision('gh api -X PUT repos/o/r/contents/a.md -f message=m')).toBe('deny');
    expect(decision('gh api -X POST repos/o/r/merge-upstream -f branch=main')).toBe('deny');
    const v = checkBash(
      `gh api graphql -f query='mutation { enqueuePullRequest(input: {}) { clientMutationId } }'`,
      ctx(),
    );
    expect(v.decision === 'deny' && v.reason).toContain('Changing a branch through the API');
    expect(decision('gh api repos/o/r/git/refs/heads/main')).toBe('allow');
    expect(decision('gh api repos/o/r/contents/a.md')).toBe('allow');
    const split = checkBash('gh api $E', ctx());
    expect(split.decision === 'deny' && split.reason).toContain('Quote what the shell fills in');
    expect(decision(`E='repos/o/r/pulls/1/merge -X PUT'; gh api $E`)).toBe('deny');
    expect(decision('gh api repos/o/r/pulls/$N --jq .state')).toBe('deny');
  });

  it('refuses a command whose program the shell fills in', () => {
    expect(decision(`CMD='gh pr merge 3 --squash'; $CMD`)).toBe('deny');
    expect(decision('eval $CMD')).toBe('deny');
    expect(decision(`bash -c "$CMD"`)).toBe('deny');
    expect(decision('$(echo gh) pr merge 3')).toBe('deny');
    const v = checkBash('${GH} pr list', ctx());
    expect(v.decision === 'deny' && v.reason).toContain('fills in the program');
    expect(decision('"$HOME/bin/tool" --version')).toBe('allow');
    // Only a name the shell fills in counts: single quotes keep `$` as it is.
    expect(decision(`'$tool' --version`)).toBe('allow');
    expect(decision('($CMD pr merge 3)')).toBe('deny');
    expect(decision(`sh -c "echo \\$(gh api graphql -f query='$Q')"`)).toBe('deny');
  });

  it("counts only this repository's scripts/gh.sh as the wrapper", () => {
    const at = `--match-head-commit ${HEAD}`;
    expect(decision(`sh ./scripts/gh.sh pr merge 3 ${at}`)).toBe('ask');
    expect(decision(`sh /repo/wt/scripts/gh.sh pr merge 3 ${at}`)).toBe('ask');
    expect(decision(`cd /repo/wt/scripts && sh ./gh.sh pr merge 3 ${at}`)).toBe('deny');
    const stray = checkBash(`sh /tmp/x/gh.sh pr merge 3 ${at}`, ctx());
    expect(stray.decision).toBe('deny');
    expect(stray.decision === 'deny' && stray.reason).toContain("from the repository's folder");
  });

  it("merges only through sh scripts/gh.sh, which always works on this folder's repository", () => {
    const asked: (string | null)[] = [];
    const c = ctx({
      prReady: (_dir, selector) => {
        asked.push(selector);
        return { ready: true, problems: [], number: 3, head: HEAD };
      },
    });
    const plain = checkBash(`gh pr merge 3 --squash --match-head-commit ${HEAD}`, c);
    expect(plain.decision).toBe('deny');
    expect(plain.decision === 'deny' && plain.reason).toContain('sh scripts/gh.sh pr merge');
    expect(asked).toEqual([]);
    expect(readFileSync('scripts/gh.sh', 'utf8')).toMatch(/^unset GH_REPO$/m);
  });

  it('merges only the head that was checked: --match-head-commit must name it in full', () => {
    const missing = checkBash('sh scripts/gh.sh pr merge 3 --squash', ctx());
    expect(missing.decision).toBe('deny');
    expect(missing.decision === 'deny' && missing.reason).toContain(
      `PR #3 was checked at ${HEAD}; merge exactly that commit with \`--match-head-commit ${HEAD}\``,
    );
    const moved = checkBash(
      'sh scripts/gh.sh pr merge 3 --squash --match-head-commit 1111111',
      ctx(),
    );
    expect(moved.decision).toBe('deny');
    expect(moved.decision === 'deny' && moved.reason).toContain('the command names 1111111');
    expect(decision(`sh scripts/gh.sh pr merge 3 --match-head-commit ${HEAD.slice(0, 12)}`)).toBe(
      'deny',
    );
    expect(decision(`sh scripts/gh.sh pr merge 3 --match-head-commit ${HEAD.toUpperCase()}`)).toBe(
      'ask',
    );
    const headless = ctx({ prReady: () => ({ ready: true, problems: [], number: 3 }) });
    expect(decision(`sh scripts/gh.sh pr merge 3 --match-head-commit ${HEAD}`, headless)).toBe(
      'deny',
    );
  });

  it("refuses a merge in another repository, whose PR the check wouldn't read", () => {
    const asked: (string | null)[] = [];
    const c = ctx({
      prReady: (_dir, selector) => {
        asked.push(selector);
        return { ready: true, problems: [], number: 3, head: HEAD };
      },
    });
    const at = `--match-head-commit ${HEAD}`;
    expect(decision(`sh scripts/gh.sh pr merge 3 -R o/other ${at}`, c)).toBe('deny');
    expect(decision(`sh scripts/gh.sh pr merge 3 --repo=o/other ${at}`, c)).toBe('deny');
    expect(decision(`sh scripts/gh.sh pr merge 3 -Ro/other ${at}`, c)).toBe('deny');
    expect(decision(`GH_REPO=o/other sh scripts/gh.sh pr merge 3 ${at}`, c)).toBe('deny');
    expect(decision(`export GH_REPO=o/other; sh scripts/gh.sh pr merge 3 ${at}`, c)).toBe('deny');
    // gh's flags may come before the subcommand, and short flags may be clustered.
    expect(decision(`sh scripts/gh.sh pr -R o/other merge 3 ${at}`, c)).toBe('deny');
    expect(decision(`sh scripts/gh.sh pr --repo o/other merge 3 ${at}`, c)).toBe('deny');
    expect(decision(`sh scripts/gh.sh pr merge 3 -sR o/other ${at}`, c)).toBe('deny');
    expect(decision(`sh scripts/gh.sh pr merge 3 -sRo/other ${at}`, c)).toBe('deny');
    expect(decision(`gh pr -R o/other merge 3 ${at}`, c)).toBe('deny');
    // A URL may name another repository's PR; merging by number or branch is always this folder's.
    expect(decision(`sh scripts/gh.sh pr merge https://github.com/o/other/pull/3 ${at}`, c)).toBe(
      'deny',
    );
    expect(decision(`sh scripts/gh.sh pr merge HTTPS://github.com/o/r/pull/3 ${at}`, c)).toBe(
      'deny',
    );
    expect(asked).toEqual([]);
    expect(decision(`sh scripts/gh.sh pr merge fix/x ${at}`, c)).toBe('ask');
    expect(asked).toEqual(['fix/x']);
  });

  it('refuses a merge when the PR is not ready (CI, review of its head), with the reasons', () => {
    const notReady = ctx({
      prReady: () => ({
        ready: false,
        problems: ['CI check "CI" is failure on abcdef1.', 'No rules review comment for abcdef1.'],
        number: 3,
      }),
    });
    const v = checkBash('sh scripts/gh.sh pr merge 3 --squash', notReady);
    expect(v.decision).toBe('deny');
    expect(v.decision === 'deny' && v.reason).toContain("PR #3 can't be merged yet");
    expect(v.decision === 'deny' && v.reason).toContain('No rules review comment');
  });

  it("fails closed: when GitHub can't be asked, the merge is refused, not asked about", () => {
    const offline = ctx({
      prReady: () => ({ ready: false, problems: ["Couldn't check the PR on GitHub (timeout)."] }),
    });
    const v = checkBash('sh scripts/gh.sh pr merge 3 --squash', offline);
    expect(v.decision).toBe('deny');
    expect(v.decision === 'deny' && v.reason).toContain("Couldn't check the PR on GitHub");
  });

  it('asks GitHub only for gh pr merge, about the PR it names, from the folder it runs in', () => {
    const asked: [string, string | null][] = [];
    const c = ctx({
      prReady: (dir, selector): Readiness => {
        asked.push([dir, selector]);
        return { ready: true, problems: [], head: HEAD };
      },
    });
    decision('gh pr view 3 && gh pr create --fill && git status', c);
    expect(asked).toEqual([]);
    decision('cd ../other && sh scripts/gh.sh pr merge --squash', c);
    decision('sh scripts/gh.sh pr merge 12 --squash --match-head-commit abc1234', c);
    expect(asked).toEqual([
      ['/repo/other', null],
      ['/repo/wt', '12'],
    ]);
  });

  it('refuses merging through the API, which would skip the readiness check', () => {
    expect(decision('gh api -X PUT repos/o/r/pulls/3/merge')).toBe('deny');
    expect(
      decision('sh scripts/gh.sh api --method PUT /repos/o/r/pulls/3/merge -f merge_method=squash'),
    ).toBe('deny');
    expect(decision('gh api -XPUT repos/o/r/pulls/3/merge')).toBe('deny');
    expect(decision('gh api -iXPUT repos/o/r/pulls/3/merge')).toBe('deny');
    expect(decision('gh api -iX PUT repos/o/r/pulls/3/merge')).toBe('deny');
    expect(decision('gh api -if merge_method=squash repos/o/r/pulls/3/merge')).toBe('deny');
    expect(decision('gh api --method=post repos/o/r/pulls/3/merge')).toBe('deny');
    expect(decision('gh api repos/o/r/pulls/3/merge -f merge_method=squash')).toBe('deny'); // POST
    expect(decision('gh api repos/o/r/pulls/3/merge --input body.json')).toBe('deny');
    expect(
      decision(
        `gh api graphql -f query='mutation { mergePullRequest(input: {pullRequestId: "x"}) { clientMutationId } }'`,
      ),
    ).toBe('deny');
    expect(
      decision(
        `gh api graphql -F query='mutation { enablePullRequestAutoMerge(input: {}) { x } }'`,
      ),
    ).toBe('deny');
  });

  it('refuses a GraphQL query the shell fills in, and a REST merge of any PR id', () => {
    expect(decision(`gh api graphql -f query="$Q"`)).toBe('deny');
    expect(decision(`gh api graphql -f query="$(cat merge.graphql)"`)).toBe('deny');
    expect(decision('gh api graphql -f query=`cat merge.graphql`')).toBe('deny');
    expect(
      decision(
        `gh api graphql -F owner=o -f query='query($owner: String!) { user(login: $owner) { id } }'`,
      ),
    ).toBe('allow');
    expect(decision(`gh api graphql -F notes=@notes.md -f query='query { viewer { id } }'`)).toBe(
      'allow',
    );
    expect(decision('N=7; gh api -X PUT repos/o/r/pulls/$N/merge')).toBe('deny');
    expect(decision('gh api -X PUT "repos/o/r/pulls/$(cat n)/merge"')).toBe('deny');
  });

  it('sees what the outer shell fills in inside sh -c and eval strings, and REST endpoints it fills in', () => {
    expect(decision(`bash -c "gh api graphql -f query='$Q'"`)).toBe('deny');
    expect(decision(`eval "gh api graphql -f query='$Q'"`)).toBe('deny');
    expect(decision(`sh -c 'gh api graphql -f query="{ viewer { login } }"'`)).toBe('allow');
    const endpoint = checkBash('E=repos/o/r/pulls/3/merge; gh api -X PUT "$E"', ctx());
    expect(endpoint.decision === 'deny' && endpoint.reason).toContain('Write the endpoint');
    expect(decision('gh api repos/o/r/pulls/3/merge $FLAGS')).toBe('deny');
    expect(decision('gh api -X PATCH "repos/o/r/issues/$N" -f state=closed')).toBe('deny');
    expect(decision('gh api "repos/o/r/pulls/$N" --jq .state')).toBe('allow');
  });

  it('refuses a GraphQL call only when the query itself is unseen', () => {
    expect(
      decision(`gh api graphql -f query='query($n: Int!) { viewer { login } }' -F n="$PR"`),
    ).toBe('allow');
    // Unquoted, `$PR` could split into more fields, a later query among them (gh keeps the last one).
    expect(
      decision(`gh api graphql -f query='query($n: Int!) { viewer { login } }' -F n=$PR`),
    ).toBe('deny');
    expect(decision(`gh api graphql -f query='{ viewer { login } }' -f "$Q"`)).toBe('deny');
    expect(decision(`gh api graphql -f query='{ viewer { login } }' $MORE`)).toBe('deny');
    expect(decision('gh api graphql -f "$Q"')).toBe('deny');
    expect(shellWords(`a "b $X" 'c $Y' d\\$Z e$W`)).toEqual([
      { text: 'a', expands: false, splits: false },
      { text: 'b $X', expands: true, splits: false },
      { text: 'c $Y', expands: false, splits: false },
      { text: 'd$Z', expands: false, splits: false },
      { text: 'e$W', expands: true, splits: true },
    ]);
  });

  it('knows when the shell substitutes something', () => {
    expect(expands(`echo "$HOME"`)).toBe(true);
    expect(expands('echo ${X}')).toBe(true);
    expect(expands('echo $(date)')).toBe(true);
    expect(expands('echo `date`')).toBe(true);
    expect(expands(`echo '$HOME and $(date)'`)).toBe(false);
    expect(expands('echo \\$HOME costs 5$ or $')).toBe(false);
  });

  it('refuses a gh alias that merges, calls the API or runs a shell', () => {
    expect(decision(`sh scripts/gh.sh alias set mm 'pr merge --squash'`)).toBe('deny');
    expect(decision(`gh alias set a 'api repos/o/r/pulls/3/merge -X PUT'`)).toBe('deny');
    expect(decision(`gh alias set --shell m 'gh pr merge "$1"'`)).toBe('deny');
    expect(decision(`gh alias set m '!gh pr merge'`)).toBe('deny');
    expect(decision('gh alias import aliases.yml')).toBe('deny');
    expect(decision(`gh alias set co 'pr checkout'`)).toBe('allow');
    // Expansions the guard can't read, an alias that stands for `gh pr`, and the shell flag in any form.
    expect(decision(`echo 'pr merge --squash' | gh alias set mm -`)).toBe('deny');
    expect(decision('gh alias set mm "$X"')).toBe('deny');
    expect(decision('gh alias set p pr')).toBe('deny');
    expect(decision(`gh alias set p 'pr -R o/r'`)).toBe('deny');
    expect(decision(`gh alias set --shell=true m 'echo hi'`)).toBe('deny');
    expect(decision(`gh alias set -s m 'echo hi'`)).toBe('deny');
    // Only `gh pr merge` merges; any other `gh <name> merge` is an alias.
    expect(decision('gh p merge 3 --squash')).toBe('deny');
    // A `$1` placeholder in the subcommand lets the caller choose it; after the subcommand it is fine.
    expect(decision(`gh alias set x '$1'`)).toBe('deny');
    expect(decision(`gh alias set y 'pr mer$1'`)).toBe('deny');
    expect(decision(`gh alias set co 'pr checkout $1'`)).toBe('allow');
  });

  it('refuses a GraphQL query it cannot read (from a file or stdin)', () => {
    expect(decision('gh api graphql -F query=@merge.graphql')).toBe('deny');
    expect(decision('gh api graphql --field=query=@-')).toBe('deny');
    expect(decision('gh api graphql --input body.json')).toBe('deny');
    const v = checkBash('gh api graphql -F query=@m.graphql', ctx());
    expect(v.decision === 'deny' && v.reason).toContain(
      'Write the GraphQL query itself on the command line',
    );
    expect(decision(`gh api graphql -F n=3 -f query='query { viewer { login } }'`)).toBe('allow');
  });

  it('lets the API read a PR, its merge state and other endpoints', () => {
    expect(decision('gh api repos/o/r/pulls/3')).toBe('allow');
    expect(decision('gh api repos/o/r/pulls/3/merge')).toBe('allow'); // GET: "was it merged?"
    expect(decision('gh api -X GET repos/o/r/pulls/3/merge')).toBe('allow');
    expect(
      decision(`gh api repos/o/r/issues/3/comments -f body='see repos/o/r/pulls/3/merge'`),
    ).toBe('allow');
    expect(
      decision(`gh api graphql -f query='query { repository(owner: "o", name: "r") { id } }'`),
    ).toBe('allow');
  });
});

describe('Claude Code hook: file edits', () => {
  it('blocks editing a migration or the backup fixture once it is on main', () => {
    const onMain = (p: string) => p !== 'src/server/db/migrations/0006_new.sql';
    expect(checkFileEdit('src/server/db/migrations/0001_init.sql', onMain).decision).toBe('deny');
    expect(checkFileEdit('tests/fixtures/backup-v1/videos/a/video.json', onMain).decision).toBe(
      'deny',
    );
    expect(checkFileEdit('src/server/db/migrations/0006_new.sql', onMain).decision).toBe('allow');
    expect(checkFileEdit('src/server/db/migrations.lock.json', onMain).decision).toBe('allow');
    expect(checkFileEdit('docs/process.md', onMain).decision).toBe('allow');
    expect(checkFileEdit(null, onMain).decision).toBe('allow');
  });

  it('recognises protected paths', () => {
    expect(isProtectedPath('./src/server/db/migrations/0001_init.sql')).toBe(true);
    expect(isProtectedPath('src/server/db/migrations/README.md')).toBe(false);
    expect(isProtectedPath('tests/fixtures/backup-v2/x.json')).toBe(false);
  });
});

describe('git hooks', () => {
  it('pre-commit refuses main and changes to protected files that are on main', () => {
    const onMain = (p: string) => !p.includes('0006');
    const staged = parseNameStatusZ(
      [
        'M',
        'src/server/db/migrations/0001_init.sql',
        'A',
        'src/server/db/migrations/0006_new.sql',
        'R100',
        'tests/fixtures/backup-v1/a.json',
        'tests/fixtures/backup-v2/a.json',
        'M',
        'docs/process.md',
        '',
      ].join('\0'),
    );
    expect(staged[2]).toEqual({
      status: 'R',
      path: 'tests/fixtures/backup-v2/a.json',
      from: 'tests/fixtures/backup-v1/a.json',
    });
    const errors = checkCommit({ branch: 'feat/1-x', staged, isOnMain: onMain });
    expect(errors).toHaveLength(2);
    expect(errors[0]).toContain('0001_init.sql');
    expect(errors[1]).toContain('backup-v1/a.json');
    expect(checkCommit({ branch: 'main', staged: [], isOnMain: onMain })).toHaveLength(1);
    expect(
      checkCommit({ branch: 'feat/1-x', staged: [staged[1]!, staged[3]!], isOnMain: onMain }),
    ).toEqual([]);
  });

  it('pre-push refuses main, rewritten history, moved or deleted tags and the old branches', () => {
    const z = '0'.repeat(40);
    const a = 'a'.repeat(40);
    const b = 'b'.repeat(40);
    const isAncestor = (older: string, newer: string) => older === a && newer === b;
    const push = (remoteRef: string, localSha: string, remoteSha: string) =>
      checkPush([{ localRef: 'refs/heads/x', localSha, remoteRef, remoteSha }], isAncestor);
    expect(push('refs/heads/main', a, z)).toEqual([]); // first push of main
    expect(push('refs/heads/main', b, a)).toHaveLength(1);
    expect(push('refs/heads/feat/1-x', b, a)).toEqual([]); // fast-forward
    expect(push('refs/heads/feat/1-x', a, b)[0]).toContain('force-push');
    expect(push('refs/tags/v1.1.0', a, z)).toEqual([]);
    expect(push('refs/tags/v1.1.0', b, a)[0]).toContain('never moved');
    expect(push('refs/tags/v1.0.0', z, a)[0]).toContain('never deleted');
    expect(push('refs/heads/main', z, a)[0]).toContain('never deleted');
    expect(push('refs/heads/feat/1-x', z, a)).toEqual([]);
    expect(push('refs/heads/claude/phase-3-phones-d33d56', a, z)[0]).toContain('stays local');
    expect(parsePushUpdates(`refs/heads/x ${a} refs/heads/x ${z}\n`)).toHaveLength(1);
  });
});

describe('hook entry points', () => {
  it('tests run without the GIT_* variables git sets for hooks, so temp repositories never reach this one', () => {
    expect(Object.keys(process.env).filter((k) => k.startsWith('GIT_'))).toEqual([]);
    const hook = readFileSync('scripts/guards/git-hook.ts', 'utf8');
    expect(hook).toMatch(/'check:fast'\], withoutGitEnv\(\)\)/);
  });

  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  /** A throwaway repository with one commit on main. */
  function repo(): string {
    const d = mkdtempSync(join(tmpdir(), 'dl-guards-'));
    dirs.push(d);
    const g = (...args: string[]) => execFileSync('git', ['-C', d, ...args], { stdio: 'ignore' });
    g('init', '-q', '-b', 'main');
    g('config', 'user.email', 'test@example.test');
    g('config', 'user.name', 'Test');
    execFileSync('mkdir', ['-p', join(d, 'src/server/db/migrations')]);
    writeFileSync(join(d, 'src/server/db/migrations/0001_init.sql'), 'CREATE TABLE a (x);\n');
    g('add', '.');
    g('commit', '-q', '-m', 'init');
    return d;
  }

  const hook = (input: object) => {
    const r = spawnSync(process.execPath, ['scripts/guards/claude-hook.ts'], {
      input: JSON.stringify(input),
      encoding: 'utf8',
    });
    expect(r.status).toBe(0);
    return r.stdout.trim()
      ? (JSON.parse(r.stdout) as { hookSpecificOutput: { permissionDecision: string } })
      : null;
  };

  it('the Claude Code hook prints a deny decision for a commit on main and nothing for an allowed call', () => {
    const d = repo();
    const denied = hook({ tool_name: 'Bash', cwd: d, tool_input: { command: 'git commit -m x' } });
    expect(denied?.hookSpecificOutput.permissionDecision).toBe('deny');
    expect(hook({ tool_name: 'Bash', cwd: d, tool_input: { command: 'git status' } })).toBeNull();
    const edit = hook({
      tool_name: 'Edit',
      cwd: d,
      tool_input: { file_path: join(d, 'src/server/db/migrations/0001_init.sql') },
    });
    expect(edit?.hookSpecificOutput.permissionDecision).toBe('deny');
    const newFile = hook({
      tool_name: 'Write',
      cwd: d,
      tool_input: { file_path: join(d, 'src/server/db/migrations/0002_x.sql') },
    });
    expect(newFile).toBeNull();
  });

  /** A temporary repository with helpers to commit files and run git. */
  function history() {
    const d = repo();
    const g = (...args: string[]) =>
      execFileSync('git', ['-C', d, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim();
    const write = (file: string, text = `${file}\n`) => {
      execFileSync('mkdir', ['-p', join(d, file, '..')]);
      writeFileSync(join(d, file), text);
    };
    const commit = (file: string, text?: string) => {
      write(file, text);
      g('add', '.');
      g('commit', '-q', '-m', file);
      return g('rev-parse', 'HEAD');
    };
    const base = () => ({ name: 'main', oid: g('rev-parse', 'main') });
    return { d, g, write, commit, base };
  }

  it("reads what the branch's own commits changed since the bug review, leaving out clean merges of main", () => {
    const { d, g, commit, base } = history();
    const start = g('rev-parse', 'HEAD');
    g('switch', '-q', '-c', 'feat/x');
    commit('docs/a.md');
    const code = commit('src/x.ts');
    g('switch', '-q', 'main');
    commit('src/on-main.ts');
    g('switch', '-q', '-c', 'side');
    const side = commit('docs/side.md');
    g('switch', '-q', 'feat/x');
    g('merge', '-q', '--no-edit', 'main');
    const head = commit('docs/b.md');

    const h = gitHistory(d);
    expect(h.changedSince(code, head, base())).toEqual(['docs/b.md']);
    expect(h.changedSince(start, head, base()).sort()).toEqual([
      'docs/a.md',
      'docs/b.md',
      'src/x.ts',
    ]);
    expect(h.changedSince(head, head, base())).toEqual([]);
    expect(h.changedOnBranch(head, base()).sort()).toEqual(['docs/a.md', 'docs/b.md', 'src/x.ts']);
    expect(() => h.changedSince(side, head, base())).toThrow(
      `${side.slice(0, 7)} isn't in the history of`,
    );
    expect(() => h.changedSince('deadbee', head, base())).toThrow(
      "isn't in this clone (git fetch)",
    );
    expect(() => h.changedOnBranch(head, { name: 'gone', oid: 'f'.repeat(40) })).toThrow(
      "the base gone isn't in this clone (git fetch)",
    );
  });

  it('counts renames of code to .md, code added inside a merge, and merges of unreviewed branches', () => {
    const { d, g, write, commit, base } = history();
    g('switch', '-q', '-c', 'feat/y');
    const reviewed = commit('src/y.ts');
    execFileSync('mkdir', ['-p', join(d, 'docs')]);
    g('mv', 'src/y.ts', 'docs/y.md');
    g('commit', '-q', '-m', 'rename');
    expect(gitHistory(d).changedSince(reviewed, g('rev-parse', 'HEAD'), base()).sort()).toEqual([
      'docs/y.md',
      'src/y.ts',
    ]);

    // A merge of main with a conflict, resolved by hand, plus a file slipped into the merge commit.
    g('switch', '-q', 'main');
    commit('shared.txt', 'main\n');
    g('switch', '-q', 'feat/y');
    const beforeMerge = commit('shared.txt', 'branch\n');
    try {
      g('merge', '-q', '--no-edit', 'main');
    } catch {
      // the conflict is expected
    }
    write('shared.txt', 'resolved\n');
    write('src/slipped.ts');
    g('add', '.');
    g('commit', '-q', '--no-edit');
    const merged = g('rev-parse', 'HEAD');
    expect(gitHistory(d).changedSince(beforeMerge, merged, base()).sort()).toEqual([
      'shared.txt',
      'src/slipped.ts',
    ]);

    // A merge of a branch that isn't on main: everything it brings in counts.
    g('switch', '-q', '-c', 'other', 'main');
    commit('src/other.ts');
    g('switch', '-q', 'feat/y');
    g('merge', '-q', '--no-edit', 'other');
    expect(gitHistory(d).changedSince(merged, g('rev-parse', 'HEAD'), base())).toEqual([
      'src/other.ts',
    ]);
  });

  it('gives git one time budget for all its calls, and says so when it runs out', () => {
    const { d, g, base } = history();
    const head = g('rev-parse', 'HEAD');
    /** A clock that moves `step` ms each time it is read. */
    const clock = (step: number) => {
      let t = 0;
      return () => (t += step);
    };
    // The clock decides; git's real timeout is what the clock says is left, so keep that generous.
    // 6 s per reading, 10 s in all: the first call runs (4 s left), the second is over budget.
    expect(() => gitHistory(d, 10_000, clock(6_000)).changedSince(head, head, base())).toThrow(
      'git took longer than 10 s',
    );
    // Used up before the first call: the reason stays the budget, not "isn't in this clone".
    expect(() => gitHistory(d, 100, clock(200)).changedSince(head, head, base())).toThrow(
      'git took longer than 100 ms',
    );
    expect(() => gitHistory(d, 15_000, clock(20_000)).changedOnBranch(head, base())).toThrow(
      'git took longer than 15 s',
    );
    expect(gitHistory(d, 60_000, clock(1)).changedSince(head, head, base())).toEqual([]);
  });

  it('reads file names with accents as written', () => {
    const { d, g, commit, base } = history();
    const start = g('rev-parse', 'HEAD');
    const head = commit('docs/guía.md');
    expect(gitHistory(d).changedSince(start, head, base())).toEqual(['docs/guía.md']);
  });

  it('the Claude Code hook refuses a merge it cannot check on GitHub (fails closed)', () => {
    const d = repo(); // no origin: gh can't find the PR, whatever account is signed in
    const merge = hook({
      tool_name: 'Bash',
      cwd: d,
      tool_input: { command: 'sh scripts/gh.sh pr merge 99999 --squash' },
    });
    expect(merge?.hookSpecificOutput.permissionDecision).toBe('deny');
  });

  it('the Claude Code hook asks instead of failing open when its input is broken', () => {
    const r = spawnSync(process.execPath, ['scripts/guards/claude-hook.ts'], {
      input: 'not json',
      encoding: 'utf8',
    });
    const parsed = JSON.parse(r.stdout) as { hookSpecificOutput: { permissionDecision: string } };
    expect(parsed.hookSpecificOutput.permissionDecision).toBe('ask');
  });

  it('the pre-push hook refuses a push to main that GitHub already has', () => {
    const d = repo();
    const sha = execFileSync('git', ['-C', d, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const r = spawnSync(
      process.execPath,
      [join(process.cwd(), 'scripts/guards/git-hook.ts'), 'pre-push', 'origin'],
      {
        cwd: d,
        input: `refs/heads/main ${sha} refs/heads/main ${sha}\n`,
        encoding: 'utf8',
      },
    );
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('merged PR');
  });

  it('the git hooks are executable shell scripts that call the guard', () => {
    for (const h of ['.githooks/pre-commit', '.githooks/pre-push']) {
      expect(spawnSync('sh', ['-n', h]).status).toBe(0);
      expect(statSync(h).mode & 0o111).not.toBe(0);
      expect(readFileSync(h, 'utf8')).toContain('scripts/guards/git-hook.ts');
    }
  });
});
