# Spec — Linked videos (LNK)

<!-- criteria -->

### LNK-1 — Add as link only

- `LNK-1.1` **When** I add URLs with "Link only", **then** no video is downloaded;
- `LNK-1.2` each video stores the URL, title, channel or account, duration, upload date, description and chapters from a
  metadata-only yt-dlp call, plus a small local copy of the source thumbnail (`thumb.jpg`, long side ≤ 480 px).
- `LNK-1.3` Status is `linked`.

### LNK-2 — Full library members

- `LNK-2.1` Linked videos can have categories, tags, notes, song, markers and loops;
- `LNK-2.2` they appear in search, filters, bulk edit and the practice list.
- `LNK-2.3` Chapters become markers.
- `LNK-2.4` Cards show a "link" badge.

### LNK-3 — Open in browser, markers with time

- `LNK-3.1` "Open in browser" opens the source URL in a new tab.
- `LNK-3.2` Clicking a marker on a linked YouTube video opens `https://www.youtube.com/watch?v=<id>&t=<seconds>s`.
- `LNK-3.3` On other sites the marker opens the source URL (Instagram opens the post).

### LNK-4 — Downloaded videos keep their link

- `LNK-4.1` A downloaded video keeps its source URL and shows "Open original".

### LNK-5 — Switch both ways

- `LNK-5.1` **Download** on a linked video queues the download and shrinking;
- `LNK-5.2` when done it is local, with the same ID, title, categories, tags, notes, song, markers and loops.
- `LNK-5.3` **Keep as link only** on a local video that has a source URL moves its video file (and preview) to the app
  trash (a "file" trash item);
- `LNK-5.4` the video becomes `linked` and keeps all metadata.
- `LNK-5.5` Restoring the trash item makes it local again.
- `LNK-5.6` Videos without a source URL (Inbox imports) can't be switched.
- `LNK-5.7` When a download or its shrinking failed, a new **Download** takes its place: the failed one leaves the Queue.
  A failed download that is still there once its video has a file, or a failed shrink whose input is gone, does nothing
  when it is tried again: the file stays as it is, the video plays, and the failed one leaves the Queue. What it had left
  in the work folder is deleted if it can be.
- `LNK-5.8` **Keep as link only** can't be chosen while the app works with the video's file: it's shrinking it, making its
  thumbnail or preview, or cutting it into clips, or that work waits in the Queue. The button is off while the video's
  status is "Shrinking" and that work is still running or waiting. While the button is on and the app works with the file,
  the server refuses it, the page says why, and the file and the work go on as they were. A video left on "Shrinking" with
  no work left can be kept as a link only.

### LNK-6 — Duplicates by source ID

- `LNK-6.1` The source key is `youtube:<id>`, `instagram:<shortcode>`, `tiktok:<id>`, otherwise `<extractor>:<id>` from
  yt-dlp.
- `LNK-6.2` Adding a URL whose key matches any non-purged video (linked or local, including trashed ones) reports a
  duplicate and creates nothing.
