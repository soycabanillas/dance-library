# Spec — Thumbnails and previews (THM)

### THM-1 — Automatic thumbnail, "Use this frame", pick from 12

- **Given** a processed video, **then** it has `thumb.jpg` taken at 10% of its length (at most 30 s in).
- **When** I press "Use this frame" in the player, **then** the thumbnail is replaced by the frame at the current time.
- **When** I open "Choose thumbnail", **then** 12 frames spread evenly across the video are shown; picking one makes it
  the thumbnail.

### THM-2 — Hover preview

- **Given** a processed video, **then** it has a silent looping preview of 4 s starting at 25% of its length (shorter
  videos: from 0, as long as the video).
- Hovering a card plays the preview (muted, looping).
- **When** I set the start (current time) and length (2–8 s) in the player, **then** the preview is regenerated with
  those values. Out-of-range lengths are rejected.

### THM-3 — Small preview files

- Previews have no audio, a long side of at most 400 px, and a 4 s preview is under 250 KB.
