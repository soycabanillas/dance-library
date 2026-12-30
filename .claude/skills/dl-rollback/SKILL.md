---
name: dl-rollback
description: Roll the Dance Library app running on this Mac back to the previous release (or a named older tag) when a new release misbehaves. Has npm run rollback run in the main checkout (a desktop-app session asks the user to run it in Terminal), asks the user before restoring or keeping the database when a migration was added, checks health and reports. Never changes main; the fix comes later as a new patch release. Use when the user says the new version is broken and wants to go back, or after a failed deploy.
---

# Roll back

Runbook: docs/runbook.md › Roll back. Rules: `docs/process.md` § 8–9.

A rollback needs no "merge" (it goes back to code the user already approved), but it restarts the running app:
do it when the user asks for it, or after a failed deploy with their OK.

## Steps

1. Work in the main checkout (`~/Developer/DanceVideos`), as for `/dl-deploy`. A session of the Claude desktop app
   can't leave its worktree: the user runs each `npm run rollback` command below in Terminal there and pastes what it
   prints, and the session checks `curl -s http://localhost:4747/api/version` afterwards. A session that can leave its
   worktree (ExitWorktree, keep) runs them itself.
2. See the plan: `npm run rollback -- --dry-run` (or `--to v1.2.0` for an older release).
   **Going back to before 1.5.0:** ask the user first whether a restore ever listed files that the backup drive
   couldn't read (BAK-4.15; `app.log` names them). That version's next backup, which starts by itself when the drive
   is plugged in, deletes them from the drive, and they may be the only copies. If so, the user unplugs the drive before
   the rollback and keeps it unplugged until 1.5.0 or later runs again.
   **Going back to before 1.8.0:** ask the user to look in the Trash for items whose file isn't on this Mac (CLP-4.6). That
   version deletes them after their 30 days, some at its first start, and marks the file as given up: every later backup
   deletes it from the drives, also once 1.8.0 runs again. For each file they want, they first copy
   `Dance Library Backup/videos/<ID>` from the drives to another place.
   **Going back to before 1.9.0:** ask the user to copy the library's `.trash` and `videos` folders to another place
   first (CLP-4.9, CLP-4.11: a file in the Trash can lie in either; Cmd-Shift-. shows `.trash` in Finder, and a copy
   on the same disk takes almost no space). That version deletes a file in the Trash for good once its 30 days are
   over, some at its first start, also while its video is only getting a new file, which may still fail; the next
   backup then deletes it from the drives. Tell them also not to press "Restore" on a video's file in the Trash while
   it runs: if the video has another file, or gets one later from the Queue, the restored file is lost without a word.
   Once 1.9.0 or later runs again, they look in the Trash. If a file they want is gone, they look for it in the copy:
   in `videos/<ID>`, with the ID that the address of the video's page ends with, and in the numbered folders of
   `.trash`, playing each `video.mp4` (they have no titles). They put a copy of that file in the Inbox, named as they
   want the video's title: it comes in as a new video. Never put the copied folders back in the library: they could
   replace newer files. They delete the copy only when every file they wanted plays in the app.
3. **If no migration was added** since that release, run `npm run rollback`. Nothing is lost.
4. **If a migration was added**, the script stops (exit 2) and lists what changed in the library since the deploy.
   **Ask the user**, with that list:
   - restore the copy made before the deploy (recommended: the older code may misread what the newer one wrote;
     the changes since the deploy are lost, video files added since then stay on disk); then
     `npm run rollback -- --restore-db`;
   - or keep the current database (keeps those changes); then `npm run rollback -- --keep-db`.
5. The script copies the database first, checks out the older tag (detached), runs `npm ci` if needed, reinstalls
   the login item and checks health.
6. Report: the version now running, and what happened to the database. `main` is unchanged. Going back to before
   1.2.0 also puts the login item's own output back into `<library>/logs`: tell the user the app may not start
   after the next Mac restart (exit code 78, MAC-1) until the fix's release is deployed (`/dl-troubleshoot`).
7. Next: the fix comes as a new patch release (`/dl-fix-bug`); its deploy puts the checkout back on `main`.

## Never

- Revert commits on `main`, delete or move tags, or force-push.
- Restore a database copy without the user's answer in this chat.
