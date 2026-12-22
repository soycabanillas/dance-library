# Spec — Backup and restore (BAK)

<!-- criteria -->

### BAK-1 — Pick a drive once, automatic backups, "Back up now"

- `BAK-1.1` Settings lists external drives (`/Volumes/*` except the startup disk) and accepts a custom folder.
- `BAK-1.2` **Given** a chosen drive, **when** it appears (plugged in) after being absent, **then** a backup starts by
  itself.
- `BAK-1.3` While it stays plugged in, a new backup starts when the last one is older than 24 hours.
- `BAK-1.4` "Back up now" starts a backup right away (refused if the drive is missing or a backup is running).
- Note: when the drive already holds a backup, BAK-6.6 to BAK-6.10 decide first whether any backup may start.

### BAK-2 — Incremental

- `BAK-2.1` A video file is copied only when it is missing in the backup or its size or modification time differ
  (BAK-2.4 says when two times are the same).
- `BAK-2.2` Sidecars are rewritten only when their content changed.
- `BAK-2.3` A second backup with no changes copies nothing.
- `BAK-2.4` This holds on a FAT32 drive too, which keeps times in steps of 2 seconds and in local time. A copy whose time
  is on such a step has the same time as its file when they are up to 2 seconds apart, or the hour of a clock change
  (give or take 2 seconds). Otherwise only 1 second is allowed.
- `BAK-2.5` A run counts as removed the videos and files that left the library, not hidden or temporary files, such as the
  `._` files macOS adds to each copy on FAT32 and exFAT.

### BAK-3 — Readable without the app

- `BAK-3.1` The backup folder `Dance Library Backup/` holds `backup-manifest.json` (`formatVersion`), `README.txt`,
  `library.sqlite` (a consistent copy) and `videos/<id>/` with `video.mp4` (if local), `video.json`, `thumb.jpg` and
  `preview.mp4`.
- `BAK-3.2` `video.json` contains title, categories, tags, notes, song, markers, loops, practice position and source.

### BAK-4 — Restore

- `BAK-4.1` **Given** an empty library and a backup, **when** I restore, **then** videos, categories, tags, markers,
  loops, practice list, trash and settings (except the backup drive, BAK-4.8) come back and files are copied.
- `BAK-4.2` If the backup's database is missing or unreadable, the library is rebuilt from the `video.json` files.
- `BAK-4.3` Restore is refused if the library already has videos.
- `BAK-4.4` Also available as `node scripts/restore.ts`.
- `BAK-4.5` **Given** an empty library and a chosen drive with a backup that can be restored, **then** Settings › Backup
  says how many videos that backup has, its date, and that nothing was backed up so it stays as it is, with a
  "Restore this backup" button that restores it without typing the folder.
- `BAK-4.6` If that backup can't be restored (its `backup-manifest.json` is missing, damaged or of a newer format),
  the message says so and asks for another drive or folder, without the button.
- `BAK-4.7` A restored library gets a new ID of its own and remembers the ID of the backup it came from, so the next
  backup there runs normally and writes the new ID. The library that made that backup (the old Mac) is then refused
  there (BAK-6.7), also when the restore used the `video.json` files.
- `BAK-4.8` A restore doesn't bring back the backup drive: the one chosen in this library before restoring stays
  chosen; if there was none, none is, and no backup starts until I choose one.
- `BAK-4.9` Backups made by earlier versions, without a library ID, still restore; and a backup with one keeps
  `formatVersion` 1, so the previous release can restore it.
- `BAK-4.10` A video folder that the backup's database doesn't know (BAK-6.4) isn't restored, and stays in the backup. A
  library rebuilt from the `video.json` files (BAK-4.2) gets every folder, also those.
- `BAK-4.11` A rebuild from the `video.json` files that fails leaves the library empty and the backup as it was, so it's
  still refused (BAK-4.5) and the restore can be tried again.

### BAK-5 — Last backup and warning

- `BAK-5.1` Settings and the header show when the last successful backup ran.
- `BAK-5.2` If there has been none for 7 days (or never, once the library has videos), a warning is shown.

### BAK-6 — Deletions reach the backup after 30 days, and only from its own library

- `BAK-6.1` A video in the app trash stays in the backup.
- `BAK-6.2` Only when it is purged from the trash does the next backup remove its folder.
- `BAK-6.3` A file moved to the trash by "keep as link only" stays in the backup until purged.
- `BAK-6.4` When a video is purged, the library keeps its ID for good, and each drive's next backup removes the folders
  of those IDs. A video folder the library doesn't know and didn't purge stays in the backup.
- Note: the IDs are kept from 1.3.0 on. A video purged before that, whose folder was still on a drive, may stay
  there: only some of those IDs are still known.
- `BAK-6.5` **Given** a library whose videos were all purged, **when** its own backup runs, **then** their folders leave
  the backup, like any other deletion.
- `BAK-6.6` Every library has an ID from the start: made with the library, or at the first start of 1.3.0. Each backup
  writes it in `backup-manifest.json` (`libraryId`).
- `BAK-6.7` **Given** a drive whose backup has another library's ID (not this one's, nor one it was restored from,
  BAK-4.7; BAK-6.8 has the one exception), **then** no backup runs, neither by itself nor with "Back up now", and
  nothing in that backup changes, however many videos either of them has.
- `BAK-6.8` An ID can be missing or lost: the backup has none (made before 1.3.0, or a first backup cut short), or this
  library got its own when it already had videos (it was updated, or its database went back to an older copy). The backup
  is then this library's only if it holds at least one video this library has or deleted, and no restored library took
  it over (BAK-4.7). A backup with no ID whose readable manifest says it has no
  videos is free too. A library rebuilt from the `video.json` files (BAK-4.2) can't know the IDs it had, so its other
  drives follow this rule as well. The next backup writes the ID.
- `BAK-6.9` When a library with videos is refused, Settings › Backup says that the backup there is another library's,
  with its number of videos and its date (when known), that a library restored on another Mac may have taken it over,
  and asks for another drive or folder. An empty library gets BAK-4.5 or BAK-4.6 instead.
- `BAK-6.10` While a drive is refused, "Back up now" is disabled, and the stopped backup doesn't count as a failed run or
  as the last backup (BAK-5).
- `BAK-6.11` A connected drive that can't be read isn't refused, because it isn't known whose backup it has: Settings
  still opens, and a backup there changes nothing and counts as a failed run.
