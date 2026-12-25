---
name: dl-small-change
description: Make a small change to the Dance Library project that no requirement describes (wording, layout, a refactor, a test, docs, tooling), following the project protocol (docs/process.md). Works on a branch, opens a PR and stops for the user's "merge"; versions and deploys only if the change touches what the app runs. Use when the user asks for a small tweak, a rewording, a cleanup or a docs fix, or types /dl-small-change.
---

# A small change

Runbook: docs/runbook.md › A small change. Rules: `docs/process.md`.

## Steps

1. Worktree and branch (§ 3): keep the session's branch, or create `change/<slug>` (`docs/<slug>` for docs only).
   If the change starts from an issue that has no priority or kind label yet, set both (§ 4).
2. Check it really is small: if any requirement or acceptance criterion would read differently afterwards, stop and
   use `/dl-change-requirement` (spec gate) instead.
3. Make the change. Wording changes update both `en` and `es`. Layout changes follow `docs/design.md`
   (`npm run check:design` checks colours and spacing). A refactor keeps every test as it is, and the layer rules of
   `docs/architecture.md` (lint checks them).
4. **Does it change what the app runs?** (`src/`, `package-lock.json`, `vite.config.ts`, `scripts/launchd/`,
   `scripts/restore.ts`, or `package.json` beyond its scripts.)
   - Yes: bump the **patch** version and write its `CHANGELOG.md` section (§ 7). It will be deployed.
   - No (docs, tests, skills, CI, hooks, other scripts): no version. After the merge the main checkout only pulls.
     `npm run check:release` says which case it is.
5. `npm run verify` green; commit through the hook.
6. `git push -u origin HEAD`;
   `sh scripts/gh.sh pr create --base main --title "change: <what> " --body-file <file>` (`docs:` for docs only),
   with the template and `Issue: none` or the issue number. Bind the PR in Claude Desktop. If the job
   "Screenshots (Linux)" fails because a screen changed on purpose, look at its differences, then ask the user's OK
   to download the new pictures and commit them (`docs/testing.md` › Screenshots); never for a screen the change
   wasn't meant to touch.
7. **Independent review:** once everything is pushed (verify green; CI may still run), run `/dl-review <N>` (a PR
   that changes only Markdown gets the rules reviewer alone) and act on its findings as its step 4 says (every
   serious one the PR caused is fixed and the fix reviewed; what's left goes into an issue), until
   `npm run check:pr -- <N>` passes.
8. **Merge gate:** send the link with the review's counts (found, fixed, left in which issue) and **stop until the
   user says "merge"**. When pictures changed or were added, name those screens in the description and show the
   user the old and new picture of each (of a new screen, its picture). Then `/dl-deploy` (it only pulls when
   there's no new version).
