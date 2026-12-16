# Spec — Linked videos (LNK)

### LNK-1 — Add as link only

- **When** I add URLs with "Link only", **then** no video is downloaded; each video stores the URL, title, channel or
  account, duration, upload date, description and chapters from a metadata-only yt-dlp call, plus a small local copy
  of the source thumbnail (`thumb.jpg`, long side ≤ 480 px). Status is `linked`.

### LNK-2 — Full library members

- Linked videos can have categories, tags, notes, song, markers and loops; they appear in search, filters, bulk edit and
  the practice list. Chapters become markers. Cards show a "link" badge.

### LNK-3 — Open in browser, markers with time

- "Open in browser" opens the source URL in a new tab.
- Clicking a marker on a linked YouTube video opens `https://www.youtube.com/watch?v=<id>&t=<seconds>s`.
  On other sites the marker opens the source URL (Instagram opens the post).

### LNK-4 — Downloaded videos keep their link

- A downloaded video keeps its source URL and shows "Open original".

### LNK-5 — Switch both ways

- **Download** on a linked video queues the download and shrinking; when done it is local, with the same ID, title,
  categories, tags, notes, song, markers and loops.
- **Keep as link only** on a local video that has a source URL moves its video file (and preview) to the app trash
  (a "file" trash item); the video becomes `linked` and keeps all metadata. Restoring the trash item makes it local
  again. Videos without a source URL (Inbox imports) can't be switched.

### LNK-6 — Duplicates by source ID

- The source key is `youtube:<id>`, `instagram:<shortcode>`, `tiktok:<id>`, otherwise `<extractor>:<id>` from yt-dlp.
- Adding a URL whose key matches any non-purged video (linked or local, including trashed ones) reports a duplicate
  and creates nothing.
