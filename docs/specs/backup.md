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
- `BAK-2.4` This holds on a FAT32 drive too, which keeps times in steps of 2 seconds and in local time: there, a copy has
  the same time as its file when they are up to 2 seconds apart, or the hour of a clock change (give or take 2 seconds).
  On a drive of any other format, or when the app can't tell the format, only 1 second is allowed.
- `BAK-2.5` A run counts as removed the videos and files that left the library, not hidden or temporary files, such as the
  `._` files macOS adds to each copy on FAT32 and exFAT.

### BAK-3 — Readable without the app

- `BAK-3.1` The backup folder `Dance Library Backup/` holds `backup-manifest.json` (`formatVersion`), `README.txt`,
  `library.sqlite` (a consistent copy) and `videos/<id>/` with `video.mp4` (if local), `video.json`, `thumb.jpg` and
  `preview.mp4`.
- `BAK-3.2` `video.json` contains title, categories, tags, notes, song, markers, loops, practice position and source.
- `BAK-3.3` Every file of the backup is replaced in one step: if the drive is unplugged in the middle of a backup, each
  file there is the previous one or the new one, never half of it. That includes `backup-manifest.json`, which says
  whose backup it is.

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
  backup there runs normally and writes the new ID (unless that backup is newer by then, BAK-6.12). The library that
  made that backup (the old Mac) is then refused there (BAK-6.7), also when the restore used the `video.json` files.
- `BAK-4.8` A restore doesn't bring back the backup drive: the one chosen in this library before restoring stays
  chosen; if there was none, none is, and no backup starts until I choose one. Not after a restore that couldn't read an
  older file (BAK-4.21).
- `BAK-4.9` Backups made by earlier versions, without a library ID, still restore; and a backup with one keeps
  `formatVersion` 1, so the previous release can restore it.
- `BAK-4.10` A video folder that the backup's database doesn't know (BAK-6.4) isn't restored, and stays in the backup.
  A library rebuilt from the `video.json` files (BAK-4.2) gets every folder whose `video.json` is usable (BAK-4.12),
  also those.
- `BAK-4.11` A restore that fails leaves the library empty, without the files it had copied, and the backup as it was,
  so it's still refused (BAK-4.5) and the restore can be tried again. A file that was already in the library's folder
  is as it was before, with its content and its time. A rebuild from the `video.json` files that finds no video it can
  read counts as failed.
- `BAK-4.12` **Given** a rebuild from the `video.json` files (BAK-4.2) where some of them are missing, damaged or of
  another format, **then** the other videos are restored, also the clips cut from a video that was left out. Settings ›
  Backup says, where the offer to restore was, how many were left out and in which folders of the backup they are, and
  that putting their `video.mp4` in the Inbox adds them again without their details. The message stays until I leave
  the page. Those folders stay in the backup (BAK-6.4), also when this library had deleted those videos for good before
  the restore, and the app's log names them too. A `video.json` that the drive fails to read isn't a damaged one: the
  restore fails (BAK-4.11), because a later try may still read the video's details.
- `BAK-4.13` **Given** a backup where the drive fails to read a `video.mp4`, a `thumb.jpg` or a `preview.mp4`, **when**
  I restore, from the database or from the `video.json` files, **then** everything else is restored: the other videos,
  and that video with its details, categories, tags, markers, loops and place in the practice list. A file that fails is
  read a second time before it's given up, and no half-copied file stays in the library. A file of that video that is
  still in the library's folder, because only the library's database was lost, is used instead and never removed; the
  app's log names the drive's bad copy, and the next backup writes it again. So is one in the trash of this Mac, when an
  item of the backup's trash has it: the app knows it by its size, or, when the item's number doesn't say which file it
  is, by its size and time, and only when one file and one video fit. When both places have the same
  file, only the one in the trash stays.
- `BAK-4.14` It only counts as a file that can't be read if the drive still answers right after it: the backup's
  `backup-manifest.json` can be read and says the same as before. If it doesn't (the drive was unplugged), if the Mac
  can't write the copy (its disk is full), or if not one `video.mp4` of the backup can be copied, the restore fails and
  the library stays empty (BAK-4.11).
- `BAK-4.15` Settings › Backup then says, where the offer to restore was, how many files the drive couldn't read and that
  everything else was restored. It lists each one with its video's title and its place in the backup
  (`videos/<id>/video.mp4`), and says that they stay in the backup and that a video with a link can be downloaded again
  from its page. The message stays until I leave the page, next to the one of BAK-4.12 if there are both. The app's log
  and `scripts/restore.ts` name the files too.
- `BAK-4.16` A video whose `video.mp4` couldn't be copied is in the library with the status "Error", and with its
  thumbnail if that one was copied. Its page says, where the video would play, that the backup drive couldn't read its
  file and that it's still in the backup, with a "Download" button there if the video has a link (not for a clip, whose
  link is the whole original). A download that fails leaves the page like that, and the Queue says why; a new download
  takes the place of the failed one there. Once downloaded, it plays with the details, markers and loops it had. The
  library knows that the file is missing until it has one again, also after another restore from any of its backups. This
  isn't so for a video that has a newer file (BAK-4.21).
- `BAK-4.17` A thumbnail or a preview that couldn't be copied is made again from the video by itself, at the same moment
  of the video as before. A video that is a link only, or whose `video.mp4` is missing too, shows no picture instead.
  A file put back from the trash without its preview gets a new one too.
- `BAK-4.18` A later restore from a backup of that library tries those files again: a video whose `video.mp4` can be read
  this time has it back and plays, also if it was made a link in the meantime without being kept as a link only.
- `BAK-4.19` When the backup's database is usable, a `video.json` that the drive fails to read isn't needed: the restore
  goes on without a word, and the app writes it again from the database, in the library and, with the next backup, on the
  drive.
- `BAK-4.20` When a restore succeeds, the backup's copy replaces a file that was already in its video's folder, because
  only the library's database was lost, unless the drive can't read that copy (BAK-4.13). It doesn't replace the newer
  file of BAK-4.21.
- `BAK-4.21` **Given** a video that is a link only in the backup, with its file in the trash, and that I downloaded again
  after it, **when** only the library's database was lost and I restore, from the backup's database or from the
  `video.json` files, **then** the newer file is the video's and plays, and the older one stays in the trash (CLP-4.9). The next backup copies the newer one,
  like any changed file. When the drive can't read the older one and it isn't on this Mac either, the restore says so,
  apart from the files of BAK-4.15, and that the next backup replaces it on the drive. After such a restore no backup drive is chosen, so no backup starts until I choose one. Settings shows this until I choose a backup drive, also after I leave the page. A preview of it that can't be read doesn't count: the app makes a new one.
  In a restore from the `video.json` files, when the drive has no copy of the older one to compare with, the app can't
  tell which one it found: the file goes to the trash, and nothing is deleted.
- `BAK-4.22` **Given** an item in the trash whose own file isn't the one on this drive (the drive has another file of the
  same video, of another size), **when** I restore from the backup's database, **then** the drive's file gets an item of
  its own in the trash, with 30 days from the restore, and the first item keeps its size and doesn't get that file. If
  its own file isn't on this Mac, it goes on waiting for it (CLP-4.7), and the next backups leave that file on the drive
  that has it. An item whose size isn't known gets the drive's file. If another
  item of that video has the size of the drive's file, and no file on this Mac, that item gets it. A
  file that its item already has here isn't added again.
- Note: a backup made before 1.7.2 can have a wrong size for an item. The restore then shows the same video twice in the
  trash, once with its file and once without. No file is lost.

### BAK-5 — Last backup and warning

- `BAK-5.1` Settings and the header show when the last successful backup ran.
- `BAK-5.2` If there has been none for 7 days (or never, once the library has videos), a warning is shown.

### BAK-6 — Deletions reach the backup after 30 days, and only from its own library

- `BAK-6.1` A video in the app trash stays in the backup.
- `BAK-6.2` Only when it is purged from the trash does the next backup remove its folder.
- `BAK-6.3` A file moved to the trash by "keep as link only" stays in the backup until purged, and if the video has more
  than one file in the trash, until the last one is. A restore puts it back in the trash.
- Note: a rebuild from the `video.json` files (BAK-4.2) does so from 1.6.3 on. The files written before don't say that
  the file was in the trash, so the rebuild gives it back to its video.
- `BAK-6.4` When a video is purged, the library keeps its ID for good (unless a restore leaves that video out,
  BAK-4.12), and each drive's next backup removes the folders of those IDs. A video folder the library doesn't know and
  didn't purge stays in the backup.
- Note: the IDs are kept from 1.3.0 on. A video purged before that, whose folder was still on a drive, may stay
  there: only some of those IDs are still known.
- `BAK-6.5` **Given** a library whose videos were all purged, **when** its own backup runs, **then** their folders leave
  the backup, like any other deletion.
- `BAK-6.6` Every library has an ID from the start: made with the library, or at the first start of 1.3.0. Each backup
  writes it in `backup-manifest.json` (`libraryId`); the first one on a drive writes it before anything else, so that
  one cut short is still known as this library's. The first one over an empty backup without an ID (BAK-6.8) does too.
- `BAK-6.7` **Given** a drive whose backup has another library's ID (not this one's, nor one it was restored from,
  BAK-4.7; BAK-6.8 has the one exception), **then** no backup runs, neither by itself nor with "Back up now", and
  nothing in that backup changes, however many videos either of them has.
- `BAK-6.8` An ID can be missing or lost: the backup has none (made before 1.3.0, or a first backup cut short before
  1.4.0), or this library got its own when it already had videos (it was updated, or its database went back to an older
  copy). The backup is then this library's only if it holds at least one video this library has or deleted, and no
  restored library took it over (BAK-4.7). A backup with no ID whose readable manifest says it has no videos is free
  too. A library rebuilt from the `video.json` files (BAK-4.2), or restored from a backup without an ID, can't know the
  IDs it had, so its other drives follow this rule as well. The next backup writes the ID.
- `BAK-6.9` When a library with videos is refused, Settings › Backup says that the backup there is another library's,
  with its number of videos and its date (when known), that a library restored on another Mac may have taken it over,
  and asks for another drive or folder. An empty library gets BAK-4.5 or BAK-4.6 instead.
- `BAK-6.10` While a drive is refused, "Back up now" is disabled, and the stopped backup doesn't count as a failed run or
  as the last backup (BAK-5).
- `BAK-6.11` A connected drive that can't be read isn't refused, because it isn't known whose backup it has: Settings
  still opens, and a backup there changes nothing and counts as a failed run.
- `BAK-6.12` **Given** a restored library and a drive with a backup that it could go on with (BAK-4.7, BAK-6.8), but
  which is newer than the last backup of that library this one was restored from (for an ID it had before the restore:
  newer than the backup restored, or than the older date it already had for that ID), or has no date, **then** no backup
  runs there, neither by itself nor with "Back up now", and nothing in that backup changes. This also holds when that
  drive was already the chosen one (BAK-4.8).
- `BAK-6.13` Settings › Backup then says that the drive has a newer backup of this library, with its number of videos
  and its date (when known), and the date of the one this library was restored from; that nothing was backed up, so it
  stays as it is; and that I can choose another drive or folder, or restore the newer one into an empty library.
- `BAK-6.14` A backup never removes a file that the library is only missing: the `thumb.jpg` of any video, and its
  `video.mp4` and `preview.mp4` unless I kept the video as a link only and they have left the trash (BAK-6.3), and any
  other file of its folder that a restore couldn't read. The file of a trash item that isn't on this Mac stays too,
  until I empty the trash or the video has a file again, and for a deleted video until that video leaves the trash
  (CLP-4.6, CLP-4.7). So a file that a restore couldn't read (BAK-4.13) stays as it is in the backup, on every drive,
  until the library has that file again (downloaded, or made again); only then does the next backup put the new one in
  its place, like any changed file (BAK-2.1). What I delete still leaves the backup as before (BAK-6.2, BAK-6.3).
- Note: "newer" goes by the dates the Mac wrote in the backups, until they are numbered (#65). A library restored with
  1.3.0 or 1.3.1 doesn't know which backup it came from, so BAK-6.12 starts with the first restore after this change.
