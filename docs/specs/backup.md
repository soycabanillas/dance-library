# Spec — Backup and restore (BAK)

<!-- criteria -->

### BAK-1 — Pick a drive once, automatic backups, "Back up now"

- `BAK-1.1` Settings lists external drives (`/Volumes/*` except the startup disk) and accepts a custom folder.
- `BAK-1.2` **Given** a chosen drive, **when** it appears (plugged in) after being absent, **then** a backup starts by
  itself.
- `BAK-1.3` While it stays plugged in, a new backup starts when the last one is older than 24 hours.
- `BAK-1.4` "Back up now" starts a backup right away (refused if the drive is missing or a backup is running).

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

### BAK-5 — Last backup and warning

- `BAK-5.1` Settings and the header show when the last successful backup ran.
- `BAK-5.2` If there has been none for 7 days (or never, once the library has videos), a warning is shown.

### BAK-6 — Deletions reach the backup after 30 days

- `BAK-6.1` A video in the app trash stays in the backup.
- `BAK-6.2` Only when it is purged from the trash does the next backup remove its folder.
- `BAK-6.3` A file moved to the trash by "keep as link only" stays in the backup until purged.
