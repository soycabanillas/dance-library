---
name: dl-maintenance
description: Monthly health check of the Dance Library app on this Mac - health, running version, backup age, disk, logs, download tools, live YouTube tests, the private privacy list, dependency updates prepared as a PR, clean-up candidates, and whether the guides and specs still match the code - ending in a plain-language report. Reports only; never merges, deploys or changes the library. Runs from the monthly scheduled task, or when the user asks for a health check or maintenance.
---

# Monthly health check

Runbook: docs/runbook.md › Monthly health check. It **reports and prepares; it never merges, deploys, restarts the
app, changes settings or touches the library's files.** It may run unattended (the scheduled task): don't wait for
answers, don't trigger the Keychain prompt, and put everything that needs the user in the report.

## Steps

1. **Health:** `npm run health` (read only): the app answers, the login item (loaded, its state and last exit
   code) and the end of its error log, the version it runs against the latest release, backup age, disk free,
   download tools and their weekly update, failed jobs, errors in the app log. Every login item finding goes under
   "Needs you", with `/dl-troubleshoot` (not loaded, launchd couldn't be asked, its state unreadable, loaded but not
   running, a bad last run, a possible crash loop, output into the library), except two notes for the report: "an
   earlier run" (it runs again after one restart) and "an old run" (an old crash loop: this run has been up for a
   day or more). launchd keeps the count and the code until the service is reloaded; a stop by hand (SIGTERM, as
   `launchctl kickstart -k` sends) isn't flagged once it runs again.
2. **Live tests:** `npm run test:live` (real yt-dlp against public YouTube, a few MB). Not `DL_LIVE_ACCOUNTS=1`:
   that asks the Keychain, so it runs only when the user is there and asks for it. If they fail, follow
   `/dl-fix-downloads` steps 1–3 for the report, without changing anything.
3. **Privacy list:** `npm run privacy:refresh`, then `npm run check:privacy`. If the refresh ends with an error
   because the app or Tailscale didn't answer, the list kept the terms it had: report it under "Needs you" (run it
   again once both answer; if one is off for good, `docs/process.md` § 10 says how to take gone names out by hand). Every count the refresh prints goes in the report as a number only (check them with
   `--show` only if the user is there): terms the repository already contains, terms only in the check's own two
   files, the user's own lines the repository contains, and kept terms it contains. The private
   terms the check notes in files' names (`term #3 (2)`) go in as numbers too: the third term of the private list, which
   is read only with the user there.
4. **Dependencies:** `npm outdated` and `npm audit --omit=dev`. If anything is outdated or vulnerable, do
   `/dl-update-dependencies` in its own worktree and branch (`deps/<YYYY-MM>`), up to an open PR. Never merge it.
   Node itself: report the installed and latest 24.x versions; upgrading Node is the user's call.
5. **Clean-up candidates:** `git worktree list`, merged PRs and `node scripts/mockup.ts --list` (`/dl-cleanup` steps 2
   and 3). List them; remove nothing.
6. **Drift audit:** do the guides, the specs and the code still say the same? On an up-to-date `main` (in the main
   checkout, `git status -sb` shows nothing ahead or behind after `git fetch`; if it's behind, say so in the report
   and audit it as it is).
   - `npm run audit:drift` (about 10 s, changes nothing): the traceability, layer and design checks; every file,
     command and skill the guides name exists; `CLAUDE.md` lists every command; the user's guide names every skill;
     every page has a picture; the guide's private page is up to date. It ends with the long files (only to know:
     report the ones that grew, never as something to fix) and up to five specs **to compare with the code now**: the
     ones never compared, then the ones that changed, or whose code did, since they last were. The others are named
     under "Next time".
   - When it lists specs to compare, start **one fresh reviewer** (Agent tool, `subagent_type: "general-purpose"`,
     description `Compare specs with code`). Its prompt is `.claude/skills/dl-maintenance/drift-brief.md` without its
     first comment and with the placeholders filled in: `{{CHECKOUT}}`, `{{HEAD}}` (the commit the audit names), and
     `{{AREAS}}` (the lines under "To compare with the code now", as printed). Add nothing else: your own idea of the
     code would only be confirmed. Five at a time because it costs a lot (three took about 290,000 tokens); the user
     can ask for more: after the next step, the audit lists the next five.
   - Its first line says which specs it compared. Remember those, and only those, so the next audit starts there:
     `npm run audit:drift -- --compared <HEAD> docs/specs/<area>.md …` (`no-id` for the files that cite no ID). It
     writes a private note in `.git/info`, nothing in the repository.
   - Check each difference it reports against the spec and the code yourself, and drop what isn't one. Fix nothing and
     create no issue.
   - Keep the differences in `.git/info/drift-differences.txt` (private, on this Mac; one line each), so none is lost
     when nobody acts on the report: drop the lines that are fixed by now or have an issue, and add the new ones. All
     of them go under "Needs you", each with its skill: `/dl-fix-bug` (the spec is right), `/dl-change-requirement`
     (the spec should change), `/dl-small-change` (a guide or a command). Offer one issue for them, with
     its priority and kind (`docs/process.md` § 4).
7. **Report** to the user, short and in plain words:
   - one line per area: app and version, backups, disk, logs, download tools, live tests, dependencies (PR link or
     "up to date"), privacy list, clean-up candidates, drift (what the audit and the reviewer found, or "none");
   - then "Needs you": each thing to decide or do, with the skill that does it (for example "say merge on PR #8",
     "plug in the backup drive", "/dl-cleanup").
   Never paste collection names, usernames, Tailscale names or log lines with personal data into a PR or issue.
