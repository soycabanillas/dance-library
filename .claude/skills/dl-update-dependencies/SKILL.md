---
name: dl-update-dependencies
description: Update the Dance Library project's npm packages and Playwright browsers on a branch, check everything still passes, and open a PR for the user's "merge" (patch release). Major versions one at a time, reading their release notes. Never upgrades Node or Homebrew tools on its own. Use when the user asks to update dependencies, when npm audit reports a vulnerability, or from the monthly health check.
---

# npm and Node updates

Runbook: docs/runbook.md › npm and Node updates. Rules: `docs/process.md` (a dependency update is a patch release).

## Steps

1. Worktree and branch: the session's `claude/<name>` branch, or `deps/<YYYY-MM>`.
2. `npm outdated` and `npm audit --omit=dev`. Write down what's behind and why it matters.
3. **Within the allowed ranges:** `npm update`, then `npm run verify`.
4. **Major versions,** one package at a time: read its release notes and migration guide, `npm install <pkg>@latest`,
   adapt the code, `npm run verify`, commit. If one needs real work, leave it out and say so in the PR.
5. **Playwright:** after it updates, `npx playwright install chrome webkit` (CI installs its own browsers). Change
   the Playwright image's tag in `.github/workflows/ci.yml` to the new version (`tests/unit/screenshots.test.ts`
   fails until they match). Its Chromium may draw a little differently: if the job "Screenshots (Linux)" fails,
   look at its `screenshot-differences` artifact. When only small rendering differences show (no layout change),
   ask the user's OK to download the new pictures and commit them (`docs/testing.md` › Screenshots), name those
   screens in the PR and show the user an old and a new picture at the merge gate; anything bigger is a problem to
   report, not to accept.
6. **Node:** the app needs Node 24 or newer (`engines` in `package.json`; CI uses 24). Report the installed version
   (`node -v`) and the newest; `brew upgrade node` changes the whole Mac, so only the user decides it. A new Node
   major is its own PR: update `engines`, CI's `node-version`, and the docs.
7. Never touch migrations, the backup fixture or tests to make an update pass; fix the code or leave the update out.
8. Bump the **patch** version; `CHANGELOG.md` gets one plain line, for example "Updated the app's building blocks;
   nothing changes for you." List notable updates in the PR, not in the changelog.
9. `npm run verify` green; push; `sh scripts/gh.sh pr create --base main --title "deps: <month> updates"
   --body-file <file>` with the template; bind the PR in Claude Desktop.
10. **Independent review:** once everything is pushed (verify green; CI may still run), run `/dl-review <N>` and
    act on its findings as its step 4 says (every serious one the PR caused is fixed and the fix reviewed; what's
    left goes into an issue), until `npm run check:pr -- <N>` passes. From the scheduled task too; if the review
    needs the user (a criterion, or a fourth round that still finds something serious), stop there and say so in
    the report.
11. **Merge gate:** send the link and stop until the user says "merge"; then `/dl-deploy` (it runs `npm ci` because
    the lockfile changed). From the scheduled task: open the PR, review it and stop; the report names it.
