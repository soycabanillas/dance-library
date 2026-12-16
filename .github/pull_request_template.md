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

## Left for later

## Definition of done (docs/process.md § 6)

- [ ] Requirement and acceptance criteria match the code (features and requirement changes: approved at the spec gate)
- [ ] Every new or changed ID has tests titled with it, seen failing first (bug fix: a test that reproduces it)
- [ ] No test weakened, skipped or deleted to get green (a test removed with its requirement is named above)
- [ ] `npm run verify` green on the Mac, CI green
- [ ] Compatibility rules hold: new migrations only, `backup-v1` untouched, the previous phone app still works
- [ ] User-visible text in English and Spanish
- [ ] Docs updated: README, architecture/ADR, runbook and matching `dl-` skill if a procedure changed
- [ ] App changed: version bumped in `package.json`, `CHANGELOG.md` entry written
- [ ] Nothing personal in the diff, this description or the commit messages
