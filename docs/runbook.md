# Runbook

How to get things done with Dance Library, for you. The short version, with request templates and what to check
at each gate, is `docs/working-with-claude.md` (also a private page you can bookmark, below). Each procedure names the skill Claude follows for it, and says the
same thing as that skill (`.claude/skills/dl-*/SKILL.md`; a test checks that the two agree). The rules behind them are
in `docs/process.md`.

## Working with Claude in Claude Desktop

1. Open Claude Desktop › **Code**, choose the folder `~/Developer/DanceVideos`, and turn on **worktree** for the
   session, so the work happens on its own branch and never on `main`.
2. Type what you want, starting with a skill. Typing `/dl-` lists them all:
   - `/dl-new-feature show the song on the card`, or `/dl-new-feature 12` to start from issue #12;
   - `/dl-fix-bug the upload stalls on the iPhone`, or `/dl-fix-bug 15`;
   - `/dl-small-change …`, `/dl-change-requirement …`.
3. **Spec gate** (features and requirement changes): Claude shows the requirement and its acceptance criteria and,
   when the change shows on a screen, the link to a mockup you can click through (`docs/mockups.md`). Answer "OK", or
   say what to change.
4. **Merge gate:** Claude sends the pull request (PR) link and a summary, including what the independent reviewers
   found and what was done about each finding. Read it on GitHub (the phone app works too). Say **"merge"** in the
   chat when you're happy.
5. Claude merges, then asks you to run `npm run deploy` in Terminal (§ 2 › Deploy), checks the result and tells you
   the new version. The deploy closes the issue; without a new version it stays open until the next release.

**Commands in Terminal:** a session of the desktop app can't leave its worktree. Whatever a procedure below runs in the
main checkout or in another worktree (the deploy, a rollback, removing worktrees, a restore script, reinstalling the
login item), it asks you to run in Terminal, in `~/Developer/DanceVideos`.

From the phone: open an issue in the `dance-library` repository with the **Feature** or **Bug** template; start it
later from the Mac with its number. Don't put real collection names, usernames or links in issues: describe them.
Every open issue has a priority label (`P1`, `P2` or `P3`) and a kind label; Claude sets them, and you can change
the priority on GitHub whenever you like (`docs/process.md` § 4).

### Which skill

Skill: `/dl-help`. Not sure which skill fits? Type `/dl-help` with what you want; it asks one question if it needs
to and starts the right skill with your words.

- `docs/working-with-claude.md` is the guide: which skill for which situation, request templates, what to check at
  the spec and merge gates, reviewing a PR from the phone, models and parallel sessions (their browser tests take
  turns: fixed ports), and what never to do.
- The same guide is a **private page** in Claude that you can bookmark on the phone. After every merge, Claude
  updates it when it's out of date (`/dl-deploy`): the guide or the scripts that make the page changed since
  it was made, or an earlier update failed. Its links open the documents on GitHub, signed in to your account.
  The page's address is kept on this Mac only, outside the repository (`.git/info/artifact-pages.json`).

## 1. Build

| Procedure              | You say                                | Skill                    |
| ---------------------- | -------------------------------------- | ------------------------ |
| A new feature          | `/dl-new-feature …` or with an issue # | `/dl-new-feature`        |
| A bug fix              | `/dl-fix-bug …` or with an issue #     | `/dl-fix-bug`            |
| A small change         | `/dl-small-change …`                   | `/dl-small-change`       |
| Changing a requirement | `/dl-change-requirement …`             | `/dl-change-requirement` |
| Independent review     | nothing: every build skill runs it     | `/dl-review`             |

### A new feature

Skill: `/dl-new-feature`. A new requirement: two stops for you.

1. Claude writes the requirement (next free ID in its area, for example `MAC-4`) and its acceptance criteria, and
   **stops for your OK** (each criterion gets its number, such as `ORG-4.1`). Check that it says what you want, in
   words you'd use. When the feature shows on a screen, it comes with a mockup: a private page with the new screens in
   a phone frame and a Mac frame.
2. Claude writes failing tests titled with the criteria, then the code, updates the docs, bumps the minor version
   and writes the changelog line. `npm run verify` must be green.
3. Claude opens the PR, waits for CI and **stops for your "merge"**. Check the summary, what was tested where, and
   "Decisions you should know about".
4. After "merge": the deploy (below). Done when the new version runs and the issue is closed.

### A bug fix

Skill: `/dl-fix-bug`. The app doesn't do what its spec says.

1. Claude reproduces the bug with a failing test (or tells you it can't, and asks).
2. If the right behaviour is different from the spec, it stops: that's a requirement change, with the spec gate.
3. Claude fixes it, bumps the patch version, opens the PR and **stops for your "merge"**. Then the deploy.

### A small change

Skill: `/dl-small-change`. Wording, layout, a refactor, a test, docs or tooling: nothing a requirement describes.

1. Claude makes the change on a branch; a layout change follows `docs/design.md`. If a requirement would read
   differently afterwards, it becomes a requirement change instead.
2. If it changes what the app runs, it gets a patch version and is deployed; docs, tests, skills or CI only get no
   version, and the merge just updates the main checkout.
3. PR, then **your "merge"**.

### Changing a requirement

Skill: `/dl-change-requirement`. An existing behaviour should work differently, or go away.

1. Claude edits the requirement where it is (marked "changed in X.Y.0") and its acceptance criteria, shows you the
   old and the new side by side, with a mockup when a screen changes, and **stops for your OK**.
2. Tests first, then the code; a test removed with its requirement is named in the PR. A changed criterion keeps
   its number; a new one takes the next, and a removed one's number is never reused. Minor version.
3. PR, then **your "merge"**, then the deploy.

### Independent review

Skill: `/dl-review`. Every build skill runs it once the PR is pushed and `npm run verify` passed, before asking for
your "merge"; you can also ask for
it on any PR (`/dl-review 12`).

1. Fresh reviewers that didn't write the change look at the PR: a rules reviewer on a model other than the
   session's (Fable; Opus when the session runs on Fable; Sonnet if neither can be) on every PR, and the built-in
   `/code-review` when the PR has code (`high` when the app changes). PRs that change only docs get the rules
   reviewer alone.
2. Each posts its findings, as written, as a comment on the PR, so you can read them yourself. Each finding says how
   bad it is (serious or small) and whether `main` already had it (older).
3. Claude fixes every serious finding the PR caused, with a test that failed first, and has the fix reviewed (only
   the new commits). Small ones are fixed along with them. It doesn't ask you whether to fix something. The review
   ends with the first round that finds nothing serious of the PR's.
4. You're asked in two cases only: at once, when a fix needs a new or changed acceptance criterion or a choice
   between behaviours you'd notice; and when the fourth round still finds something serious (keep fixing, take the
   unstable part out, or build it another way).
5. What isn't fixed (older problems, small points of the last round) goes into a GitHub issue before the merge gate,
   and the PR's "Left for later" names it. Two kinds of finding end without a fix or an issue: one you were asked
   about and said to leave as it is (the description records your answer), and a false alarm, a finding that is
   wrong, which is answered with its reason. For a serious false alarm, the rules reviewer checks that reason, and
   the finding stands if it reports it again.
6. What you check at the merge gate: the counts (found, fixed, left in which issue), any serious finding Claude
   answered as a false alarm, and the reviewers' comments if you want them. Merging is refused while the review
   doesn't cover the PR's last commit, CI isn't green, "Left for later" doesn't name its issues or the merge would
   close an issue (`npm run check:pr -- 12` shows why).

## 2. Ship

| Procedure                                         | Skill          |
| ------------------------------------------------- | -------------- |
| Deploy (after your "merge")                       | `/dl-deploy`   |
| Roll back to the previous version                 | `/dl-rollback` |
| Clean up old worktrees, branches and mockup pages | `/dl-cleanup`  |

### Deploy

Skill: `/dl-deploy`. Only after you say "merge" for that PR.

1. Claude checks the PR is ready (`npm run check:pr`: CI green, the review covers its last commit, what's left
   is in an issue, the merge would close no issue), then squash-merges exactly that commit
   (`sh scripts/gh.sh pr merge … --match-head-commit`); Claude Code asks you to allow it.
2. Claude asks you to run `npm run deploy` in Terminal, in `~/Developer/DanceVideos` (a session of the desktop app
   can't leave its worktree; one that can runs it itself). Tell Claude when it ends; if it stops, paste everything
   from the first `✗`. It does this:
   - **preflight:** on `main`, up to date with GitHub, CI green, the version not released yet, its changelog entry
     present (a merge that changes only docs, tests or skills stops here: nothing to restart, and its
     issue stays open until the next release);
   - **database copy** into `<library>/.deploy-backups/` (the last 5 are kept);
   - `npm ci` if the dependencies changed, then the login item is rebuilt and restarted;
   - **health checks:** the app answers, shows the new version and commit, the phone files load, no errors in the
     log;
   - the version is **tagged** (`v1.2.0`) and the issue closed.
3. **The guide's private page:** if it's out of date (the guide or the scripts that make the page
   changed, or an earlier update failed), Claude checks the page for personal data and updates it. A problem there,
   such as an HTML comment in the guide or a link the page refuses (to a document that isn't there, or that the
   privacy check wouldn't let through), is reported and never undoes the deploy.
4. What you see: Claude checks and reports the version now running, and the guide page's link when it was updated. On the
   phones, the new version arrives the next time you open the app; Diagnostics (in the menu) shows the version on each
   device.
5. If a health check fails, nothing is tagged and Claude offers to roll back. If the preflight fails (CI red, a
   change not on GitHub), Claude fixes the cause; it never skips a check.

### Roll back

Skill: `/dl-rollback`. The new version misbehaves and you want the previous one back. As for the deploy, a session of
the desktop app asks you to run the commands in Terminal, in `~/Developer/DanceVideos`, and to paste what they print.

1. `npm run rollback -- --dry-run` shows the plan: from which version to which, and whether a database change
   (migration) came with the new version.
2. Before going back to a version before 1.5.0: if a restore listed files that the backup drive couldn't read, unplug that
   drive now and keep it unplugged until 1.5.0 or later runs again. The older version's next backup would delete them.
   Before going back to a version before 1.8.0: look in the Trash for items whose file isn't on this Mac. The older version
   deletes them once their 30 days are over, some at its first start, and then every backup deletes the file from the
   drives, also after 1.8.0 runs again. If you want such a file, first copy its folder from each drive to another place:
   `Dance Library Backup/videos/<ID>`, with the ID that the address of the video's page ends with.
   Before going back to a version before 1.9.0: copy the library's `.trash` and `videos` folders to another place (a
   file in the Trash can lie in either; Cmd-Shift-. shows `.trash` in Finder, and a copy on the same disk takes almost
   no space). The older version deletes a file in the Trash for good once its 30 days are over, some at its first
   start, also while its video is only getting a new file, which may still fail; the next backup then deletes it from
   the drives. While it runs, don't press "Restore" on a video's file in the Trash: if the video has another file, or
   gets one later from the Queue, the restored file is lost without a word. Once 1.9.0 or later runs again, look in
   the Trash. If a file you want is gone, look for it in the copy: in `videos/<ID>`, with the ID that the address of
   the video's page ends with, and in the numbered folders of `.trash`, playing each `video.mp4` (they have no
   titles). Put a copy of that file in the Inbox, named as you want the video's title: it comes in as a new video.
   Never put the copied folders back in the library: they could replace newer files. Delete the copy only when every
   file you wanted plays in the app.
3. No migration: `npm run rollback` goes back at once. Nothing is lost.
4. A migration: Claude **asks you** and shows what changed in the library since the deploy. Restoring the copy made
   before the deploy is the safe choice (those changes are lost; new video files stay on disk); keeping the current
   database keeps them.
5. The app restarts on the older version and is health-checked. `main` doesn't change: the fix comes as a new
   version through `/dl-fix-bug`, and its deploy moves forward again. A version before 1.2.0 may not start after
   the next Mac restart (its login item writes into the library, MAC-1); `/dl-troubleshoot` brings it back.

### Clean up

Skill: `/dl-cleanup`. Finished worktrees and branches pile up in `.claude/worktrees/`.

1. Claude lists the worktrees and branches whose PRs were merged and that have no unsaved work, and the mockup pages
   that are done with (the PR was merged or closed after the page's last update, or the idea was dropped).
2. You choose what goes; only that is removed. A session of the desktop app asks you to run the commands that touch
   other worktrees in Terminal, in `~/Developer/DanceVideos`. A deleted mockup page can't be brought back.
   The build-phase worktrees (phases 2 and 3, the first Instagram sync) stay until you say otherwise.

## 3. Maintain

| Procedure                                      | Skill                     |
| ---------------------------------------------- | ------------------------- |
| Monthly health check (scheduled, reports only) | `/dl-maintenance`         |
| npm and Node updates                           | `/dl-update-dependencies` |
| Downloads broke (yt-dlp or gallery-dl)         | `/dl-fix-downloads`       |

### Monthly health check

Skill: `/dl-maintenance`. A Claude Desktop scheduled task runs it on the **1st of every month at 10:00**; you can
also ask for it any time.

- It runs `npm run health` (app, login item, version, backup age, disk, download tools, failed jobs, log errors),
  `npm run test:live` (real YouTube, a few MB), refreshes the private privacy list (`npm run privacy:refresh`; when the
  app or Tailscale doesn't answer, the list keeps what it had and the report says to run it again; `docs/process.md` § 10
  has the way out when one is off for good), checks for dependency updates and, if there are any, prepares them as a
  PR, and lists clean-up candidates.
- It looks for **drift**: places where the guides, the specs and the code no longer say the same. `npm run audit:drift`
  finds what a script can see (a guide that names a file or command that's gone, a page without a screenshot, an old
  private page), and a fresh reviewer compares specs with the code: five each month, first the ones never compared,
  then the ones that changed, or whose code did, since the last time. The report names the ones still waiting, and you
  can ask for them. What was compared (`npm run audit:drift -- --compared …`) and the differences you haven't dealt
  with are kept on this Mac only, in `.git/info`; those differences come back in the next report. It also lists the
  long files, only so you know.
- It **reports only**: it never merges, deploys, restarts the app or changes your library. The report ends with
  "Needs you": for example "say merge on PR #8", "plug in the backup drive".
- Change its day or pause it in Claude Desktop › Scheduled. The tests with your own accounts
  (`DL_LIVE_ACCOUNTS=1 npm run test:live`) need the Keychain prompt, so they run only when you ask.

### npm and Node updates

Skill: `/dl-update-dependencies`.

1. Claude updates the npm packages on a branch (major versions one at a time, after reading their notes) and the
   Playwright browsers, and runs everything. After a Playwright update the screenshot pictures may change a little:
   Claude shows you an old and a new picture and asks before downloading the new ones from CI.
2. A patch version with one changelog line; PR; **your "merge"**; deploy (`npm ci` runs because the lockfile changed).
3. Node itself (`brew upgrade node`) changes the whole Mac, so Claude only tells you when there's a new one; a new
   Node major is its own PR.

### Downloads broke

Skill: `/dl-fix-downloads`. YouTube or Instagram downloads, links or collection refreshes fail.

1. Claude reads the Jobs errors, `npm run health` and the log, and runs `npm run test:live`.
2. An Instagram stop (a verification check, "try again later") is on purpose: you answer it on Instagram in Chrome,
   then resume in Collections. Claude never retries in a loop.
3. Usually the fix is updating the tools: Diagnostics › Update download tools now, or
   `brew upgrade yt-dlp gallery-dl`. If the tool's output changed and the app misreads it, it becomes a bug fix.

## 4. Operate

| Procedure                                   | Skill                            |
| ------------------------------------------- | -------------------------------- |
| Backup and restore                          | `/dl-restore-library`            |
| A new phone, or a phone can't reach the app | `/dl-troubleshoot`               |
| Tailscale problems                          | `/dl-troubleshoot`               |
| Logs: where they are, what's normal         | `/dl-troubleshoot`               |
| The Chrome Keychain prompt                  | `/dl-troubleshoot`               |
| Sync your Instagram collections             | `/dl-sync-instagram-collections` |
| Moving to a new Mac                         | `/dl-restore-library`            |

### Troubleshooting

Skill: `/dl-troubleshoot`. Claude looks first and asks before restarting anything.

- **The app doesn't answer:** `npm run health` shows whether the login item is loaded, its state and last exit code,
  and the last lines of `~/Library/Logs/Dance Library/service.err.log` (the login item's own output, outside the
  library); it flags a last run that ended badly, or a login item loaded but not running. `UNKNOWN` means launchd
  couldn't be asked: Claude then runs `launchctl print` by hand. After a rollback, run it from a worktree up to date
  with `main`: the main checkout then holds the older release's copy, which may not show the login item. With your
  OK, `sh scripts/launchd/install-login-item.sh` rebuilds and restarts it (from the desktop app, you run it in
  Terminal).
- **A release before 1.2.0 doesn't start after a restart** (exit code 78, for example after a rollback): its login
  item writes its output into `<library>/logs`, and after a restart macOS stops launchd from opening those files.
  With your OK, Claude renames the two files there (`service.out.log`, `service.err.log`) aside, with the time in
  their new names; then the login item is reinstalled with the same script as above. That lasts until the next
  restart; running 1.2.0 or later again fixes it for good.
- **Logs:** `<library>/logs/app.log` (moves to `app.1.log` above 5 MB). `info` and `warn` lines are normal; `error`
  lines are not. Diagnostics shows the latest lines.
- **A phone can't reach the app:** the Mac on and awake, Tailscale connected on both. Settings › Phones shows the
  address and whether `tailscale serve` forwards to the app; if it doesn't, you run `tailscale serve --bg 4747`.
  Claude never changes your Tailscale settings.
- **A new phone:** install Tailscale, sign in with the same account, open the address, add it to the home screen
  (README › Phones).
- **A phone shows an older version:** Diagnostics on the phone › Reload.
- **The Chrome Keychain prompt:** the app asks once per session when it needs your Chrome sign-in. Press **Allow**,
  not "Always Allow". The sign-in stays in memory for 60 minutes; Collections › "Forget sign-in now" drops it.

### Backup, restore and a new Mac

Skill: `/dl-restore-library`. Claude asks before replacing anything, and copies it first.

- **Backups:** pick the drive once in Settings › Backup; they run when it's plugged in, or with "Back up now". The
  app warns after 7 days without one.
- **Whose backup it is:** a drive that has another library's backup is left alone, and Settings says why. An empty
  library is offered the restore. A backup only loses the videos you deleted for good in its own library. A library
  restored from an old backup leaves a newer one alone too: choose another folder on that drive, or restore the newer one
  into an empty library.
- **Restore everything:** choose the drive in Settings › Backup and press "Restore this backup", or Settings ›
  Restore, or `node scripts/restore.ts --from "<backup folder>" --to "<library>"` with the app stopped.
  The restored library is a new one that goes on with that backup; the old Mac can't use it any more. A restore doesn't choose the backup drive: if you hadn't chosen it, do it afterwards.
- **Files without a video** on the Trash page: a restore couldn't tell which video they are from, and each may be the only
  copy. Watch one with "Add to the library"; "Empty now" deletes them. In an empty library, restore your backup first: it
  may know whose they are.
- **A damaged backup:** without its database, the library is rebuilt from the `video.json` files. Settings lists the folders
  of the videos whose `video.json` is missing or damaged. Put their `video.mp4` in the Inbox to add them again; their
  title, tags and notes are lost.
- **A drive that can't read some files:** everything else is restored, and Settings lists the files. A video without its
  file shows "Error": if it has a link, download it again from its page. If it came from the Inbox or a phone, put its
  original in the Inbox or upload it again: it goes back into that video. On the Inbox page, an original whose file is
  still in `Originals/` has the button "Use this file". The file stays in the backup, and a later restore tries it
  again. Except the older file of a video that has a newer one: Settings lists it apart, and the next backup replaces it. So no backup drive is chosen after such a restore: copy that file from the drive first if you want it, then choose the drive again. If the drive was unplugged, or fails to read a `video.json` that is needed, the restore fails and the library
  stays empty: try again.
- **Undo a deploy's database changes:** `/dl-rollback` uses the copy made before the deploy.
- **A new Mac:** Homebrew tools, `gh repo clone`, `sh scripts/setup-clone.sh`, `npm ci`, **restore the library first**,
  `sh scripts/launchd/install-login-item.sh`, then choose the backup drive in Settings › Backup. Then Tailscale and
  `tailscale serve --bg 4747`, the phones open the new address, the monthly task is created again, and `gh repo clone` again for
  the Notes pane's plug-in.

### Sync your Instagram collections

Skill: `/dl-sync-instagram-collections`. Claude reads the names of your Instagram saved collections from your own
Chrome (read only, slowly, stopping at the first verification check) and sends them to the app, which adds new
ones, renames renamed ones and marks deleted ones as gone, without deleting anything.

## 5. Reference

- **Where things are:** the app's code in `~/Developer/DanceVideos` (the main checkout, always on `main`, or on a
  release tag after a rollback); the library in `~/Movies/Dance Library` (videos, `library.sqlite`, `logs/` with the
  app's own `app.log`, `.deploy-backups/`); the login item `com.dancelibrary.app` in `~/Library/LaunchAgents`, and
  its own output (`service.out.log`, `service.err.log`) in `~/Library/Logs/Dance Library`.
- **Versions:** Diagnostics in the app, or `curl -s http://127.0.0.1:4747/api/version`. What changed in each version:
  `CHANGELOG.md`. Each release is a git tag `vX.Y.Z` on GitHub.
- **What's checked where:** git hooks before each commit and push, Claude Code hooks before each command Claude runs,
  CI on each PR, the deploy script before each release (`docs/process.md` § 11).
- **Commands you might type yourself:** `npm run health` and `npm run audit:drift` (read-only reports), `npm run
deploy`, `npm run rollback`, `npm run verify`.
