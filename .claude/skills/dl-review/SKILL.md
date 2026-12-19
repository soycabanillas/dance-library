---
name: dl-review
description: Independent review of a Dance Library pull request before the merge gate, following docs/process.md § 6 (item 11). Starts fresh reviewers that did not write the code - a rules reviewer on the Fable model for every PR and, when the PR has code, the built-in /code-review in its own subagent - which post their raw findings on the PR. The building session then fixes each finding or says why not, and the PR description lists them with the reviewed commit. Use from every build skill once npm run verify passed and every commit is pushed, before asking for "merge", or on /dl-review <PR number>.
---

# Independent review

Runbook: docs/runbook.md › Independent review. Rules: `docs/process.md` § 6 (item 11) and § 11.

The session that built the change runs this skill, but **it doesn't review**: fresh subagents do, given only the PR,
the repository and the rules, never this conversation, your summary or your reasons. The guard on `gh pr merge`
refuses the merge until `npm run check:pr -- <N>` passes for the PR's head (§ 11).

## 0. When

- After `npm run verify` passed and **every commit meant for the PR is pushed**: the version bump and changelog,
  screenshot pictures downloaded from CI. CI may still be running; if it then fails, the fix is a new commit with a
  delta review (step 4). A commit after the review always needs a delta review.
- Find the PR: `sh scripts/gh.sh pr view <N> --json number,headRefOid,files,title,isDraft`. Note the head commit
  `H` (full sha) and the base `B`: for a full review, `git merge-base origin/main H` after `git fetch`; for a delta
  review (step 4), the last reviewed commit `X`.
- **The reviewers' checkout:** a detached worktree of exactly `H`, outside the repository, so the reviewers see
  only the reviewed commit and your own work can go on:
  `git worktree add --detach <scratchpad>/review-<N>-<H short> <H>`, then link your `node_modules` into it
  (`ln -s "$PWD/node_modules" <path>/node_modules`; git ignores the link), so reviewers can run read-only scripts
  such as `node scripts/check-titles-only.ts`. CI runs the tests. Remove it at the end
  (`git worktree remove <path>`: the link goes, your `node_modules` stays).
- **Kind:**
  - **docs-only:** every file that any commit on the branch changed ends in `.md` (docs, README, CHANGELOG,
    skills' `SKILL.md`), with renames counted under both names, and fewer than 100 files changed (GitHub lists only
    the first 100). A code file added and removed again still makes it code. When unsure, run
    `npm run check:pr -- <N>` after the rules review: it says whether a bug review is needed. Only the rules
    reviewer runs.
  - **code:** anything else. Both reviewers run. `/code-review` runs at `high` when the PR changes what the app runs
    (`npm run check:release -- --base origin/main` says "changes the app"), else at `medium`. `max` and `ultra`
    only when the user asks for them.

## 1. Rules reviewer (every PR)

- Agent tool: `subagent_type: "general-purpose"`, **`model: "fable"`** (the user chose a different model from the
  builder), description `Rules review PR <N>`.
- Prompt: the text of `.claude/skills/dl-review/reviewer-brief.md` with its `{{…}}` placeholders filled in:
  `{{PR}}`, `{{HEAD}}` (full sha), `{{BASE}}`, `{{WORKTREE}}` (the reviewers' checkout above), `{{IDS}}` (the
  requirement IDs from the PR title, or "none"), `{{KIND}}` (docs-only or code). Drop the file's first comment. Add
  nothing else.
- It reads the repository at `{{WORKTREE}}` without changing it and posts its raw findings on the PR as a comment
  whose first line is `<!-- dl-review:rules:<H> -->` and whose second line starts with `**Rules review**`. The merge
  check counts a marker only there. Its final message repeats them.

## 2. Bug reviewer (PRs with code)

- Agent tool: `subagent_type: "general-purpose"`, no `model` (it runs on the builder's model; `/code-review` starts
  its own reviewers), description `Bug review PR <N>`.
- **Full review:** it works in the reviewers' checkout of `H` and runs `/code-review <level> <branch>` (the PR's
  branch, whose tip is `H`, compared with `origin/main`).
- **Delta review** (step 4): `/code-review` takes a branch or PR, not a range, so it gets a checkout of the last
  bug-reviewed commit `X` with the changes since then applied and not committed, and reviews those:
  `git worktree add --detach <scratchpad>/review-<N>-<H short>-bugs <X>`, then in it
  `git diff --binary <X> <H> | git apply --index`. Check `git diff --quiet <H>` (the files are exactly `H`'s). If
  `main` or the base was merged into the branch since `X`, do a full review instead: the diff would carry their
  changes.
- Prompt (`<what>` is `the PR's branch <branch>, whose tip is <H>, compared with origin/main` for a full review, or
  `the uncommitted changes: the commits from <X short> to <H short>` for a delta review; `<args>` is
  `<level> <branch>` or just `<level>`):

  > You review a pull request for bugs. You did not write it. Work in `<checkout>` and change nothing there (no
  > edits, no commits, no `git checkout`, no `git stash`). Run the skill `/code-review` with the arguments `<args>`:
  > it reviews `<what>`. If it says it reviewed anything else, write that at the top of your comment. Then post its
  > findings, exactly as it reported them (or "No findings."), as one PR comment: write a file in your scratchpad
  > whose first line is `<!-- dl-review:bugs:<H> -->` and whose second line is
  > `**Bug review** (/code-review <level>, fresh subagent) of <range>` (`<H short>`, or `<X short>..<H short>`), then
  > the findings, and run `sh scripts/gh.sh pr comment <N> --body-file <file>` from `<checkout>`. Run `gh` only as
  > `sh scripts/gh.sh`. Answer with the same findings.

- Don't push to the branch while the reviews run: its tip must stay `H`.

## 3. Check the reviewers changed nothing

- In the reviewers' checkout, `git status --porcelain` is empty and `git rev-parse HEAD` is still `H`; in a delta
  bug checkout, `HEAD` is still `X` and `git diff --quiet <H>` still passes. Your own worktree is as you left it. If
  not, undo nothing yourself: tell the user what changed. Then remove the reviewers' checkouts
  (`git worktree remove --force` for the delta bug checkout, whose changes are uncommitted by design).
- Both comments are on the PR: `sh scripts/gh.sh pr view <N> --json comments`.

## 4. Act on the findings

- For each finding: **fix it** in a new commit, or **write why not** (a false alarm, out of scope: then propose it
  as a follow-up). Never argue in PR comments; the description's table is the answer.
- Run `npm run check:fast` (and `npm run verify` if the fixes touch the app), push, wait for CI.
- **Delta review:** commits after the reviewed one need a review of just those commits (`{{BASE}}` = the reviewed
  commit), by the same reviewers (the bug reviewer only if the new commits have code). The merge check accepts the
  latest bug review when the branch changed only Markdown since it. A clean merge of `main` or of the PR's base
  doesn't count; a rename of code to `.md`, edits made inside a merge, and a merge of any other branch do
  (`docs/process.md` § 11, note 5).
  - After fix commits: **one more round at most.** Findings left after it go to the user at the merge gate.
  - A clean merge of `main`, or of the PR this one is stacked on, gets the rules reviewer alone and doesn't count
    as that round.

## 5. Record it in the PR

- Fill in the description's `## Independent review` section (`.github/pull_request_template.md`), then
  `sh scripts/gh.sh pr edit <N> --body-file <file>`:
  - `Reviewed commit: <H>`: the head the last review covered; it must be the PR's head.
  - `Reviewers:` rules (Fable, fresh subagent); bugs (`/code-review <level>`, fresh subagent) or "not run
    (docs only)".
  - One line per finding: what it said (short), then **Fixed in `<sha>`** or **Not fixed: <why>**. "No findings"
    when there were none.
- `npm run check:pr -- <N>` must pass; it prints the head it checked. The merge names that head
  (`--match-head-commit <H>`, `/dl-deploy`), so nothing pushed later can slip in. Then go back to the build skill's
  merge gate, and tell the user the counts: found, fixed, not fixed (with the reasons).
- Each PR that adds a rule (a check, a convention) also adds it to `reviewer-brief.md` › "Rules added since", so the
  next reviews check it.
