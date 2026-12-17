---
name: dl-review
description: Independent review of a Dance Library pull request before the merge gate, following docs/process.md § 6 (item 11). Starts fresh reviewers that did not write the code - a rules reviewer on the Fable model for every PR and, when the PR has code, the built-in /code-review in its own subagent - which post their raw findings on the PR. The building session then fixes each finding or says why not, and the PR description lists them with the reviewed commit. Use from every build skill once CI is green, before asking for "merge", or on /dl-review <PR number>.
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
  `H` (full sha) and the base (`origin/main` after `git fetch`, or the reviewed commit for a delta review).
- **The reviewers' checkout:** a detached worktree of exactly `H`, outside the repository, so the reviewers see
  only the reviewed commit and your own work can go on:
  `git worktree add --detach <scratchpad>/review-<N>-<H short> <H>`. It has no `node_modules`; reviewers read, CI
  runs the checks. Remove it at the end (`git worktree remove <path>`).
- **Kind:**
  - **docs-only:** every changed file ends in `.md` (docs, README, CHANGELOG, skills' `SKILL.md`). Only the rules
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
  that starts with `<!-- dl-review:rules:<H> -->`. Its final message repeats them.

## 2. Bug reviewer (PRs with code)

- Agent tool: `subagent_type: "general-purpose"`, no `model` (it runs on the builder's model; `/code-review` starts
  its own reviewers), description `Bug review PR <N>`. Prompt:

  > You review a pull request for bugs. You did not write it. Work in `<WORKTREE>` (a detached checkout of the
  > PR's head `<H>`) and change nothing there (no edits, no commits, no `git checkout`). Run the skill
  > `/code-review` with the arguments `<level> <branch>`: the PR's branch, whose tip is `<H>`, compared with
  > `origin/main`. Then post its findings, exactly as it reported them (or "No findings."), as one PR comment:
  > write a file in your scratchpad that starts with the line `<!-- dl-review:bugs:<H> -->`, then
  > `**Bug review** (/code-review <level>, fresh subagent) of <H short>`, then the findings, and run
  > `sh scripts/gh.sh pr comment <N> --body-file <file>` from `<WORKTREE>`. Run `gh` only as `sh scripts/gh.sh`.
  > Answer with the same findings.

- Don't push to the branch while the reviews run: its tip must stay `H`.

## 3. Check the reviewers changed nothing

- In the reviewers' checkout, `git status --porcelain` is empty and `git rev-parse HEAD` is still `H`; your own
  worktree is as you left it. If not, undo nothing yourself: tell the user what changed. Then remove the reviewers'
  checkout.
- Both comments are on the PR: `sh scripts/gh.sh pr view <N> --json comments`.

## 4. Act on the findings

- For each finding: **fix it** in a new commit, or **write why not** (a false alarm, out of scope: then propose it
  as a follow-up). Never argue in PR comments; the description's table is the answer.
- Run `npm run check:fast` (and `npm run verify` if the fixes touch the app), push, wait for CI.
- **Delta review:** commits after the reviewed one need a review of just those commits (`{{BASE}}` = the reviewed
  commit), by the same reviewers (the bug reviewer only if the new commits have code).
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
- `npm run check:pr -- <N>` must pass. Then go back to the build skill's merge gate, and tell the user the counts:
  found, fixed, not fixed (with the reasons).
- Each PR that adds a rule (a check, a convention) also adds it to `reviewer-brief.md` › "Rules added since", so the
  next reviews check it.
