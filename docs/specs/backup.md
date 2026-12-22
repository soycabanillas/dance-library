# Spec — Backup and restore (BAK)

<!-- criteria -->

### BAK-1 — Pick a drive once, automatic backups, "Back up now"

- `BAK-1.1` Settings lists external drives (`/Volumes/*` except the startup disk) and accepts a custom folder.
- `BAK-1.2` **Given** a chosen drive, **when** it appears (plugged in) after being absent, **then** a backup starts by
  itself.
- `BAK-1.3` While it stays plugged in, a new backup starts when the last one is older than 24 hours.
- `BAK-1.4` "Back up now" starts a backup right away (refused if the drive is missing or a backup is running).
- Note: when the drive already holds a backup, BAK-6.4 to BAK-6.10 decide first whether any backup may start.

### BAK-2 — Incremental

- `BAK-2.1` A video file is copied only when it is missing in the backup or its size or modification time differ.
- `BAK-2.2` Sidecars are rewritten only when their content changed.
- `BAK-2.3` A second backup with no changes copies nothing.

### BAK-3 — Readable without the app

- `BAK-3.1` The backup folder `Dance Library Backup/` holds `backup-manifest.json` (`formatVersion`), `README.txt`,
  `library.sqlite` (a consistent copy) and `videos/<id>/` with `video.mp4` (if local), `video.json`, `thumb.jpg` and
  `preview.mp4`.
- `BAK-3.2` `video.json` contains title, categories, tags, notes, song, markers, loops, practice position and source.

### BAK-4 — Restore

- `BAK-4.1` **Given** an empty library and a backup, **when** I restore, **then** videos, categories, tags, markers,
  loops, practice list, trash and settings come back and files are copied.
- `BAK-4.2` If the backup's database is missing or unreadable, the library is rebuilt from the `video.json` files.
- `BAK-4.3` Restore is refused if the library already has videos.
- `BAK-4.4` Also available as `node scripts/restore.ts`.
- `BAK-4.5` **Given** an empty library and a chosen drive with a backup that can be restored, **then** Settings › Backup
  says how many videos that backup has, its date, and that nothing was backed up so it stays as it is, with a
  "Restore this backup" button that restores it without typing the folder.
- `BAK-4.6` If that backup can't be restored (its `backup-manifest.json` is missing, damaged or of a newer format),
  the message says so and asks for another drive or folder, without the button.
- `BAK-4.7` After a restore, the library counts as the one that made that backup: the next backup to it runs
  normally, also when the library was rebuilt from the `video.json` files.
- `BAK-4.8` A drive chosen before restoring stays the chosen one, whatever drive the restored settings name.
- `BAK-4.9` Backups made by earlier versions, without a library ID, still restore; and a backup with one keeps
  `formatVersion` 1, so the previous release can restore it.

### BAK-5 — Last backup and warning

- `BAK-5.1` Settings and the header show when the last successful backup ran.
- `BAK-5.2` If there has been none for 7 days (or never, once the library has videos), a warning is shown.

### BAK-6 — Deletions reach the backup after 30 days, and only from its own library

- `BAK-6.1` A video in the app trash stays in the backup.
- `BAK-6.2` Only when it is purged from the trash does the next backup remove its folder.
- `BAK-6.3` A file moved to the trash by "keep as link only" stays in the backup until purged.
- `BAK-6.4` **Given** an empty library (no videos, not even in the trash) and a drive whose backup has videos, **then**
  no backup runs, neither by itself nor with "Back up now", and nothing in that backup changes, also when this
  library made it.
- `BAK-6.5` **Given** a library with videos and a drive with another library's backup, **then** no backup runs, neither
  by itself nor with "Back up now", and nothing in that backup changes.
- `BAK-6.6` In that case Settings › Backup says that the backup there is another library's, with its number of videos
  and its date (when known), and asks for another drive or folder.
- `BAK-6.7` A backup is this library's when both have the same library ID: made at the library's first backup, kept in
  its database and written in `backup-manifest.json` (`libraryId`).
- `BAK-6.8` When the backup or the library has no ID yet (made before 1.3.0, or after going back to an older release),
  the backup is this library's if they share at least one video; the next backup then writes the ID.
- `BAK-6.9` A folder without a backup, or whose backup has no videos, is free: any library can back up there.
- `BAK-6.10` While BAK-6.4 or BAK-6.5 holds, "Back up now" is disabled, and the stopped backup doesn't count as a
  failed run or as the last backup (BAK-5).
