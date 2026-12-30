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
   **Going back to before 1.9.0:** ask the user to look in the Trash for items that say "The video is getting a new
   file" (CLP-4.9). That version deletes such a file for good after its 30 days, some at its first start, although the
   download may still fail, and the next backup deletes it from the drives. First they let those downloads finish or
   fail (resuming the paused ones on the Queue page), or copy the library's `.trash` folder to another place. Tell
   them also to press "Restore" there on a file in the Trash only if its video has no file and the Queue shows no
   "Download" or "Shrink" of it, also none that failed. Otherwise the file is lost: at once, or when that work writes
   the new file over it, also after "Retry". If the Queue shows one, they wait until 1.9.0 or later runs again.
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
