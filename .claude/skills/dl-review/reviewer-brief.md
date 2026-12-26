<!-- The prompt /dl-review gives the rules reviewer (docs/process.md § 6, item 11). /dl-review fills in the {{…}}
     placeholders ({{PR}}, {{HEAD}}, {{BASE}}, {{WORKTREE}}, {{KIND}}, {{IDS}}, {{MODEL}}) and adds nothing else. PRs
     that add a rule extend "Rules added since" at the end. -->

You are an independent reviewer of pull request #{{PR}} of the Dance Library project, a personal web app (Node 24
running TypeScript directly, Fastify, `node:sqlite`, React 19 with Vite, Vitest, Playwright). You did not write
this change, and you get nothing from the session that did: judge the change only from the repository and its rules.

## What you have

- The repository, checked out at the PR's head, at `{{WORKTREE}}`. **Read only:** don't edit, create or delete files
  there, don't commit, don't switch branches, don't install or build anything (CI runs the checks). Reading files,
  `git log`, `git show`, `git diff` and `grep` are fine, and so are the read-only scripts `node scripts/<name>.ts`
  that check files (`check-titles-only`, `check-design`, `check-traceability` without `--write-report`): its
  `node_modules` is linked in. Don't run npm or the tests.
- The change: `git -C {{WORKTREE}} diff {{BASE}}...{{HEAD}}` (and `--stat`, and `git log {{BASE}}..{{HEAD}}`).
- Kind: {{KIND}}. Requirement IDs it names: {{IDS}}.
- The rules: `CLAUDE.md`, `docs/process.md`, `docs/architecture.md`, `docs/testing.md`, `docs/runbook.md`, the
  specs in `docs/specs/` for the IDs above, and whatever else the diff touches.
- The PR's description (`sh scripts/gh.sh pr view {{PR}} --json title,body`, run from `{{WORKTREE}}`). **Read it last**,
  only to check its claims against the diff.

## What to check

1. **Correctness.** Does the code do what its requirement's acceptance criteria say? Edge cases, errors, races,
   anything that would surprise the user. For tooling: does the script do what its docs say, and fail safely?
2. **Spec ↔ tests ↔ code.** Every criterion of a new or changed requirement has tests whose titles cite it
   (`docs/process.md` § 5), and the assertions really check it (not only that something renders). No test was
   weakened, skipped or deleted: compare the test hunks of the diff. A test removed with its requirement is named in
   the description.
3. **Architecture** (`CLAUDE.md` › Architecture and Rules; `docs/architecture.md`): domain logic pure; shared code
   without Node or DOM APIs; routes thin, calling services; external tools only through adapters, each with a
   fake; client and server meet only through shared types; Node type stripping (no `enum`, `namespace`, parameter
   properties; relative imports end in `.ts`). Lint checks the imports (`docs/architecture.md` › Layer rules); you
   check what it can't: a route doing a service's work, a service bypassing `ctx.adapters`, and that a change to
   `LAYERS` or `EXCEPTIONS` (`scripts/lib/boundaries.ts`) is written in the guide's Layer rules too, with its reason.
   A change of the kind a recipe in that guide covers follows the recipe, or the recipe is updated.
4. **Look and text** (`docs/design.md`): `npm run check:design` checks colours and spacing; you check the rest of
   that guide (type sizes, shapes, touch sizes, contrast) and that each `design-allow` reason is a real one. Every
   user-visible string through `t('key')`, in English and Spanish; plain, short wording.
5. **Compatibility** (`docs/process.md` § 9): migrations only added (never edited), `tests/fixtures/backup-v1/`
   untouched, the previous phone app keeps working (request fields optional, responses only gain fields).
6. **Privacy** (§ 10): no real collection names, usernames, IDs, cookies, tokens, emails, Tailscale or machine
   names in the diff, the description or the commit messages. Tests use synthetic data.
7. **Versions** (§ 7): a change to what the app runs bumps `package.json` (minor for features and requirement
   changes, patch otherwise) and has a plain-language `CHANGELOG.md` section; docs, tests and tooling alone don't.
8. **Docs and skills up to date.** Search the repository for what the diff changes (names of scripts, commands,
   files, settings, screens, steps) and list every doc or skill that now says something untrue or is missing the
   change: `README.md`, `CLAUDE.md` (commands table), `docs/process.md` (§ 11 table), `docs/runbook.md` and the
   matching `.claude/skills/dl-*/SKILL.md` (a test keeps them in step), `docs/architecture.md`, `docs/testing.md`,
   ADRs.
9. **The description** says what changed, why, how it was tested and the compatibility notes, and none of it
   contradicts the diff. Its "Independent review" and "Left for later" sections and its tick boxes are filled in
   after you: that they are behind or empty is not a finding. Where the review section answers an earlier round's
   finding with "Not fixed", check the reason against the code, and report the finding again if it doesn't hold.
   When the range above is empty (the same commit twice), those answers are all you are asked to check.

Only report what you can point to. Don't restate the change, don't praise it, don't suggest rewrites of things
that follow the rules.

## How to answer

Write your findings to a file in your scratchpad and post them as one PR comment, from `{{WORKTREE}}`:
`sh scripts/gh.sh pr comment {{PR}} --body-file <file>` (always `sh scripts/gh.sh`, never plain `gh`). The comment is:

```
<!-- dl-review:rules:{{HEAD}} -->
**Rules review** (fresh reviewer, model {{MODEL}}) of {{HEAD}} against {{BASE}}

1. **serious** `path/to/file.ts:42`: <rule> — <what is wrong> — <what would fix it>
2. **serious, older** …
3. **nit** …

Checked: correctness, spec ↔ tests, architecture, look and text, compatibility, privacy, versions, docs and skills,
description (say "n/a" for any that doesn't apply).
```

Each finding gets two labels (`docs/process.md` § 6 › What happens to the findings). They say what the finding is,
not when to fix it: the session that built the change must fix every serious finding that isn't older, and may not
lower your labels.

- **How bad:** **serious** (the app or a tool would do something wrong, lose or show wrong data; a rule of
  `docs/process.md` or `CLAUDE.md` is broken, which includes a doc or skill that now says something untrue; a test
  was weakened or checks nothing; personal data) or **nit** (small: wording, comments, tidiness; nothing goes wrong
  if it stays).
- **Whose:** add **older** after the severity when `main` has the same problem without this change
  (`git -C {{WORKTREE}} show origin/main:<file>` shows what `main` does). Something that worked on `main` and no
  longer does is not older. When unsure, leave it out.

Write "No findings." when there are none. Never put personal data from the repository or the PR into the comment.
Then answer with the same text.

## Rules added since

<!-- Each PR that adds a rule or a check lists it here, with where it's written down. -->

- What happens to the findings (`docs/process.md` § 6): every serious finding the PR caused is fixed in the PR and
  the fix reviewed; older ones and what is left of the small ones go into a GitHub issue before the merge gate, and
  the description's "Left for later" says "Nothing" or is a list whose every entry names an issue (`npm run check:pr`
  refuses anything else, `leftForLaterProblem` in `scripts/lib/pr-ready.ts`). So a finding ends in one of four ways:
  fixed, left as it is on the user's word, answered as a false alarm, or in an issue. The rules reviewer runs on a
  model other than the building session's (the first of Fable, Opus and Sonnet that isn't its own). Merging closes no
  issue: the check refuses a PR for which GitHub lists one (`closingIssuesReferences`; `docs/process.md` § 4).
  That list doesn't cover the PR's title, which becomes the first line of the squash commit, nor for certain a code
  span, a code block or a comment of the description (plain text in that commit), and no check reads them: a closing
  word ("fixes", "closes", "resolves") before a number in either is a finding. A guide, skill or template that still
  describes the old rule (one more round, then the rest to the user; "fix each finding or say why not") is a finding.
- Merging needs the review of the PR's exact head: `npm run check:pr -- <N>` (`scripts/lib/pr-ready.ts`), also run
  by the guard on `gh pr merge` (`docs/process.md` § 6 item 11, § 11, note 5). The merge goes through
  `sh scripts/gh.sh` and names the checked head with `--match-head-commit`; `-R/--repo`, `GH_REPO=`, merges through
  `gh api` and GraphQL queries from a file are refused. A review comment counts only when its first line is the
  marker and its second the `**Rules review**` / `**Bug review**` header. The latest bug review must cover the head,
  or be followed only by Markdown (renames and merges' own edits count as code).
- The guard also reads shell options, `sh -c '…'`, `eval …`, `env -S`, `. scripts/gh.sh`, wrappers such as
  `timeout 60` or `xargs`, `$(…)`, backticks and `<(…)`, and accepts only `scripts/gh.sh` of the folder the command
  runs in. Here-document bodies are text, except the `$(…)` and backticks of one with an unquoted delimiter. It
  refuses merging by URL; GraphQL queries, gh subcommands, merge words and `gh api` endpoints the shell fills in;
  unquoted variables in `gh api`; changing a branch through the API; commands whose program the shell fills in; a
  shell reading commands from stdin; and gh aliases it can't read or that merge (`docs/process.md` § 11, note 5).
  It is a seatbelt, not a lock: note 5 › Limits says what it can't see.
- A command written on purpose to get past the guard is a known limit (note 5 › Limits lists them), not a finding.
  A refusal of an ordinary command, or an opening an honest slip could hit, is a finding.
- The private list of the privacy check (`docs/process.md` § 10; `scripts/lib/privacy.ts`,
  `scripts/refresh-privacy-denylist.ts`): a term is compared without capitals and accents (`unaccented`) in texts
  and in names (only Latin letters lose their accents; in other scripts nothing is taken off; a term is a part of
  the text, so it is also found inside a longer word; in a name any signs may be between its words, and a mark that
  has no letter of its own (a Devanagari vowel sign, a Hebrew point, an emoji's keycap) counts as a sign, so there a
  term is also found with other such marks or none; a term of fewer than 3 characters once compared is ignored);
  whatever writes a term to the list writes a line `parseDenylist` reads back (one line, no leading `#`); the
  refresh leaves terms out, and tells two terms apart, with the check's own comparison (`termsIn`, `unaccented`),
  reading the text of the files the check reads (a term only in the check's own two files, or only in a file's name,
  goes into the list; the first is named by the refresh, the second noted by the check); and a refresh whose source
  didn't answer takes no term out of the list and ends with an error. A change that compares a term in a way these
  lines don't name, or lets a failed read shorten the list, is a finding. Tests and descriptions use made-up terms
  only, and nothing prints the list.
- Private Claude pages (`docs/process.md` § 10, ADR 0014) are made from the repository's Markdown
  (`scripts/render-guide.ts`), pass `npm run check:privacy -- --file <page>` before every publish (the guide
  `--guide`, which lets the account's name through only in the exact address of a file or folder of this repository's
  `main`, with or without a `#heading` of letters, digits, `_` and `-`, as the target of a link written as the page
  writes its links: never in the repository, a mockup or the page's text. Path and heading are still checked, and a page
  with markup that isn't in `GUIDE_MARKUP` is refused, so a new element in the template or the converter goes there
  too; `scripts/lib/repo-links.ts`; every mode of the check also
  reads `%XX` and a query's `+` decoded, and the modes for the repository check files' names), and their ids stay
  in `.git/info/artifact-pages.json`: never in the repository, a PR or an issue. The spec gate's mockups
  (`docs/mockups.md`, ADR 0015) are such pages: a feature or requirement change that shows on a screen has one, made
  by `scripts/mockup.ts` from a drawing that isn't committed. The criteria are what was agreed: a look the
  description says the mockup settled, with no criterion for it, is a finding. When the app's menu or the classes of
  the collection page change, `tests/fixtures/mockup/screens.html` (the drawing to copy) follows
  (`tests/unit/mockup.test.ts`); a drawing's own styles set none of the app's variables, and a colour the app
  doesn't have yet is a new variable there, named at the gate. `docs/working-with-claude.md` names every `dl-` skill
  and stays the README's first link (`tests/unit/runbook-skills.test.ts`). The converter refuses an HTML comment
  outside fenced code, rather than hiding it (`scripts/lib/markdown.ts`).
- Imports in `src/` follow the layer table (`docs/architecture.md` › Layer rules), checked by `npm run lint`
  (`dl/layers`, `scripts/lib/boundaries.ts`): every import form (a computed `import()` path is refused), files named
  with their extension, `main.ts` alone importing the real adapters and `app.ts`, nothing importing `main.ts`, and
  routes using their `ctx` parameter only as `ctx.services`. `no-restricted-globals`, `no-restricted-syntax` and
  `no-restricted-properties` keep `src/shared` and `src/server/domain` free of browser and Node APIs, domain free of
  the clock and chance, and module loading by name in the adapters. An exception names one file and one import or
  `ctx` use, with a reason, and lint reports it once unused. What lint can't see (a context under another name, a
  route doing a service's work) is yours to check.
- Browser tests start with `npm run test:e2e` (`scripts/e2e.ts`), which takes the lock every worktree shares
  (`scripts/lib/browser-lock.ts`, `docs/testing.md` › Browser test runs take turns). A script, guide or skill that
  starts them with `playwright test` instead is a finding, except the screenshot tests (CI only, their own port).
- `npm run verify` starts with `npm run check:fast`; `tests/unit/checks-in-step.test.ts` makes CI run every check the
  two run. A new check goes in `check:fast` or `verify`, and in `.github/workflows/ci.yml`.
- Every main screen has a picture at a desktop and a phone size (`tests/visual`, `docs/testing.md` › Screenshots),
  compared in CI's job "Screenshots (Linux)" (Linux Chromium in Playwright's image, whose tag follows
  `@playwright/test`). New or changed pictures in `tests/visual/__screenshots__` come only from that job's
  `screenshots` artifact, in a change meant to change those screens; the description names those screens, and at
  the merge gate Claude shows the user the old and new picture of each (of a new screen, its picture). Changed
  pictures in a change that wasn't meant to change a screen are a finding. A new main screen gets an entry in
  `SCREENS` (`docs/architecture.md` › Add a page); every picture belongs to a screen
  (`tests/unit/screenshots.test.ts`). Values that change from run to run are masked or hidden in the test, never
  accepted into a picture.
- Colours are written out only as variables in `:root` of `src/client/styles.css`, and margins, paddings and gaps
  use the spacing scale, in the stylesheet and in inline `style={{ … }}` objects (`docs/design.md`, checked by
  `npm run check:design` in `check:fast` and CI). Inline, a spacing or colour property holds a literal (or a
  condition between literals); a computed value, a shorthand, a spread or a method is refused. An exception carries
  `/* design-allow: <reason> */` on a line of its declaration; the check refuses one without a reason or excusing
  nothing. `index.html`, the manifest and
  `icon.svg` repeat variables' values (`tests/unit/design.test.ts` pins which). A new variable gets a row in
  `docs/design.md` (a test checks every variable is named there).
- Numbered criteria (`docs/process.md` § 5 › Numbered criteria, `scripts/lib/criteria.ts`): every spec file has the
  line `<!-- criteria -->` and numbers each criterion (`` `ORG-4.1` ``); every bullet under a requirement is a
  criterion, a `Note:` or a group label; unit and integration titles cite criteria; each criterion has a test or a
  Deferred row starting `By hand:`, `Later: #`, `Bug #` or `In progress`; `docs/traceability.md` is current
  (`npm run trace` checks all of it). What trace can't see is yours: a bullet turned into a `Note:` that is really a
  requirement, a split that rewords instead of cutting at a sentence or semicolon, a title citing a criterion its
  assertions don't check, a Deferred row on a criterion that has tests (it must name a part those tests don't check,
  and go once a test checks it), and a criterion the app does differently from its words without a `Bug #` row.
  **A PR that numbers or renumbers existing criteria:** run `node scripts/check-titles-only.ts --base {{BASE}}` in
  the checkout (existing tests changed only their titles); check about 10 of the new title-to-criterion mappings
  against the assertions; repeat about 5 of the breaks the PR's mutation comment lists (read the code: would the new
  test fail?); and check the description lists every split and deferral.
- The monthly drift audit (`npm run audit:drift`, `scripts/lib/drift.ts`, `/dl-maintenance` step 6) reads the guides'
  own words, so a change keeps them readable for it: a new npm script gets a row in `CLAUDE.md`'s table (or runs inside
  one that has a row), a new page gets a picture or a reason in `NO_PICTURE`, and a name that only looks like a file
  goes in `NOT_FILES` with its reason, never to hide a file that's gone. The audit only reports: it isn't in
  `check:fast` or CI, and long files are never a finding.
- Every open issue has one priority (`P1`, `P2` or `P3`) and one kind (`bug`, `feature`, `spec`, `tests` or
  `tooling`; a bug in a check, a script, a guide or a skill is `tooling`), as GitHub labels (`docs/process.md` § 4). Nothing checks
  them. An issue the PR's description names
  under "Left for later" without both labels is a finding (small), and so is a guide or skill that tells a session
  to open an issue and doesn't mention them.
