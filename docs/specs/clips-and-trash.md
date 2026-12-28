# Spec — Clips and trash (CLP)

<!-- criteria -->

### CLP-1 — Clip editor

- `CLP-1.1` In the clip editor I add one or more parts (start/end), set each end from the current time or by typing,
  nudge each by one frame, and preview a part (plays from its start and stops at its end).
- `CLP-1.2` Parts must have end > start, lie within the video and be at least 0.5 s long;
- `CLP-1.3` overlapping parts are allowed.
- `CLP-1.4` Cutting is frame-exact (re-encode).

### CLP-2 — Each part becomes a video

- `CLP-2.1` Each part becomes a new local video titled "<original title> – part N" (editable before cutting), with
  the original's categories, tags, song, notes, source and recorded date.
- `CLP-2.2` Markers (and saved loops) inside a part move to the clip with their times shifted by the part's start.

### CLP-3 — Original to trash, practice list

- `CLP-3.1` After cutting, the original goes to the app trash (reason "clipped").
- `CLP-3.2` If the original was in the practice list, its clips take its position, in part order.

### CLP-4 — Trash

- `CLP-4.1` The trash lists each item with its title, reason and days left (30 − whole days since trashed, minimum
  0).
- `CLP-4.2` **Restore** brings the item back (a video returns to the library; a file returns next to its video and
  the video becomes local again). When the video has a file already: CLP-4.9.
- `CLP-4.3` Items older than 30 days are deleted for good automatically (checked at start and every hour).
- `CLP-4.4` "Empty now" deletes all trash items for good after confirmation.
- `CLP-4.5` Deleting a video (single or bulk) moves it to the trash; it disappears from the grid, filters and practice
  list.
- `CLP-4.9` A file in the trash whose video has another file, or is getting one (it waits, downloads or is being
  processed), can't be restored: its item has no Restore button and says why, and that "Keep as link only" on the
  video comes first. A phone that still shows the button changes nothing with it: the item, its file and the video's
  file stay as they are. The item's days left count as usual. Once the video is a link only again, it has the button.
