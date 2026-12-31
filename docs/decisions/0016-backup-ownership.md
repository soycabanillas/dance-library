# 0016 — Whose backup it is, and which deletions reach it

- **Status:** accepted · 2026-12-22 (BAK-4, BAK-6; issue #62); extended in 1.4.0 (BAK-6.12) and 1.5.0 (BAK-6.14)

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
  A rebuild from the `video.json` files takes the videos it leaves out off that list (1.4.0): the backup may have the
  only copy.
- **A restored library is a new one:** it gets a new ID and remembers the ones it comes from (`library.formerIds`), so it
  takes the backup over with its next run, and the old Mac is refused from then on. A restore doesn't bring the backup
  drive back: a trial restore would otherwise take the real backup over by itself.
- **When an ID is missing or lost, one shared video decides:** a backup from before 1.3.0 or one cut short, or a library
  that may have had an ID it doesn't know (`library.mayAdopt`): it got its own when it already had videos (it was
  updated, or its database went back to an older copy), or it was rebuilt from the `video.json` files or from a backup
  without an ID, which don't say the earlier ones.
  A video it deleted counts as shared. Video IDs are random, so two libraries share one only when they come from the
  same one. A restored library's backups say so (`restored` in the manifest), and are never taken this way: otherwise
  an old Mac that updates later would take its backup back.
- **A restored library doesn't write over a newer backup** (1.4.0): it keeps the date of the backup it came from, for each
  library it descends from (`library.restoredFrom`), and refuses a later one, which has what this library doesn't. That
  includes the library's own newer backups, when it was emptied and an older one was restored into it. The
  dates are the ones the Mac wrote, until backups are numbered (#65). There's no "replace it anyway": another folder on
  that drive keeps both.
- **A first backup says whose it is before it copies anything** (1.4.0), in a manifest without a format, which can't be
  restored yet. Cut short, it would otherwise look like a backup of unknown date, and a restored library would refuse it.
- **A missing file isn't a deleted one** (1.5.0): a restore skips the files that the drive can't read, so the library may
  lack a file whose only copy is in the backup. A backup used to remove what the library's folder didn't have. Now a
  file is given up only when a video was kept as a link and its file left the trash, which is recorded (`purged_files`),
  like the deletions above. The kind of the video isn't enough: a collection's "Add as link", a rebuild or the Trash can
  make a link of a video that only lost its file. That a file is missing is recorded too (`videos.file_missing`, and
  `fileMissing` in the `video.json`), because the video's status, error and kind change with what is tried next. Other
  files I put in a video's folder have no column, so their names are kept (`library.missingFiles`, and since 1.6.3
  `missingFiles` in the `video.json`, for a rebuild) until they're back. For the same reason a video kept as a link
  has `trashedFile` in its `video.json` while its file is in the trash (since 1.6.3): a file next to a link's
  `video.json` may also be one the video was only missing.
- **The file of a Trash item that isn't on this Mac leaves the backups by "Empty now", with its video when that is
  deleted for good, or when a new file of the video replaces it** (1.8.0): such an item has no Restore button and doesn't
  go after its 30 days, because its file may be on a drive that isn't this backup's, and I couldn't get it back in that
  time. Before, only "Put back" kept the file, by marking the video as missing it; with an older item that mark also kept
  a newer file I had then deleted for good.
- **A bad copy on a drive is written again** (1.5.0, 1.7.1): when the library still has the file, a restore gives it a
  new time, so every drive's next backup takes it for changed. A file locked in Finder keeps its time, and so does one
  that is in the Trash or goes back there, because its time is how the next restore finds it (1.9.0). The library
  remembers these with the backup it was restored from (`library.badCopies`, 1.7.1): that backup's next run writes the
  file again, once, when it is in its video's folder. The backup is known by what its manifest says (a hash of the
  file), not by its folder: another drive with the same name has another manifest, and a drive that comes back under
  another name has the same one. A run that still can't write a file (it is in the trash) names it under the
  manifest it ends with.
- **A trashed file in its video's own folder isn't copied over a drive's file of that video** (1.18.1): a restore that
  couldn't move it to the trash, or one before 1.15.0, left it there, and the drive may have the only copy of another file
  of that video. The one exception is the drive whose bad copy of it is remembered (`library.badCopies`). A drive without
  a `video.mp4` of that video gets it, with its preview.
- **A file downloaded after the backup stays** (1.11.0): the backup's database says that the video was a link only, with
  its file in the trash, and the library's folder has a file with another content. Then that one is the video's, and the
  older one goes to the trash. The restore compares them before it changes anything, with the file in the trash of this
  Mac or else with the drive's copy. Since 1.15.0 a rebuild from the `video.json` files does the same, with the drive's
  copy only: without one it can't tell, and the file goes to the trash.
  When neither can be read, the next backup would replace the drive's copy within 30 seconds of the restore. So the restore
  leaves no backup drive chosen, and none starts until I choose one. Making that drive wait 24 hours instead was built and
  dropped before its release: restarts, failed reads, renamed drives and copied folders each ended the wait too early.
- **A file fails alone only while the drive answers** (1.5.0): the manifest, read again after the failure, tells one bad
  file from an unplugged drive, whose restore fails as a whole.

## Alternatives

- **Only the ID, with folders still removed by comparison:** a library with the right ID and a damaged or emptied
  database would still empty the backup.
- **The ID in a file of the library folder:** it would survive a lost database, and an empty library would then pass as
  the owner.
- **Keeping the ID after a restore:** two Macs would then share one backup, each overwriting the other's database.

## Consequences

- The manifest only gains two fields, so `formatVersion` stays 1 and the previous release restores new backups.
- After a rollback to a release before 1.5.0, the next backup removes the files that a restore couldn't read.
- After a rollback, the older release writes backups without the ID and with its old rule; the next backup of a newer one
  writes the ID again.
- After a rollback to a release before 1.7.1, a backup to a drive changes its manifest and leaves `library.badCopies`
  alone: the mark for that drive then matches nothing, and the bad copy of a locked file, or of one in the
  Trash, stays there, as before 1.7.1. The
  mark only outlives a rollback during which no backup runs to that drive.
- A folder no library claims stays on the drive: another library's, or a video purged before 1.3.0 that the drive hadn't
  lost yet (the migration lists the ones that uploads and imported files still name; of the rest no trace is left). A
  restore from the database skips it; one from the `video.json` files, which has nothing to compare with, brings it back
  (BAK-4.10).
- Two copies of one library folder made by hand before 1.3.0 count as the same library to each other's backups.
