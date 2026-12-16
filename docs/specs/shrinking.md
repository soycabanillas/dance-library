# Spec — Shrinking (SHR)

### SHR-1 — 720p H.264/AAC, short side, keep orientation

- **Given** a 1920×1080 video, **when** it is processed with quality 720, **then** the result is 1280×720 H.264 + AAC in MP4.
- **Given** a vertical phone video (rotation metadata 90°), **then** the result is vertical (720 wide, taller than wide).
- Odd dimensions are rounded down to even numbers. Bitrate is capped so a minute is about 10 MB (ADR 0002).

### SHR-2 — Frame rate up to 60

- **Given** a 50 fps or 60 fps source, **then** the frame rate is kept. **Given** 120 fps, **then** the result is 60 fps.

### SHR-3 — Never enlarge

- **Given** a 640×360 source and quality 720, **then** the result stays 640×360.

### SHR-4 — Background, one at a time, status

- **Given** several videos to process, **then** the process queue runs one ffmpeg job at a time.
- Each video's status moves `pending/processing → ready` (or `error`), shown on its card and page; a ready video plays
  even while others are still processing.

### SHR-5 — Quality setting

- **Given** Settings, **when** I change quality to 480p or 1080p, **then** videos processed afterwards use the new short
  side; videos already processed are unchanged.
