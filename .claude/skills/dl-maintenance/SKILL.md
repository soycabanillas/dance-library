---
name: dl-maintenance
description: Monthly health check of the Dance Library app on this Mac - health, running version, backup age, disk, logs, download tools, live YouTube tests, the private privacy list, dependency updates prepared as a PR, and clean-up candidates - ending in a plain-language report. Reports only; never merges, deploys or changes the library. Runs from the monthly scheduled task, or when the user asks for a health check or maintenance.
---

# Monthly health check

Runbook: docs/runbook.md › Monthly health check. It **reports and prepares; it never merges, deploys, restarts the
app, changes settings or touches the library's files.** It may run unattended (the scheduled task): don't wait for
answers, don't trigger the Keychain prompt, and put everything that needs the user in the report.

## Steps

1. **Health:** `npm run health` (read only): the app answers, the login item (loaded, its state and last exit
   code) and the end of its error log, the version it runs against the latest release, backup age, disk free,
   download tools and their weekly update, failed jobs, errors in the app log. These go under "Needs you", with
   `/dl-troubleshoot`: a login item that is not loaded, or that launchd couldn't be asked about; one loaded but not
   running; one that runs, whose last run ended badly (an exit code or a signal) and that launchd has started more
   than twice, while its error log changed in the last week (it may keep crashing). Two findings are notes in the
   report, not "Needs you": "an earlier run" (it runs again after one restart) and "an old run" (an old crash loop,
   its error log quiet for a week): launchd keeps the count and the code until the service is reloaded.
2. **Live tests:** `npm run test:live` (real yt-dlp against public YouTube, a few MB). Not `DL_LIVE_ACCOUNTS=1`:
   that asks the Keychain, so it runs only when the user is there and asks for it. If they fail, follow
   `/dl-fix-downloads` steps 1–3 for the report, without changing anything.
3. **Privacy list:** `npm run privacy:refresh`, then `npm run check:privacy`. Terms the repository already contains
   are listed in the report as a number only (check them with `--show` only if the user is there).
4. **Dependencies:** `npm outdated` and `npm audit --omit=dev`. If anything is outdated or vulnerable, do
   `/dl-update-dependencies` in its own worktree and branch (`deps/<YYYY-MM>`), up to an open PR. Never merge it.
   Node itself: report the installed and latest 24.x versions; upgrading Node is the user's call.
5. **Clean-up candidates:** `git worktree list` and merged PRs (`/dl-cleanup` step 2). List them; remove nothing.
6. **Report** to the user, short and in plain words:
   - one line per area: app and version, backups, disk, logs, download tools, live tests, dependencies (PR link or
     "up to date"), privacy list, clean-up candidates;
   - then "Needs you": each thing to decide or do, with the skill that does it (for example "say merge on PR #8",
     "plug in the backup drive", "/dl-cleanup").
   Never paste collection names, usernames, Tailscale names or log lines with personal data into a PR or issue.
