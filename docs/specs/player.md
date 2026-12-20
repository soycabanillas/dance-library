# Spec — Player and practice tools (PLY)

<!-- criteria -->

### PLY-1 — Mirror

- `PLY-1.1` **When** I toggle Mirror (button or `M`), **then** the video is flipped horizontally; toggling again
  restores it.

### PLY-2 — Speed

- `PLY-2.1` Speed goes from 0.25× to 1.5× in steps (0.25, 0.5, 0.6, 0.7, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5).
- `PLY-2.2` The pitch of the music is preserved (`preservesPitch`).
- `PLY-2.3` Values outside the range are clamped.

### PLY-3 — A/B loop

- `PLY-3.1` **When** I set A and B (B after A) and enable Loop, **then** reaching B jumps back to A.
- `PLY-3.2` Setting B before A swaps them.
- `PLY-3.3` I can save the loop with a name, see saved loops, apply one, rename or delete it.

### PLY-4 — Markers

- `PLY-4.1` **When** I add a marker, **then** it is created at the current time with my label, appears on the
  timeline and in the list sorted by time.
- `PLY-4.2` Clicking jumps there.
- `PLY-4.3` I can edit the label and time, or delete it.

### PLY-5 — Frame step and full screen

- `PLY-5.1` Frame step moves one frame (1 / fps) back or forward and pauses.
- `PLY-5.2` Full screen shows the player (with mirror) full screen.

### PLY-6 — Keyboard shortcuts

- `PLY-6.1` Space or K: play/pause · ← / →: −5 s / +5 s · , / .: frame back / forward · M: mirror · [ / ]: slower /
  faster · A / B: set A / B · L: loop on/off · F: full screen.
- `PLY-6.2` Shortcuts are ignored while typing in a text field.
