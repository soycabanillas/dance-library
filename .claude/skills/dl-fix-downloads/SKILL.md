---
name: dl-fix-downloads
description: Diagnose and fix Dance Library downloads that stopped working - YouTube or Instagram downloads, link metadata or collection refreshes failing because yt-dlp or gallery-dl broke or got blocked. Checks the tools and their weekly update, runs the live YouTube tests, updates the tools with Homebrew, and only when the app itself must change turns it into a bug fix. Use when the user says downloads, links or collections fail, or the live tests fail.
---

# Downloads broke

Runbook: docs/runbook.md › Downloads broke. YouTube and Instagram change often; the app updates yt-dlp and gallery-dl
weekly with Homebrew (`brew upgrade`), and a site can break a tool until its next release.

## Steps

1. **What fails, and since when:** the app's Jobs page (error text), `npm run health` (tool versions, last weekly
   update, failed jobs, log errors), and the last errors in `<library>/logs/app.log`.
2. **Instagram stopped on purpose?** If the app shows an Instagram stop (a verification check or "try again
   later"), that's the safety stop: the user opens Instagram in Chrome, answers it, then resumes in Collections.
   Never retry in a loop, never answer checks for them.
3. **Is it the tool?** `npm run test:live`. Failing on YouTube metadata or the small download means yt-dlp is behind
   or YouTube changed.
4. **Update the tools:** Diagnostics › Update download tools now in the app, or `brew upgrade yt-dlp gallery-dl`
   (ask the user first if they're not the one asking for the fix). Then `npm run test:live` again, and retry the
   failed jobs in Jobs.
5. **Still failing:** search the tool's GitHub issues for the error. If a newer tool release fixes it, wait or use it
   once published. If the tool's output changed and the app misreads it (parsing, a new field, a new error text),
   it's an app bug: `/dl-fix-bug`, with a synthetic fixture of the new output in `tests/fixtures/listings/` (never
   real usernames, IDs, cookies or captions).
6. **Sign-in problems** (collections or private posts): `/dl-troubleshoot` › The Chrome Keychain prompt.
7. Report what broke, what fixed it, and anything left (for example "yt-dlp fix not released yet").
