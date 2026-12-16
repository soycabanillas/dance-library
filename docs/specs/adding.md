# Spec — Adding videos (ADD)

### ADD-1 — Paste links, playlists, skip duplicates

- **Given** the Add page, **when** I paste several lines with YouTube watch, `youtu.be`, Shorts and playlist URLs and
  press Add, **then** each line gets a result: queued, duplicate (with the existing video's title) or invalid.
- **Given** a playlist URL, **when** it is resolved, **then** one video is created per entry, and entries whose YouTube
  ID is already in the library are skipped and counted as duplicates.
- **Given** a video already in the library (downloaded or linked), **when** I paste any URL form of it, **then** nothing
  new is created.

### ADD-2 — Other sites, best effort

- **Given** a public Instagram, TikTok or Facebook link, **when** I add it, **then** it is accepted and resolved by the
  downloader; a failure shows the downloader's error on the job and the video, and can be retried.

### ADD-3 — Source metadata and chapters

- **Given** a resolved link, **then** the video keeps the source title (as title and as `source title`), channel or
  account, link, upload date and description; the title can be edited without losing the source title.
- **Given** a source with chapters, **then** each chapter becomes a marker (`kind: chapter`) at its start time with the
  chapter title.

### ADD-4 — Background queue

- **Given** queued downloads, **then** the Queue page shows each job with type, video, status and progress (0–100%).
- **When** I pause the network queue, **then** no new download starts until I resume; a single job can be paused and
  resumed. **When** a job fails, **then** it shows the error and **Retry** puts it back in the queue.
- Downloads are spaced out: the next network job starts only after `downloadSpacingSeconds` (default 15, plus up to
  50% random jitter) since the previous one finished.
- Jobs that were running when the app stopped are queued again at the next start.

### ADD-5 — Inbox folder

- **Given** a video file copied into the Inbox (default `<library>/Inbox`), **when** its size has been stable for two
  scans, **then** it is imported: a video is created with the file name (without extension) as title and the
  recording date from the file's metadata when present, the file moves to `<library>/Originals/`, and shrinking is
  queued.
- Hidden files, partial downloads (`.part`, `.crdownload`, `.download`) and non-video extensions are ignored.
- **Given** Settings, **when** I choose another Inbox folder (e.g. Downloads), **then** that folder is scanned instead.

### ADD-6 — Confirm & remove originals

- **Given** imported originals, **then** the Inbox page lists them with their video and status.
- **When** I press "Confirm & remove originals" for one video or for all, **then** each original whose video is ready
  (or that was a duplicate) goes to the Mac Trash and is marked removed; originals still processing are kept.

### ADD-7 — Duplicate warning

- **Given** a file whose content (SHA-256) was imported before, **when** it arrives in the Inbox, **then** no new video is
  created, the original is listed as "Already in library" with the existing video, and it can be removed like other
  originals.
- **Given** a link already in the library, **then** the Add result says "Already in library" with the title.

### ADD-8 — New view

- **Given** a newly added video, **then** it has no category values and appears in the **New** view.
- **When** I give it any category value, **then** it leaves the New view.
