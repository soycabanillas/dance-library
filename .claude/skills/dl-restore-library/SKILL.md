---
name: dl-restore-library
description: Backups and restores of the Dance Library library, and moving to a new Mac - how the external-drive backup works, restoring the whole library from a backup (app or scripts/restore.ts), going back to a pre-deploy database copy, and setting up the app, its clone, Tailscale and the phones on a new Mac. Always asks before replacing a library or database. Use when the user asks about backups, wants to restore, lost data, or is moving to a new Mac.
---

# Backup, restore and a new Mac

Runbook: docs/runbook.md › Backup, restore and a new Mac. Never replace a library or a database without the user's
answer in this chat; make a copy of what you replace first.

## Backups

- The user picks an external drive once (Settings › Backup); backups start when it's plugged in, and "Back up now"
  runs one. Only new or changed videos are copied; each video has a readable `.json` next to it and the database is
  copied too (BAK-1…BAK-6). The app warns after 7 days without a backup; `npm run health` reports the age.
- A backup belongs to the library that made it (ADR 0016). An empty library, or another one, never changes it: Settings ›
  Backup says why nothing was backed up, and offers an empty library the restore. Only videos deleted for good in its own
  library leave a backup. A library restored from an old backup doesn't write over a newer one either (BAK-6.12): use
  another folder on that drive, or restore the newer one into an empty library.
- Deploys also copy the database to `<library>/.deploy-backups/` (last 5), for rollbacks only.

## Restore the whole library (BAK-4)

1. Ask which backup (the drive's `Dance Library Backup` folder) and where the library should be.
2. In the app: choose the drive in Settings › Backup and press "Restore this backup", or type the folder in Settings ›
   Restore. Or, with the app stopped
   (`sh scripts/launchd/uninstall-login-item.sh`), from the main checkout
   (a desktop-app session asks the user to run these in Terminal, in `~/Developer/DanceVideos`):
   `node scripts/restore.ts --from "<backup folder>" --to "<library folder>"`, preferably into an empty folder; then
   `sh scripts/launchd/install-login-item.sh`.
3. Check: the video count in Diagnostics, a few videos play, categories and markers are there. The Trash page may list
   "Files without a video": the restore couldn't tell whose they are, and each may be the only copy. Tell the user to add
   them to the library before pressing "Empty now", which deletes them (CLP-4.12 to CLP-4.15). If the library is
   empty, restore the backup before adding any of them: with a video in the library, a restore is refused.
   Without a usable `library.sqlite`, the library is rebuilt from the `video.json` files, and videos whose `video.json`
   is missing or damaged are left out: Settings and the script list their folders. Offer to put their `video.mp4` in the
   Inbox. If the drive fails to read a `video.json` then, the restore fails and leaves the library empty: try again.
   Any other file that the drive can't read is skipped, and Settings, the script and the app's log list them (BAK-4.15).
   A video without its file shows "Error"; with a link, it can be downloaded again from its page. If it came from the
   Inbox or a phone, its original goes back into it: from the Inbox, a new upload, or "Use this file" on the Inbox page
   (ADD-5.4, ADD-6.4). After a rebuild from the `video.json` files it comes in as a new video instead. Tell the user to
   keep that drive: the file stays there, and a later restore tries it again. Not the older file of a video that has a
   newer one, which is listed apart: the next backup
   replaces it. No backup drive is chosen after such a restore: the user copies that file from the drive first if they
   want it, then chooses the drive again (BAK-4.21). Before they go back to a release older than
   1.5.0, warn them that its next backup would delete those files from the drive.
4. Choose the backup drive in Settings › Backup, unless it was chosen before restoring (and is still chosen, step 3): a restore doesn't bring it back.
   With the next backup there, the restored library takes that backup over and **the library it came from can't back up
   there any more**. For a trial restore, don't choose the drive that holds the real backup.

## Go back to a pre-deploy database copy

Use `/dl-rollback`: it chooses the right copy, copies the current database first and asks the user. By hand only if
the user asks (a desktop-app session has them run the scripts in Terminal, as above): stop the app
(`sh scripts/launchd/uninstall-login-item.sh`), copy the current `library.sqlite` aside,
copy the chosen `.deploy-backups/<file>` over it, delete `library.sqlite-wal` and `-shm`, then
`sh scripts/launchd/install-login-item.sh`.

## A new Mac

1. Install Homebrew, then `brew install node gh ffmpeg yt-dlp gallery-dl`, and Google Chrome.
2. `gh auth login` (the account that owns the repository), then
   `gh repo clone <account>/dance-library ~/Developer/DanceVideos`.
3. In that folder: `sh scripts/setup-clone.sh` (hooks, no-reply email, credentials through gh), `npm ci`,
   `npx playwright install webkit`, `npm run verify`.
4. Restore the library from the backup drive **first** (above, with `scripts/restore.ts`), then
   `sh scripts/launchd/install-login-item.sh`, and only then choose the drive in Settings › Backup. With an
   app older than 1.3.0, choosing the drive while the library is empty would empty the backup.
5. Tailscale: install, sign in, `tailscale serve --bg 4747` (the user runs it), then Settings › Phones › Find my
   Tailscale address › Turn on. The address follows the Mac's name, so the phones open the new address and add it
   to the home screen again.
6. The first collections refresh asks the Keychain once (Allow). `npm run privacy:refresh` rebuilds the private
   privacy list. Create the monthly health check again in Claude Desktop (docs/runbook.md › Monthly health check).
7. The Notes pane of the Claude desktop app (docs/working-with-claude.md) is a plug-in with its own private
   repository in the same account: `gh repo clone <account>/session-notes ~/.claude/skills/session-notes`.
