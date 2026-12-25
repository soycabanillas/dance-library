---
name: dl-review
description: Independent review of a Dance Library pull request before the merge gate, following docs/process.md § 6 (item 11 and "What happens to the findings"). Starts fresh reviewers that did not write the code - a rules reviewer on a model other than the session's (the first of Fable, Opus and Sonnet that isn't the session's own) for every PR and, when the PR has code, the built-in /code-review in its own subagent - which post their raw findings on the PR. The building session then fixes every serious finding the PR caused and has the fix reviewed, puts what is left in a GitHub issue, and lists each finding in the PR description with the reviewed commit. Use from every build skill once npm run verify passed and every commit is pushed, before asking for "merge", or on /dl-review <PR number>.
---

# Independent review

Runbook: docs/runbook.md › Independent review. Rules: `docs/process.md` § 6 (item 11, and "What happens to the
findings") and § 11.

The session that built the change runs this skill, but **it doesn't review**: fresh subagents do, given only the PR,
the repository and the rules, never this conversation, your summary or your reasons. The guard on `gh pr merge`
refuses the merge until `npm run check:pr -- <N>` passes for the PR's head (§ 11).

## 0. When

- After `npm run verify` passed and **every commit meant for the PR is pushed**: the version bump and changelog,
  screenshot pictures downloaded from CI. CI may still be running; if it then fails, the fix is a new commit with a
  delta review (step 4). A commit after the review always needs a delta review.
- **Before the first round**, so it finds less (most first-round findings in #4 to #70 were of these kinds):
  - the description is complete and true for the head, apart from the review section;
  - every behaviour the code adds has a criterion (or is a question for the user), and every criterion a test;
  - you searched the docs and skills for what the change renames, adds or removes (commands, files, steps, screens);
  - for code that keeps state or talks to a drive, a process or the network: what if it stops half-way, fails, meets
    data of the previous release, or runs twice at once? Each answer is a test or a line in the description.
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

- Agent tool: `subagent_type: "general-purpose"`, description `Rules review PR <N>`, and a **model other than this
  session's** (the user's choice): the first of **`"fable"`, `"opus"` and `"sonnet"`** that isn't this session's own
  model and can be used. So `"fable"` normally; `"opus"` when this session runs on Fable; and when Fable's limit is
  used up, `"opus"`, or `"sonnet"` if this session runs on Opus (tell the user, who may prefer to wait for Fable).
  The same model for every round of a PR when it can be.
- Prompt: the text of `.claude/skills/dl-review/reviewer-brief.md` with its `{{…}}` placeholders filled in:
  `{{PR}}`, `{{HEAD}}` (full sha), `{{BASE}}`, `{{WORKTREE}}` (the reviewers' checkout above), `{{IDS}}` (the
  requirement IDs from the PR title, or "none"), `{{KIND}}` (docs-only or code), `{{MODEL}}` (Fable, Opus or
  Sonnet). Drop the file's first comment. Add nothing else.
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
- If the bug review's comment says `/code-review` read something else than it was given: the whole branch at `H`
  (the findings' lines are `H`'s) covers a delta of it; anything else doesn't, so run it again. Say in the
  description what it read.

## 4. Act on the findings

The rule is `docs/process.md` § 6 › What happens to the findings. Never argue in PR comments; the description is the
answer.

**The two labels** come from the reviewer, and you never lower them:

- How bad: `serious` (rules reviewer) and `important` (`/code-review`) are **serious**; `nit` is **small**. In a PR
  whose earlier rounds were under the old words, `blocking` and `should` are serious. Don't dig out the nits
  `/code-review` leaves out of its result.
- Whose: `older` (rules reviewer) and `pre_existing` (`/code-review`) are **older**; everything else is **this
  PR's**, also when you think `main` had it. A `pre_existing` finding is serious. You will seldom see one: on Fable
  and recent Opus models, `/code-review` leaves bugs that were there before the change out of its result below the
  `max` level, and this skill doesn't pass `--include-pre-existing`. When one is reported in a delta round:
  `/code-review` reads only the new commits there, so it calls the PR's own earlier commits pre-existing too. Check
  each such finding with `git show origin/main:<file>`, and when `main` doesn't have the problem (or you can't
  tell), it is this PR's.

**Each finding:**

- **Serious, this PR's: fix it.** Don't ask the user whether to, and never leave it "for a follow-up".
  1. A test that fails first (a finding about docs needs none).
  2. Fix the whole kind of case, not only the one named: where else does the same reasoning apply (a step earlier or
     later, another way in, another drive or browser, a failure half-way)? If you choose another fix than the one
     the reviewer describes, say why in the description.
  3. Read the fix's own diff as a reviewer would, then `npm run check:fast` (`npm run verify` if it touches the
     app), push, wait for CI. In #4 to #70, about 7 in 10 serious findings after the first round came from fix
     commits, many pushed minutes after the review.
- **Small, this PR's:** fix it in the same commit as the serious ones. In a round with nothing serious, either fix
  that round's small findings in **one** last commit, or leave them. That commit gets its delta review: small
  findings of that review aren't fixed, and a serious one is fixed like any other (the rounds go on, and that
  review counts as one). A small finding you leave goes to the issue.
- **Older:** no fix here. It goes to an issue.
- **The user's to decide:** a fix that needs a new or changed acceptance criterion, a choice between behaviours they
  would notice, or the kind of change (fix or requirement change). Ask at once, in one message for the whole round,
  with the criterion's words as you'd write them, and go on with the fixes that don't depend on the answer. The
  criterion goes into the spec after their OK. Their answer says how it is fixed. If they say to leave it as it is,
  record the answer in the description (**Asked: …**) and do nothing more; if they say "later", it goes to the
  issue.
- **False alarm** (the finding is wrong: nothing needs changing): write why in the description, with the test or
  the lines that show it. A serious finding answered this way needs the rules reviewer's check of your reason, and
  the merge-gate message names it. If the reviewer reports the finding again, it stands: fix it.
- **About the description only:** edit the description. No commit, no round.

**Before each further round, write this round's answers into the description's review section** (step 5), so the
rules reviewer can check each "Not fixed" reason against the code.

**Rounds:**

- **Delta review:** commits after the reviewed one need a review of just those commits (`{{BASE}}` = the reviewed
  commit), by the same reviewers (the bug reviewer only if the new commits have code). That is a round. The merge
  check accepts the latest bug review when the branch changed only Markdown since it. A clean merge of `main` or of
  the PR's base doesn't count; a rename of code to `.md`, edits made inside a merge, and a merge of any other branch
  do (`docs/process.md` § 11, note 5).
- **The review ends** with the first round that finds nothing serious of this PR's.
- **The fourth round still finds one:** stop before fixing it and ask the user how to go on. Say what each round
  found (counts), what keeps coming and why, the three ways on (keep fixing, take the unstable part out of the PR,
  build it another way) and which you recommend. Then do what they say; after "keep fixing", ask again after each
  later round that still finds one.
- A clean merge of `main`, or of the PR this one is stacked on, gets the rules reviewer alone and isn't a round.
- **A serious finding answered as a false alarm, with no round to follow:** run the rules reviewer once more at the
  same head, with `{{BASE}}` = `{{HEAD}}`. It has no new commits to read, only your answers. This isn't a round.

**What's left goes into an issue, before the merge gate:**

- One issue for the PR, titled "Left from the review of #<N>: <area>"
  (`sh scripts/gh.sh issue create --title "…" --body-file <file>`), with one checkbox line per finding: what and
  where, in your words, and which round found it. Nothing personal in it (§ 10).
- An older serious bug gets its own issue, so `/dl-fix-bug <number>` can start from it. If it needs a criterion,
  say so in it: it will be a `/dl-change-requirement`.
- Each issue gets one priority and one kind with `--label`, as `docs/process.md` § 4 defines them: the kind is
  `bug` when the app does something wrong and `tooling` for a check, a script, a guide or a skill; a leftovers issue
  takes the highest priority among its findings, and that finding's kind.
- Nothing left: no issue. So each finding ends in one of four ways: fixed, left as it is on the user's word,
  answered as a false alarm, or in an issue.

## 5. Record it in the PR

- Fill in the description's `## Independent review` section (`.github/pull_request_template.md`), then
  `sh scripts/gh.sh pr edit <N> --body-file <file>`:
  - `Reviewed commit: <H>`: the head the last review covered; it must be the PR's head.
  - `Reviewers:` rules (the model, fresh subagent); bugs (`/code-review <level>`, fresh subagent) or "not run
    (docs only)".
  - One line per finding, by round: what it said (short), `serious` or `small`, `older` if so, then one of
    **Fixed in `<sha>`**, **Later: #<issue>**, **Not fixed: <why it's a false alarm>**, **Asked: <the user's
    answer>** (for one they said to leave as it is). "No findings" when there were none.
- Fill in `## Left for later`: "Nothing.", or a list with one entry per issue (`- #12: what it holds`). The merge
  check refuses an entry that names no issue, a line that isn't a list entry, a line of that section that starts
  with `Issue: #12`, and a description with that heading twice. It reads that section only, so two things are yours to
  check by reading the description once more:
  - every issue of a **Later: #…** answer above has its entry, and "Nothing." stands only when there is no such
    answer;
  - no `Issue:` line of the description names one of these issues (the deploy would close it as released).
- Neither the description nor the PR's title may make the merge close an issue: a closing word ("fixes", "closes",
  "resolves") before a number does, also inside a quoted example. After editing the description,
  `sh scripts/gh.sh pr view <N> --json closingIssuesReferences` must list none; the merge check refuses otherwise.
  Two places nothing checks, so read them: the title (it becomes the first line of the squash commit), and code
  spans, code blocks and comments of the description (GitHub may not list a closing word there, while the squash
  commit holds it as plain text). Write a closing word before a number in neither.
- `npm run check:pr -- <N>` must pass; it prints the head it checked. The merge names that head
  (`--match-head-commit <H>`, `/dl-deploy`), so nothing pushed later can slip in. Then go back to the build skill's
  merge gate, and tell the user the counts: found, fixed, left (with the issue numbers), and each serious finding
  you answered as a false alarm. No question about whether to fix something.
- Each PR that adds a rule (a check, a convention) also adds it to `reviewer-brief.md` › "Rules added since", so the
  next reviews check it.
