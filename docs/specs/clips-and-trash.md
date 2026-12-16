# Spec — Clips and trash (CLP)

### CLP-1 — Clip editor

- In the clip editor I add one or more parts (start/end), set each end from the current time or by typing, nudge
  each by one frame, and preview a part (plays from its start and stops at its end).
- Parts must have end > start, lie within the video and be at least 0.5 s long; overlapping parts are allowed.
- Cutting is frame-exact (re-encode).

### CLP-2 — Each part becomes a video

- Each part becomes a new local video titled "<original title> – part N" (editable before cutting), with the
  original's categories, tags, song, notes, source and recorded date.
- Markers (and saved loops) inside a part move to the clip with their times shifted by the part's start.

### CLP-3 — Original to trash, practice list

- After cutting, the original goes to the app trash (reason "clipped").
- If the original was in the practice list, its clips take its position, in part order.

### CLP-4 — Trash

- The trash lists each item with its title, reason and days left (30 − whole days since trashed, minimum 0).
- **Restore** brings the item back (a video returns to the library; a file returns next to its video and the video
  becomes local again).
- Items older than 30 days are deleted for good automatically (checked at start and every hour). "Empty now" deletes
  all trash items for good after confirmation.
- Deleting a video (single or bulk) moves it to the trash; it disappears from the grid, filters and practice list.
