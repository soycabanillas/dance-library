# How Dance Library changes (from 1.0.0 on)

The protocol every feature, fix and update follows, for the app's whole lifetime. Claude follows it through the
project skills in `.claude/skills/`; `docs/runbook.md` is the same procedures written for you. The build phases
(1–3) are history: their diary is in `docs/history/`.

## 1. Who decides what

- **You** decide what the app should do, and when a change goes live. There are two stops, called gates:
  - **Spec gate:** Claude writes the requirement and its acceptance criteria, shows them, and waits for your OK
    before writing code or tests. When the change shows on a screen, it comes with a mockup you can click through on
    the phone and the Mac (`docs/mockups.md`).
  - **Merge gate:** Claude builds and tests on a branch, opens a pull request (PR) and waits. Nothing is merged or
    deployed until you say **"merge"** in the chat.
- **Claude** does the rest: branch, tests, code, PR, CI, an independent review of the PR by fresh reviewers
  (`/dl-review`, § 6), and after your "merge": merge, deploy, tag, health check and closing the
  issue. From the Claude desktop app, you run the deploy's one command in Terminal (§ 8).

## 2. Kinds of change

| Kind                   | What it is                                                            | Spec gate | Merge gate | Version | Deploy | Skill                     |
| ---------------------- | --------------------------------------------------------------------- | --------- | ---------- | ------- | ------ | ------------------------- |
| **Feature**            | Something new the app does: a new requirement ID                      | yes       | yes        | minor   | yes    | `/dl-new-feature`         |
| **Requirement change** | An existing requirement should work differently                       | yes       | yes        | minor   | yes    | `/dl-change-requirement`  |
| **Bug fix**            | The app doesn't do what its spec says                                 | no ¹      | yes        | patch   | yes    | `/dl-fix-bug`             |
| **Small change**       | Wording, layout, a refactor, a test: nothing a spec describes changes | no ¹      | yes        | patch ² | yes ²  | `/dl-small-change`        |
| **Dependency update**  | npm packages, Node, Playwright browsers                               | no        | yes        | patch   | yes    | `/dl-update-dependencies` |
| **Rollback**           | Go back to the previous release                                       | —         | — ³        | —       | yes    | `/dl-rollback`            |

1. If the fix or change turns out to need a different behaviour than the spec says, Claude stops and it becomes a
   **requirement change**, with the spec gate.
2. A change that touches only docs, skills, tests, CI or hooks (nothing the app runs) gets no version and no
   deploy: after the merge, the main checkout just pulls it.
3. A rollback needs no "merge", because it only goes back to code you already approved. Claude still asks before
   restoring the database from the pre-deploy copy (see § 8).

Every kind that opens a PR runs `/dl-review` before the merge gate (§ 6, item 11).

Maintenance has its own skills: `/dl-maintenance` (the monthly health check and drift audit), `/dl-fix-downloads`
(yt-dlp or gallery-dl broke), `/dl-cleanup` (old worktrees, branches and mockup pages), `/dl-troubleshoot` and
`/dl-restore-library`. They change no code by themselves; anything they find that needs code goes through one of the
kinds above.

**Every project skill's name starts with `dl-`**, so typing `/dl-` in Claude Code lists them all. They live in the
repository (`.claude/skills/dl-*/SKILL.md`), so every worktree and every clone has them. A test checks that each
skill has the prefix and is named in `docs/runbook.md`, and that the runbook names no skill that doesn't exist.

## 3. Where work happens

- **Never on `main`.** Every change is made on its own branch in a git worktree under `.claude/worktrees/`, then
  merged through a PR. The main checkout (`~/Developer/DanceVideos`) stays on `main`; the running app is served from
  it, and only the deploy and rollback scripts change what it has checked out.
- **Branch names:**
  - A session that Claude Desktop starts with a worktree already has a branch (`claude/<name>`): keep it.
  - A branch Claude creates itself is named `<kind>/<issue>-<slug>`, for example `feat/12-show-version`,
    `fix/15-upload-stalls`, `change/clip-titles`, `deps/2027-01`, `docs/runbook-typo`.
- **PR titles** say the kind and the change in plain words, with the requirement IDs:
  `feat: show the running version (MAC-3)`, `fix: uploads stall after a dropped connection (PHN-2)`.
- **One change per PR**, and one PR deployed at a time. Each PR is squash-merged, so `main` has one commit per
  change, whose message is the PR's title and description.

## 4. Issues (the backlog)

- Ideas and bugs live as **GitHub Issues** in the private `dance-library` repository. The Feature and Bug templates
  are short enough to fill in on a phone.
- `/dl-new-feature 12` or `/dl-fix-bug 15` starts from issue #12 or #15: Claude reads it with `gh issue view`.
- The PR description says `Issue: #12` (not "Closes", so merging alone doesn't close it). The deploy closes the
  issue with a comment naming the release. It reads only the numbers listed right after `Issue:` or `Issues:`
  (`Issues: #12, #15`), not those in the text after them, and never closes a pull request. A PR whose description
  or linked issues would make GitHub close an issue is refused at the merge: a closing word such as "fixes" before a
  number counts even inside a quoted example, so write none, in the title either (§ 11, note 5 says what the check
  can't see).
- An issue may contain personal details you typed on the phone. Claude never copies those into the repository or
  the PR (§ 10).
- What a review leaves (§ 6 › What happens to the findings) goes into an issue before the merge gate: one per PR,
  titled "Left from the review of #N: …", with one line per finding. An older serious bug gets an issue of its own,
  so `/dl-fix-bug <number>` can start from it.
- Every open issue has one **priority** and one **kind**, as GitHub labels. Whoever opens an issue sets both; an
  issue opened from the phone gets them from the first session that reads it. Work is picked by priority, and you
  can move an issue to another priority at any time.
  - **`P1`:** it can lose or strand files, can let a private name into the repository in an everyday case, or
    gets in the way of every release.
  - **`P2`:** the app does something wrong at an ordinary window size and with ordinary settings; a spec and the
    app disagree; the privacy check can miss a private name, however rare the case; a tool fails or does something
    wrong in ordinary work (a test that fails now and then, a deploy that closes the wrong issue); or a feature you
    asked for.
  - **`P3`:** nothing is wrong today. A check or guard other than the privacy check lets through, or refuses, a
    form that nobody writes today; the app looks wrong only at an unusual window size, zoom or font setting; a test
    is missing; a review left something small.
  - An issue with several findings, such as "Left from the review of #N", takes the highest priority among them,
    and the kind of the finding that has it (of the first one, when several do). A finding that could be `P2` or
    `P3` is `P3`.
  - **Kinds**, one per issue: `bug` (the app does something wrong), `feature`, `spec` (a spec and the app
    disagree, and you decide which one changes), `tests` (missing tests) and `tooling` (checks, guards, deploy,
    scripts, guides and skills, not the app: a bug in one of them is `tooling`, not `bug`).
  - A checklist of things only you can do by hand has neither.

## 5. Requirement IDs after 1.0.0

- **IDs are per area** (`ADD`, `MAC`, `COL`, …; the areas are the sections of `docs/requirements.md`). A new
  requirement gets **the next free number in its area**: after `MAC-2` comes `MAC-3`. IDs are never reused, even
  after a requirement is removed.
- **New requirements go in § 12 "Since 1.0.0"** of `docs/requirements.md`, under their area's name, marked with the
  version that adds them: `**MAC-3** _(added in 1.1.0)_ …`. The phase sections (§ 3–5) stay as they were built.
- **Changing a requirement** edits it where it is, marks it `_(changed in 1.4.0)_`, and adds one line to § 12's
  change list saying what changed and why. Its acceptance criteria and tests change in the same PR.
- **Removing a requirement** strikes it through and marks it `_(removed in 2.0.0)_`; its criteria and tests go in
  the same PR.
- A **new area** gets a three-letter code, a heading in § 12 and a spec file `docs/specs/<area>.md`.
- **Acceptance criteria** go in `docs/specs/<area>.md` under `### <ID> — <title>`, each with its number (below) and
  written so that a test can check it.
- **While a feature is being built**, the spec commit lists its new IDs in the Deferred table of `docs/plan.md` as
  `In progress (<branch>)`, so the traceability check passes. The commit that adds their tests removes the row. CI
  runs `npm run trace -- --release`, which fails on any `In progress` row, so it can't be merged that way.

### Numbered criteria

Every spec file numbers its acceptance criteria, and `npm run trace` checks each one (`scripts/lib/criteria.ts`). The
line `<!-- criteria -->` under the file's title says so; a spec file with requirements and without it is refused, so
a new area's file starts with it.

- **Each bullet under `### ID — title` is one of three things:**
  - a **criterion**: it starts with its number in backticks, `` `ORG-4.1` ``: the requirement's ID, a dot and a
    number from 1. Its sub-bullets are all criteria (each with a number) or all details of it (none with one). A
    criterion with numbered sub-bullets still says something checkable itself;
  - a **note**: it starts with `Note:` (the user's own steps, a design decision); it isn't checked;
  - a **group label**: no number, and every sub-bullet is a criterion (`**Limits:**`).

  Text that isn't a bullet, a heading without an ID and a tab-indented bullet don't go inside a requirement's
  section (the check refuses them). Bullets before the first `### ID` heading (the words a file defines) aren't
  criteria.

- **Numbers are never reused**, like requirement IDs: a new criterion takes the next number of its requirement, and
  a removed one's number stays unused. A number is used once in the whole repository.
- **Numbering never rewords a bullet.** A bullet that holds several checks is split only where a sentence or a
  semicolon ends, and a subject that has to be repeated goes in brackets: `` `ORG-4.1` I can add, rename, reorder
and delete groups; `` then `` `ORG-4.2` [I can] add, rename, move (change parent), reorder, merge and delete
values. `` The PR lists every split.
- **Test titles cite criteria:** `it('ORG-4.2, ORG-4.4: merging A into B …')`. A unit or integration title cites
  criteria, never the bare requirement ID. An E2E journey may keep the bare ID, which counts for the requirement
  only. A criterion is covered only by a title that cites it.
- **A criterion without a test**, or with a part no test checks, has its own row in the Deferred table of
  `docs/plan.md`, whose reason starts with:
  - `By hand: <where it's checked>`: no automated test can check it;
  - `Later: #<issue>`: a test will come, and the issue says what it checks;
  - `Bug #<issue>:` the app doesn't do it yet. The fix adds the failing test and removes the row (never `.skip`);
  - `In progress (<branch>)`: it's being built (as above).

  A row for a part says which part, after the prefix (`Later: #19: the status labels as shown`); `trace` can't tell
  a part from the whole, so the reviewer checks the row names something its tests don't. The PR that adds the
  missing test removes the row. A whole requirement is deferred only as `In progress (<branch>)`.

- **`docs/traceability.md`** lists each criterion under its requirement, with the tests that cite it or its
  deferral. `npm run trace` fails when the file is out of date: run `npm run trace:report` after changing a test
  title or a criterion.
- **A PR that numbers or renumbers existing criteria** changes test titles, not tests:
  - `npm run check:titles-only` shows that existing test files changed only their titles (and gained whole new
    tests). The reviewer runs it too;
  - a new test for something that already works is first seen failing: break the code on purpose, watch the test
    fail, undo the break. A PR comment records each break;
  - its merge gate fits on one screen: the number of criteria, of tests retitled and of tests added; the splits; the
    deferrals for the user to approve. `Later:` issues are opened once the user approves them.

## 6. Definition of done

A change is done, and its PR can ask for "merge", when all of these hold. The PR template repeats this list.

1. The requirement and its acceptance criteria say what the code does (features and requirement changes: approved
   at the spec gate).
2. Every criterion of a new or changed requirement has tests whose titles cite it (§ 5), and they were seen failing
   before the code was written (bug fixes: a test that reproduces the bug).
3. No test was weakened, skipped or deleted to get green. A test removed because its requirement changed is named
   in the PR.
4. `npm run verify` is green on the Mac (it runs everything, including what CI can't), and CI is green on the PR.
5. Compatibility rules hold (§ 9): new migrations only, the backup fixture untouched, the previous phone app still
   works.
6. User-visible text is in English and Spanish.
7. Docs that describe the change are updated: README for anything you do, `docs/architecture.md` or an ADR for a
   lasting technical decision, `docs/runbook.md` and the matching skill if a procedure changed.
8. If the app changes: the version is bumped in `package.json` and `CHANGELOG.md` has its entry (§ 7).
9. The PR description says what changed, why, what was tested where (Mac, CI, phones), decisions you should know
   about, and anything left. This is the change's permanent note (it becomes the squash commit's message).
10. Nothing personal is in the diff, the PR or the commit messages (§ 10).
11. **An independent review covers the PR's last commit** (`/dl-review`, below): the reviewers' raw findings are
    comments on the PR, and the description's "Independent review" section names the reviewed commit and says what
    became of each finding. No serious finding that the PR caused is left unfixed, and everything left for later is
    in an issue that the description's "Left for later" names.

### Independent review

The session that wrote a change doesn't judge it alone. Before every merge gate, `/dl-review` starts reviewers
that get only the PR, the repository and the rules, never the building conversation:

- a **rules reviewer** on every PR, on a model other than the session's (the first of Fable, Opus and Sonnet that
  isn't the session's own and can be used), following
  `.claude/skills/dl-review/reviewer-brief.md`: correctness, spec ↔ tests ↔ code, the architecture rules, the look
  and the text, compatibility (§ 9), privacy (§ 10), versions (§ 7), docs and skills up to date, and the
  description against the diff;
- a **bug reviewer**, the built-in `/code-review`, on PRs with code: at `high` when the app changes, at `medium` for
  tests and tooling. PRs that change only Markdown (docs, skills' text) get the rules reviewer alone.

Each reviewer posts its findings, as it wrote them, as a comment on the PR. Commits after the reviewed one get a
review of just those commits: that is a round. A clean merge of `main` (or of the PR a stacked one waits for) needs
only the rules reviewer and isn't a round.

### What happens to the findings

The reviewer gives each finding two labels. The session that built the change never lowers them.

- **How bad:** _serious_ (the app or a tool would do something wrong, lose or show wrong data; a rule of this
  document or of `CLAUDE.md` is broken, which includes a doc or skill that now says something untrue; a test was
  weakened or checks nothing; personal data) or _small_ (wording, comments, tidiness: nothing goes wrong if it
  stays). The rules reviewer writes `serious` or `nit`; `/code-review` writes `important` or `nit`.
- **Whose:** _this PR's_ (in what it adds or changes, or something that worked on `main` and no longer does) or
  _older_ (`main` has the same problem without this PR; the rules reviewer writes `older`, and `/code-review`
  writes `pre_existing`, which counts as serious). A finding the reviewer didn't mark as older is this PR's. So is
  a `pre_existing` one of a later round when `main` doesn't have the problem: there `/code-review` reads only the
  new commits, and calls the PR's own earlier ones pre-existing too. Such findings are rare: on Fable and recent
  Opus models, `/code-review` leaves bugs that were there before the change out of its result below the `max`
  level. So a later round reports on its new commits, and the earlier ones had their own round.

Then:

1. **Serious and this PR's:** fixed in this PR, with a test that failed first, and the fix is reviewed. Claude
   doesn't ask you whether to fix it.
2. **Small and this PR's:** fixed along with the serious ones. After a round with nothing serious, Claude may fix
   that round's small findings in one last commit, which gets its review. Small findings of that last review aren't
   fixed; a serious one is fixed like any other, and the rounds go on. A small finding that isn't fixed goes to an
   issue.
3. **Older:** not fixed in this PR. It goes to an issue.
4. **Yours to decide:** when a fix needs a new or changed acceptance criterion, or a choice between behaviours you
   would notice, Claude asks you at once, in one message, and goes on with the other fixes meanwhile. Your answer
   says how it is fixed. If you say to leave it as it is, the description records your answer and nothing more is
   done; if you say "later", it goes to an issue.
5. **False alarm:** when a finding is wrong (nothing needs changing), Claude writes why in the description, with
   the test or the lines that show it. For a serious finding, the rules reviewer checks that reason, in the next
   round or in a pass of its own; if it reports the finding again, the finding stands. The merge-gate message names
   each serious finding answered this way.
6. **Rounds:** the first reviews the whole PR, and each later one only the commits since. The review ends with the
   first round that finds nothing serious of this PR's. If the fourth round still finds one, Claude stops and asks
   you how to go on: keep fixing, take the unstable part out of the PR, or build it another way. It says which it
   recommends. If you say "keep fixing", it asks again after each later round that still finds one.
7. **Nothing is lost:** a finding ends in one of four ways: fixed, left as it is on your word (4), answered as a
   false alarm (5), or in a GitHub issue (§ 4). Before the merge gate, the description's "Left for later" lists the
   issues or says "Nothing"; `npm run check:pr` refuses anything else (§ 11, note 5).

At the merge gate you get the counts (found, fixed, left in which issue) and no question about whether to fix
something.

**Why.** Until #70 the rule was one more round after the fixes, with the rest shown to you. It didn't look at how
bad a finding was or who caused it. In the 28 PRs reviewed under it (#4 to #70):

- about 7 in 10 serious findings after the first round came from the fix commits, so every fix needs its review;
- unfixed findings were put to you in about 17 PRs, each wait took about an hour against 10 to 20 minutes for a
  round, and whenever they came from a second round you said "fix";
- known bugs were merged or moved to a follow-up (#66, #70), some without an issue;
- three PRs ran 9 to 13 rounds without asking, and two of them still had serious findings in the last one.

So a serious finding of the PR is always fixed, a small one never costs a round of its own, a fourth round that
still fails is a question about the approach and not about one more fix, and what is left has one place.

## 7. Versions, tags and the changelog

- **Semantic versions**, kept in `package.json`:
  - **major** (2.0.0): the backup format changes (`formatVersion`), or you must do something by hand to keep using
    the app (for example set up the phones again);
  - **minor** (1.2.0): a feature or a requirement change;
  - **patch** (1.1.1): bug fixes, small changes, dependency updates.
- **1.0.0** is the app as built in phases 1–3 (tag `v1.0.0` on commit `a958bb2`, deployed before versions existed;
  its `package.json` still says 0.1.0). This protocol and the version display (MAC-3) are **1.1.0**.
- **The PR bumps the version and writes the changelog entry**, as its last commit. CI checks that a PR changing what
  the app runs has a higher version than `main` and a matching `CHANGELOG.md` section.
- **The deploy tags the release** (`v1.1.0`) only after its health checks pass, and pushes the tag.
- **`CHANGELOG.md`** has one section per release, newest first: `## [1.1.0] - 2026-12-16`, then **Added**,
  **Changed**, **Fixed** or **Removed**. Each line says in plain words what you'll notice, with the requirement IDs:
  "Diagnostics shows which version is running on the Mac and on this device (MAC-3)." No internal jargon, no file
  names unless you'd type them, nothing personal. Changes that only touch docs, tests or tooling aren't listed.

## 8. Deploy and rollback

The running app is the login item `com.dancelibrary.app`, serving the main checkout on port 4747. Both scripts run
only in the main checkout. A session of the Claude desktop app can't leave its worktree, so it asks you to run the
command in Terminal, in `~/Developer/DanceVideos`, and checks the result afterwards; a session that can leave its
worktree runs it itself.

- **Deploy** (`npm run deploy`, in the main checkout, after the merge):
  1. **Preflight:** on `main`, nothing uncommitted, equal to `origin/main`, CI green for that commit, the version
     not yet tagged and present in `CHANGELOG.md`. A merge that changes nothing the app runs (§ 2, note 2) ends here:
     the checkout is up to date, nothing restarts, nothing is tagged, and its issues stay open until the next release.
  2. **Database copy:** `sqlite3 .backup` of `library.sqlite` into `<library>/.deploy-backups/`, named with the old
     and new versions and the time. The last 5 are kept.
  3. `npm ci` if `package-lock.json` changed since the running release.
  4. `scripts/launchd/install-login-item.sh`: build, render the plist, restart and wait for the app.
  5. **Health checks:** `/api/health` answers; `/api/version` shows the new version and commit; `/sw.js` and
     `/manifest.webmanifest` load; the app log has no errors since the restart.
  6. **Tag** `vX.Y.Z` with the changelog entry, push the tag, close the released issues.
  - If a health check fails, nothing is tagged, and the script prints the rollback command.
- **Rollback** (`npm run rollback`, in the main checkout) goes back to the previous tag:
  - The migration runner **skips applied migrations it doesn't know** (it only checks the ones it has), so an
    older release starts on a database that a newer one migrated. Because migrations only add (§ 9), the older code
    ignores the new tables and columns.
  - **No migration added since the previous tag:** copy the database, check out the previous tag (detached), `npm ci`
    if needed, reinstall, check health. Nothing is lost.
  - **A migration was added:** Claude asks you first, and recommends restoring the pre-deploy copy, because the
    newer release may have written data the older one misreads. Restoring loses what changed in the library since
    the deploy (the script lists it: videos added, edits made); video files added since then stay on disk and are
    listed. If you'd rather keep those changes, the rollback keeps the current database instead.
  - `main` isn't changed by a rollback. The fix comes as a new patch release through a normal PR; its deploy checks
    out `main` again.

## 9. Compatibility rules

- **Migrations are append-only and additive.** Never edit or delete a migration once it is on `main` (the hooks
  refuse it; on its own branch it can still be fixed); add `NNNN_name.sql` and
  run `npm run migrations:lock`. Within one release a migration only adds tables, or columns with defaults. Dropping
  or renaming something the previous release reads takes two releases: stop using it first, remove it in a later
  release. This is what makes a rollback by one release safe.
- **The backup format is versioned** (`backup-manifest.json` → `formatVersion`). `tests/fixtures/backup-v1/` never
  changes, and restoring it, and every later format's fixture, must keep working. A new format is a major version
  with its own new fixture.
- **The previous phone app keeps working for at least one release.** A phone can keep running the app it stored
  (service worker) while the Mac runs a newer one: when it's offline, or when the app stayed open across a deploy.
  So the server keeps accepting the previous release's requests:
  - new request fields are optional, with the old behaviour as the default;
  - an endpoint, or a field the previous release sends or reads, is removed or renamed only in a later release than
    the one that stopped using it;
  - responses only gain fields;
  - stored offline copies (cache names, media URLs) stay readable, or the new app moves them.
    The PR description says how the change keeps to this when it touches the API.

## 10. Privacy (the code is on GitHub)

The repository is private, but it is a copy of your project outside the Mac. These never go in the repository,
commits, issues, PRs, test fixtures, logs that get committed, or CI output:

- real Instagram or YouTube collection names, usernames, account names or IDs, post or video IDs from your
  collections, captions;
- cookies, tokens, keys, passwords;
- email addresses (other than the commit author's);
- your Tailscale machine name, tailnet name or `ts.net` address, and your Mac's or phones' names.

Tests use synthetic data (`tests/fixtures/`, `src/server/adapters/fakes/world.ts`); docs use placeholders like
`<mac>.<tailnet>.ts.net`. The commit hook checks staged changes against generic patterns (cookies, tokens, `ts.net`
names, emails) and against a private list of your own terms kept outside the repository (`.git/info/privacy-denylist`,
rebuilt by `npm run privacy:refresh`, which `/dl-maintenance` runs monthly). CI runs the generic patterns on the whole
tree. In a text, a term of your list is found whatever its capitals and, in Latin letters, with or without its accents
(`Canción` typed as `cancion`, `Straße` as `strasse`), so a term that without its accents is an ordinary word is found
where that word is. In other scripts nothing is taken off in a text. A term is looked for as a part of the text, so it
is also found inside a longer word. A term of fewer than 3 characters once compared (only accents, or signs nobody sees)
is ignored. In the list a line that starts with `#` is a comment: the refresh writes a term that starts with `#` or `@`
without that sign, and so do you when you add one by hand. The refresh leaves out the terms the repository already holds
in the text of a file, read as the check reads them, and lists them for you to check (a term that is only in a file's
name stays in the list, and the check notes that name). It also counts the terms that only the check's own two files
hold (they go into the list, and are for you to check there), the lines you wrote yourself that the repository holds,
and, after a refresh that failed, the kept terms it holds: the check refuses those lines. When the app or Tailscale
doesn't answer (a Tailscale that is stopped or signed out counts as not answering) it keeps the terms its part of the
list had, adds what did answer, and ends with an error: run it again once both answer. While one of them is off for good
(Tailscale signed out), every refresh ends so and only adds: take the names that are gone out by hand, between the
list's BEGIN and END lines. After merging a change to how the check compares terms, run `npm run privacy:refresh` once:
a term that was already in the list can now match a line of the repository, and the check refuses it until a refresh
that both answer takes the term out (or you do, by hand). Every line is read as written and with its addresses decoded,
as a browser reads them (`%C3%B3` is ó, and so is `%F3` in an older address; a `+` after a `?` is a space), so a name in
an address pasted from the browser is found too. The names of files and folders are checked as well, with any signs or
none between the words of a term (`lindy-friends`): of new and renamed files in the commit hook, of every tracked file
in CI. In a name every accent and mark goes, in any script (`ΜΑΡΙΑ` for `Μαρία`), and letters such as `ø` and `ß` are
read as `o` and `ss`, as in a text, so there a term is also found with other marks or none; that looser reading needs a
term of at least 3 letters or digits. A path that holds a finding is reported only as its length (`…(21)`). A term of
your private list can also be an ordinary name (a collection called like one of the app's parts), so the hook refuses it
in a new name only when no name in the last commit, or in a commit being merged, picked, reverted or rebased, holds it
yet (after `cherry-pick -n` or `merge --squash` git doesn't say which commit that is, so its names count as new). The
others, and all those in the whole tree, are only noted, as numbers, for a person to check: a real one is a leak to
rename. `--history` lists every one.

**Private Claude pages** (artifacts) are another copy outside the Mac: the guide `docs/working-with-claude.md`, and
the spec gate's mockups (`docs/mockups.md`). They follow the same rules. Before a page is created or updated, its
rendered HTML passes `npm run check:privacy -- --file <page.html>` (`--guide` for the guide,
below), which reads it as written and as the browser shows it (tags removed, `&amp;`, `%20` and a query's `+` decoded, a term wrapped over two lines found, also in the address of a link, an image or a form); `scripts/mockup.ts` runs that check itself
and leaves no file when it fails. A mockup shows sample data only, also when the idea came from an issue. Pages stay
private to you (Claude can't share them; you can, from claude.ai). Their addresses aren't committed: they are kept in
`.git/info/artifact-pages.json`, the guide's with the hash of what it was made from, so `/dl-deploy` can tell when
it's out of date. If Claude's page tools aren't available, the page is skipped and reported; it never blocks a gate or
a deploy.

**One exception, on the guide's page only:** its links open the documents in this repository on GitHub, and that
address holds the account's name. You asked for them (2026-12-22): the repository is private, and the page is only
opened from places that already know the account. `npm run check:privacy -- --guide <page.html>` lets through only
the exact address of a file or folder of this repository's `main`, with or without a `#heading` of letters, digits, `_`
and `-`, as the target of a link written as the page writes its links. The path and the heading are still checked, and the
name anywhere else on the page is still a finding. It also refuses a page with any markup the guide's template and
converter never write (a comment, `<xmp>`, `<noscript>`, `<iframe>`, CDATA, another declaration, a broken tag), where an
address may not be a link: `GUIDE_MARKUP` in `scripts/lib/repo-links.ts` lists what they write, and a new element goes
there too. Mockups, the repository, commits, issues and PRs have no exception: the guide's source keeps relative links
(`[docs/process.md](process.md)`), and `scripts/render-guide.ts` makes the address from `origin`. It stops, naming the
link, on one that isn't in the repository or that `--guide` would refuse (a heading with a dot, an apostrophe in the
path).

**Your GitHub account.** The repository is `dance-library` under your personal GitHub account. `gh` on this Mac may
have another account active, so:

- scripts and skills run `gh` through `sh scripts/gh.sh …`, which uses the token of the account that owns `origin`,
  whichever account is active;
- git uses a credential helper set in this clone's own git config, which asks `gh` for that account's token when
  pushing (no token is stored in a file);
- commits use your GitHub no-reply email (this clone's `user.email`). Commits made before 1.1.0 carry the Mac's
  automatic address; they stay as they are, because changing them would need a force-push.

`sh scripts/setup-clone.sh` sets the last two up in a new clone (for example on a new Mac).

## 11. What enforces this

| Rule                                                  | Git hooks (`.githooks/`) | Claude Code hooks (`.claude/settings.json`) | CI (GitHub Actions)       | Deploy script |
| ----------------------------------------------------- | ------------------------ | ------------------------------------------- | ------------------------- | ------------- |
| No commits or pushes to `main`                        | pre-commit, pre-push     | blocks `git commit`/`push` on `main`        | —                         | —             |
| No force-push                                         | pre-push ⁴               | blocks `--force`, `-f`, `+ref`              | —                         | —             |
| No bypassing hooks                                    | —                        | blocks `--no-verify`, `core.hooksPath`      | —                         | —             |
| Fast checks green to commit                           | pre-commit (~15 s)       | —                                           | everything                | CI green      |
| Committed migrations and `backup-v1` never change     | pre-commit               | blocks edits to those files                 | migrations lock test      | —             |
| Every requirement ID has spec + tests                 | pre-commit (`trace`)     | —                                           | `trace --release`         | —             |
| Numbered criteria each have a test or a reason (§ 5)  | pre-commit (`trace`)     | —                                           | `trace --release`         | —             |
| Layer rules (`docs/architecture.md`)                  | pre-commit (`lint`)      | —                                           | `lint`                    | —             |
| Colours and spacing (`docs/design.md`)                | pre-commit               | —                                           | `check:design`            | —             |
| Screens look as in their pictures (`docs/testing.md`) | —                        | —                                           | job "Screenshots (Linux)" | CI green      |
| Version + changelog when the app changes              | —                        | —                                           | `check:release`           | preflight     |
| Privacy patterns                                      | pre-commit               | —                                           | `check:privacy`           | —             |
| Merge only after your "merge"                         | —                        | `gh pr merge` asks for permission           | —                         | —             |
| Merge only a reviewed, green head ⁵                   | —                        | refuses `gh pr merge` until `check:pr`      | —                         | —             |
| Repository stays private                              | —                        | blocks `gh repo … --visibility public`      | —                         | —             |

⁴ A pre-push hook sees a force-push only as a non-fast-forward update; it refuses those to any branch.

⁵ Before `gh pr merge`, the hook asks GitHub (within 10 s) whether the PR is open, not a draft, green on its head,
and reviewed at exactly that head (`npm run check:pr -- <N>`, rules in `scripts/lib/pr-ready.ts`). If GitHub can't
be asked, or answers something unexpected, the merge is refused, never waved through. When the PR is ready it still
asks you to allow the merge.

- **The rules review** must name the head. **The latest bug review** (PRs with code) must name the head, or a
  commit after which the branch changed only Markdown. What changed is read from git in this clone:
  - a rename counts as both names, so code renamed to `.md` is code;
  - a clean merge of commits already on `main` or the PR's base counts as nothing; a merge's own edits (conflict
    fixes) and a merge of any other branch count.
- **Docs-only** (the rules review alone) needs GitHub's file list and git to agree that only Markdown changed.
- **"Left for later"** in the description says "Nothing", or is a list whose every entry names an issue
  (`- #12: what it holds`): § 6 › What happens to the findings. Without that section, with its heading twice, with
  an entry that names none, or with a line that isn't a list entry, the merge is refused. These issues stay open, so
  the deploy must not close them: a line that starts with `Issue: #12` may not stand in that section, a comment
  included. The check reads that section's words and nothing else:
  - it can't tell whether a number is an issue or an open one, nor read a sub-entry apart from the entry above it;
  - it doesn't compare the section with the review section's `Later: #12` answers, nor with an `Issue:` line
    elsewhere in the description. Prose can be written in too many ways for a check to compare it reliably, so
    filling both alike is a step of `/dl-review`, and you see both at the merge gate.
- **Merging closes no issue** (§ 4): the check asks GitHub which issues the merge would close, and refuses when
  there is one. GitHub decides that from the description (a closing word before a number, in any form) and from the
  issues linked to the PR by hand. Two places aren't covered and nothing checks them, so a closing word before a
  number belongs nowhere in the title or the description, quoted or not:
  - the PR's title, which becomes the first line of the squash commit;
  - a closing word in a code span, a code block or a comment of the description. GitHub may not count it for the
    PR, while the squash commit holds the description as plain text, where it may count (not tried).
- **The merge names the checked head** (`--match-head-commit <sha>`), so a commit pushed while you approve can't be
  merged. It goes through `scripts/gh.sh` of the folder the command runs in, the folder whose PR the check reads;
  the script ignores `GH_REPO`.
- **The guard reads the command as gh would:**
  - gh's options before the subcommand, and clustered short options;
  - a shell's own options (`bash -euo pipefail …`), and `. scripts/gh.sh` or `source scripts/gh.sh`;
  - the command string of `sh -c '…'`, `eval …` or `env -S '…'`, and the commands inside `$(…)`, backticks and
    `<(…)`;
  - commands after `if`, `then`, `do` and the like, and after `env`, `sudo`, `timeout 60`, `nice`, `xargs` and
    their options (`command -v sh` only looks a program up);
  - here-documents (`<<'EOF'`) as text, not commands, so a commit message or PR body may mention any command; in
    one with an unquoted delimiter the shell still runs `$(…)` and backticks, and so does the guard.
- **Refused:**
  - merging another repository's PR (`-R/--repo` anywhere, `GH_REPO=` on the command line, a PR URL: merge by
    number);
  - merging through `gh api` (REST `PUT …/pulls/<id>/merge`, GraphQL `mergePullRequest`), and changing a branch
    through it (`POST …/merges`, writes to `…/git/refs` or `…/contents`, GraphQL `enqueuePullRequest`,
    `createCommitOnBranch` and the like);
  - a GraphQL query the guard can't read: from a file, stdin, a variable or `$(…)`;
  - a `gh api` call that writes to an endpoint the shell fills in, or with a variable outside quotes (`$N`
    instead of `"$N"`), which may split into options;
  - a gh subcommand, or any word of `gh pr merge`, that the shell fills in (`gh pr $ACT`). The word after a
    command with no subcommand is fine (`gh browse "$F"`): `browse`, `help`, `status`, `version`, `completion`,
    `accessibility` (`a11y`), and `api`, whose endpoint has its own rules;
  - a command whose program the shell fills in (`$CMD`, `eval $CMD`; `"$HOME/bin/tool"` is fine);
  - a shell that reads its commands from stdin, a pipe or a here-document (`… | sh`, `bash <<'EOF'`);
  - a gh alias the guard can't read (from stdin, a variable, or a file with `gh alias import`), or one that
    merges, calls the API, runs a shell, stands for `gh pr` or lets `$1` pick the subcommand; and
    `gh <alias> merge`.
- **Time:** GitHub gets 10 s and git 12 s in all, inside the hook's 30 s, so a slow answer is a refusal.
- **Stacked PRs:** CI runs on PRs into `main`, so a PR stacked on another has no checks and can't pass. It stays a
  draft until the PR below it is merged. GitHub then points it at `main`, but a change of base starts no CI run:
  CI runs with the next push, such as merging `main` into it.
- **Limits:** the guard is a seatbelt against mistakes, not a lock. It reads command lines as text, so a
  determined detour (a script of its own, a gh extension, an alias made outside Claude Code) can get past it, and
  so can a command written to get past it. The known ones:
  - a shell or `source` reading a here-string or a process substitution (`bash <<< '…'`, `bash <(…)`,
    `source <(…)`), and `. /dev/stdin` with a here-document;
  - a `<<` the shell doesn't read as a here-document (in `((…))`, `${…}` or `$[…]`), which hides the lines up to
    its "delimiter";
  - a `;` or `|` inside `$(…)`, where the guard cuts the command in two (`x=$(true; gh pr merge)`), and the
    `$(…)` of an unquoted here-document, checked in the folder the command starts in, not the one after `cd`;
  - other shells and interpreters (`fish -c`, `python3 -c`), and `env -iS '…'`;
  - the arguments `xargs` adds and the folder `env -C` or `sudo -D` switches to: such a merge asks for your
    approval, but the check reads the PR and the folder as written.

  A review counts when a PR comment starts with its marker and header, but the guard can't tell who posted it:
  `/dl-review` posts them only from the reviewers. What stops an unreviewed merge is the review itself and your
  "merge".

- The git hooks are committed in `.githooks/` and turned on by `npm install` (`prepare` sets
  `core.hooksPath=.githooks`). The rules are in `scripts/lib/guards.ts` (unit-tested in
  `tests/unit/guards.test.ts`); `scripts/guards/` holds the entry points the git hooks and the Claude Code hook call.
  The checks run without git's `GIT_*` hook variables, so a test's temporary repository can never write to this one.
- **Fast checks** (`npm run check:fast`): typecheck, lint, the design check, format, unit tests, traceability.
  **Full check** (`npm run verify`): fast checks plus integration and E2E tests, run before asking for "merge". CI
  runs everything that works on Linux; what only works on macOS stays in the local `npm run verify` (listed in
  `docs/testing.md`).
- **GitHub itself doesn't protect `main`:** branch protection and rulesets need GitHub Pro for a private
  repository (checked when the repository was created, 16 Dec 2026). The rules above are enforced on this Mac
  instead: the pre-push hook refuses pushes to `main`, rewritten history and deleted or moved tags; the Claude Code
  hooks refuse the commands; the deploy refuses a `main` with commits GitHub doesn't have or without green CI. The
  repository only allows squash merges and deletes merged branches. With GitHub Pro, protect `main` (PRs only, the
  CI check "Checks and tests (Linux)" required, no force-push, no deletion).

## 12. Notes and decisions

- **Per change:** the PR description (§ 6, item 9), which becomes the squash commit's message, so `git log` keeps
  it too.
- **Lasting decisions:** an ADR in `docs/decisions/` (next number, never renumbered).
- **The phases' diary** (`docs/history/progress-log-phases-1-3.md`) is closed; nothing new goes there.
