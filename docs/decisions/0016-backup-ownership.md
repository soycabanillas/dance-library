# 0016 — Whose backup it is, and which deletions reach it

- **Status:** accepted · 2026-12-22 (BAK-4, BAK-6; issue #62)

## Context

A backup made the drive look like the library: it removed every video folder the library didn't know. An empty library
(a new Mac) or another library on the same drive therefore emptied the backup that was there, just when it was needed.

## Decision

- **A library has an ID** (settings `library.id`), made when it first opens and written in `backup-manifest.json` as
  `libraryId`. A backup with another ID is refused before anything is written. The rule is one pure function,
  `backupRefusal` in `src/server/domain/backup.ts`.
- **A deletion is recorded, not guessed:** a trigger puts the ID of every video deleted from the database in
  `purged_videos`, for good, and a backup removes only those folders. A library that never had a video can't remove it,
  even if the check above were wrong. As a trigger it also records what an older release deletes after a rollback.
- **A restored library is a new one:** it gets a new ID and remembers the ones it comes from (`library.formerIds`), so it
  takes the backup over with its next run, and the old Mac is refused from then on. A restore doesn't bring the backup
  drive back: a trial restore would otherwise take the real backup over by itself.
- **When an ID is missing or lost, one shared video decides:** a backup from before 1.3.0 or one cut short, or a library
  that got its ID when it already had videos (`library.mayAdopt`: updated, or its database went back to an older copy).
  A video it deleted counts as shared. Video IDs are random, so two libraries share one only when they come from the
  same one. A restored library's backups say so (`restored` in the manifest), and are never taken this way: otherwise
  an old Mac that updates later would take its backup back.

## Alternatives

- **Only the ID, with folders still removed by comparison:** a library with the right ID and a damaged or emptied
  database would still empty the backup.
- **The ID in a file of the library folder:** it would survive a lost database, and an empty library would then pass as
  the owner.
- **Keeping the ID after a restore:** two Macs would then share one backup, each overwriting the other's database.

## Consequences

- The manifest only gains two fields, so `formatVersion` stays 1 and the previous release restores new backups.
- After a rollback, the older release writes backups without the ID and with its old rule; the next backup of a newer one
  writes the ID again.
- A folder no library claims stays on the drive: another library's, or a video purged before 1.3.0 that the drive hadn't
  lost yet (the migration lists the ones that uploads and imported files still name; of the rest no trace is left). A
  restore from the database skips it; one from the `video.json` files, which has nothing to compare with, brings it back
  (BAK-4.10).
- Two copies of one library folder made by hand before 1.3.0 count as the same library to each other's backups.
