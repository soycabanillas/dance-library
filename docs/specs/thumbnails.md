# Spec — Thumbnails and previews (THM)

<!-- criteria -->

### THM-1 — Automatic thumbnail, "Use this frame", pick from 12

- `THM-1.1` **Given** a processed video, **then** it has `thumb.jpg` taken at 10% of its length (at most 30 s in).
- `THM-1.2` **When** I press "Use this frame" in the player, **then** the thumbnail is replaced by the frame at the
  current time.
- `THM-1.3` **When** I open "Choose thumbnail", **then** 12 frames spread evenly across the video are shown;
- `THM-1.4` picking one makes it the thumbnail.

### THM-2 — Hover preview

- `THM-2.1` **Given** a processed video, **then** it has a silent looping preview of 4 s starting at 25% of its
  length (shorter videos: from 0, as long as the video).
- `THM-2.2` Hovering a card plays the preview (muted, looping).
- `THM-2.3` **When** I set the start (current time) and length (2–8 s) in the player, **then** the preview is
  regenerated with those values.
- `THM-2.4` Out-of-range lengths are rejected.

### THM-3 — Small preview files

- `THM-3.1` Previews have no audio, a long side of at most 400 px, and a 4 s preview is under 250 KB.
