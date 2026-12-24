# Spec — Adding videos (ADD)

<!-- criteria -->

### ADD-1 — Paste links, playlists, skip duplicates

- `ADD-1.1` **Given** the Add page, **when** I paste several lines with YouTube watch, `youtu.be`, Shorts and playlist
  URLs and press Add, **then** each line gets a result: queued, duplicate (with the existing video's title) or invalid.
- `ADD-1.2` **Given** a playlist URL, **when** it is resolved, **then** one video is created per entry, and entries
  whose YouTube ID is already in the library are skipped and counted as duplicates.
- `ADD-1.3` **Given** a video already in the library (downloaded or linked), **when** I paste any URL form of it,
  **then** nothing new is created.

### ADD-2 — Other sites, best effort

- `ADD-2.1` **Given** a public Instagram, TikTok or Facebook link, **when** I add it, **then** it is accepted and
  resolved by the downloader;
- `ADD-2.2` a failure shows the downloader's error on the job and the video, and can be retried.

### ADD-3 — Source metadata and chapters

- `ADD-3.1` **Given** a resolved link, **then** the video keeps the source title (as title and as `source title`),
  channel or account, link, upload date and description;
- `ADD-3.2` the title can be edited without losing the source title.
- `ADD-3.3` **Given** a source with chapters, **then** each chapter becomes a marker (`kind: chapter`) at its start time
  with the chapter title.

### ADD-4 — Background queue

- `ADD-4.1` **Given** queued downloads, **then** the Queue page shows each job with type, video, status and progress
  (0–100%).
- `ADD-4.2` **When** I pause the network queue, **then** no new download starts until I resume;
- `ADD-4.3` a single job can be paused and resumed.
- `ADD-4.4` **When** a job fails, **then** it shows the error and **Retry** puts it back in the queue.
- `ADD-4.5` Downloads are spaced out: the next network job starts only after `downloadSpacingSeconds` (default 15, plus
  up to 50% random jitter) since the previous one finished.
- `ADD-4.6` Jobs that were running when the app stopped are queued again at the next start.

### ADD-5 — Inbox folder

- `ADD-5.1` **Given** a video file copied into the Inbox (default `<library>/Inbox`), **when** its size has been stable
  for two scans, **then** it is imported: a video is created with the file name (without extension) as title and the
  recording date from the file's metadata when present, the file moves to `<library>/Originals/`, and shrinking is
  queued.
- `ADD-5.2` Hidden files, partial downloads (`.part`, `.crdownload`, `.download`) and non-video extensions are ignored.
- `ADD-5.3` **Given** Settings, **when** I choose another Inbox folder (e.g. Downloads), **then** that folder is scanned
  instead.
- `ADD-5.4` **Given** a local video without its file and with no job waiting, paused or running (a restore couldn't read
  its file, BAK-4.16, or its shrinking failed), **when** the file it was imported from (the same content) arrives in the
  Inbox, **then** no new video is created: the file moves to `Originals/` and is shrunk into that same video, which
  keeps its title and details, categories, tags, markers, loops, place in the practice list, and the moments of its
  thumbnail and preview. A failed job of that video leaves the Queue.
- `ADD-5.5` If that shrinking fails, the video is without its file as before: its page says the same, the Queue says
  why, and the original is kept (ADD-6.2).
- `ADD-5.6` A video in the trash gets its file back in the same way and stays in the trash, with the days it had left.
  The Inbox page says "In the trash" next to it, and restoring it from the trash brings it back with its file.
- `ADD-5.7` **Given** a clip without its file, cut from a longer video that has been deleted for good, **when** the
  longer video's file arrives in the Inbox, **then** it's imported as a new video, so I can cut it again. The clip stays
  as it is, because the app doesn't keep where in the longer video it was cut. The same file once more is a duplicate
  of that new video. While the longer video is still in the library or the trash, ADD-5.4 or ADD-7.1 applies to it.
  What a cut that failed leaves behind isn't a clip that lost its file.
- `ADD-5.8` If the app can't take a file in (for example, the disk is full), nothing is left half done: the file is in
  the Inbox again, no video is added, and a video without its file is as it was, also its `video.json`. The file is tried
  again after 5 minutes, or as soon as its size changes.
- Note: the app knows a file again by the list of originals in its database. A library rebuilt from the `video.json`
  files (BAK-4.2) has no such list, so there the file is imported as a new video.

### ADD-6 — Confirm & remove originals

- `ADD-6.1` **Given** imported originals, **then** the Inbox page lists them with their video and status.
- `ADD-6.2` **When** I press "Confirm & remove originals" for one video or for all, **then** each original whose video
  has its file, or has been deleted for good, goes to the Mac Trash and is marked removed; the others are kept, also
  the ones still processing. A duplicate counts as an original of the video it duplicates. If several videos came from
  the same file, each of them has to have its file or be gone.
- `ADD-6.3` The original of a longer video that has been deleted for good is kept too while a clip cut from it has no
  file and the original hasn't been imported again (ADD-5.7).
- `ADD-6.4` An original that is kept because of a missing file, with no job for its video, says "Kept: its video has no
  file" on the Inbox page, with the video's name and status, instead of "Already in library" and its removal. If the
  original is still in `Originals/`, it has the button "Use this file", which does the same as putting the file in the
  Inbox again (ADD-5.4 to ADD-5.7). This includes originals recorded as duplicates by earlier versions, and ones whose
  shrinking failed. An original whose place can't be read has no button, and the rest of the page works.
  While the app checks the file, the button says "Checking the file…" and can't be pressed again.
- `ADD-6.5` A file in `Originals/` belongs to one original. A new file never gets the place of a listed original whose
  own file isn't there (as after a restore on another Mac): it gets a numbered name. Names that differ only in capitals
  or in how an accent is stored are the same place, as on the Mac's disk. If an earlier version gave two
  originals the same place, removing one only marks it removed, and the file stays for the other.
- `ADD-6.6` "Use this file" compares the file's whole content with the original's first. With another file in its place,
  it says that the original is no longer in the Originals folder. Then, or if it fails (for example, the disk is full),
  no video is added or changed, and the original stays as it was. The page itself only compares the sizes.

### ADD-7 — Duplicate warning

- `ADD-7.1` **Given** a file whose content (SHA-256) was imported before, and which no video is missing (ADD-5.4,
  ADD-5.7), **when** it arrives in the Inbox, **then** no new video is created, the original is listed as "Already in
  library" with the existing video, and it can be removed like other originals.
- `ADD-7.2` **Given** a link already in the library, **then** the Add result says "Already in library" with the title.

### ADD-8 — New view

- `ADD-8.1` **Given** a newly added video, **then** it has no category values and appears in the **New** view.
- `ADD-8.2` **When** I give it any category value, **then** it leaves the New view.
