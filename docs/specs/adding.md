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

### ADD-6 — Confirm & remove originals

- `ADD-6.1` **Given** imported originals, **then** the Inbox page lists them with their video and status.
- `ADD-6.2` **When** I press "Confirm & remove originals" for one video or for all, **then** each original whose video
  is ready (or that was a duplicate) goes to the Mac Trash and is marked removed; originals still processing are kept.

### ADD-7 — Duplicate warning

- `ADD-7.1` **Given** a file whose content (SHA-256) was imported before, **when** it arrives in the Inbox, **then** no
  new video is created, the original is listed as "Already in library" with the existing video, and it can be removed
  like other originals.
- `ADD-7.2` **Given** a link already in the library, **then** the Add result says "Already in library" with the title.

### ADD-8 — New view

- `ADD-8.1` **Given** a newly added video, **then** it has no category values and appears in the **New** view.
- `ADD-8.2` **When** I give it any category value, **then** it leaves the New view.
