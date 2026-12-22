<!-- Title: "<kind>: <what changes, in plain words> (<IDs>)", for example "feat: show the running version (MAC-3)".
     This description becomes the squash commit's message: it is the change's permanent note (docs/process.md § 12). -->

Issue: #<!-- number, or "none" -->

## What changes and why

## Requirements

<!-- New or changed IDs, with a link to their acceptance criteria. "None" for small changes and fixes. -->

## How it was tested

- [ ] `npm run verify` on the Mac (includes what CI can't run)
- [ ] CI green
- [ ] On the phones, if they're affected: <!-- which, what was checked -->

## Decisions you should know about

## Compatibility (docs/process.md § 9)

<!-- Migrations added (additive only)? API changes, and how the previous phone app keeps working? "None". -->

## Independent review

<!-- Filled in by /dl-review (docs/process.md § 6, item 11 and "What happens to the findings"). The reviewers' raw
     findings are the PR's comments. -->

Reviewed commit: <sha>
Reviewers: rules (Fable or Opus, fresh subagent); bugs (`/code-review <level>`, fresh subagent) or "not run (docs only)"

<!-- One line per finding, by round: what it said, serious or small, older if so, then "Fixed in <sha>",
     "Later: #<issue>", "Not fixed: <why nothing needs changing, or why it's a false alarm>" or
     "Asked: <your answer>". Or "No findings." -->

## Left for later

<!-- "Nothing." or one line per issue: "- #12: what it holds". The merge check refuses an item without an issue. -->

## Definition of done (docs/process.md § 6)

- [ ] Requirement and acceptance criteria match the code (features and requirement changes: approved at the spec gate)
- [ ] Every criterion of a new or changed ID has a test that cites it, seen failing first (bug fix: a test that reproduces it)
- [ ] No test weakened, skipped or deleted to get green (a test removed with its requirement is named above)
- [ ] `npm run verify` green on the Mac, CI green
- [ ] Compatibility rules hold: new migrations only, `backup-v1` untouched, the previous phone app still works
- [ ] User-visible text in English and Spanish
- [ ] Docs updated: README, architecture/ADR, runbook and matching `dl-` skill if a procedure changed
- [ ] App changed: version bumped in `package.json`, `CHANGELOG.md` entry written
- [ ] Nothing personal in the diff, this description or the commit messages
- [ ] Independent review of the last commit (`/dl-review`): every serious finding the PR caused is fixed, the rest is answered above or in an issue; `npm run check:pr` passes
