# Spec — Backup and restore (BAK)

### BAK-1 — Pick a drive once, automatic backups, "Back up now"

- Settings lists external drives (`/Volumes/*` except the startup disk) and accepts a custom folder.
- **Given** a chosen drive, **when** it appears (plugged in) after being absent, **then** a backup starts by itself.
  While it stays plugged in, a new backup starts when the last one is older than 24 hours.
- "Back up now" starts a backup right away (refused if the drive is missing or a backup is running).

### BAK-2 — Incremental

- A video file is copied only when it is missing in the backup or its size or modification time differ. Sidecars are
  rewritten only when their content changed. A second backup with no changes copies nothing.

### BAK-3 — Readable without the app

- The backup folder `Dance Library Backup/` holds `backup-manifest.json` (`formatVersion`), `README.txt`,
  `library.sqlite` (a consistent copy) and `videos/<id>/` with `video.mp4` (if local), `video.json`, `thumb.jpg` and
  `preview.mp4`. `video.json` contains title, categories, tags, notes, song, markers, loops, practice position and
  source.

### BAK-4 — Restore

- **Given** an empty library and a backup, **when** I restore, **then** videos, categories, tags, markers, loops,
  practice list, trash and settings come back and files are copied.
- If the backup's database is missing or unreadable, the library is rebuilt from the `video.json` files.
- Restore is refused if the library already has videos. Also available as `node scripts/restore.ts`.

### BAK-5 — Last backup and warning

- Settings and the header show when the last successful backup ran. If there has been none for 7 days (or never, once
  the library has videos), a warning is shown.

### BAK-6 — Deletions reach the backup after 30 days

- A video in the app trash stays in the backup. Only when it is purged from the trash does the next backup remove its
  folder. A file moved to the trash by "keep as link only" stays in the backup until purged.
