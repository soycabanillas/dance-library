# Spec — Shrinking (SHR)

<!-- criteria -->

### SHR-1 — 720p H.264/AAC, short side, keep orientation

- `SHR-1.1` **Given** a 1920×1080 video, **when** it is processed with quality 720, **then** the result is 1280×720
  H.264 + AAC in MP4.
- `SHR-1.2` **Given** a vertical phone video (rotation metadata 90°), **then** the result is vertical (720 wide, taller
  than wide).
- `SHR-1.3` Odd dimensions are rounded down to even numbers.
- `SHR-1.4` Bitrate is capped so a minute is about 10 MB (ADR 0002).

### SHR-2 — Frame rate up to 60

- `SHR-2.1` **Given** a 50 fps or 60 fps source, **then** the frame rate is kept.
- `SHR-2.2` **Given** 120 fps, **then** the result is 60 fps.

### SHR-3 — Never enlarge

- `SHR-3.1` **Given** a 640×360 source and quality 720, **then** the result stays 640×360.

### SHR-4 — Background, one at a time, status

- `SHR-4.1` **Given** several videos to process, **then** the process queue runs one ffmpeg job at a time.
- `SHR-4.2` Each video's status moves `pending/processing → ready` (or `error`), shown on its card and page;
- `SHR-4.3` a ready video plays even while others are still processing.
- `SHR-4.4` **Given** a video that has its whole file but isn't ready, and nothing works on it any more (after a restore,
  after a cut that failed, or because the app stopped in the middle of a cut), **then** it becomes ready and plays. The app
  checks this when it starts, when a restore ends and when a cut stops before its end. The app
  also checks this after something is deleted for good from the trash, and after a deleted video is restored from it.
- `SHR-4.5` The thumbnail or preview that such a video lacks is made in the background, and the video plays meanwhile,
  also while the Queue is paused. If that fails, the video still plays, and the Queue shows the failed work with its
  Retry. A ready video that lost this work in a restore gets its pictures too. The grid and the video's page show new
  pictures by themselves, but not while that work waits in a paused Queue: then they show after a reload.
- `SHR-4.6` These stay as they are: a video without its whole file; one whose download, shrink or cut is running, waiting
  or paused; and one whose failed shrink is still in the Queue, where Retry finishes it. The check never deletes or
  changes a video file.

### SHR-5 — Quality setting

- `SHR-5.1` **Given** Settings, **when** I change quality to 480p or 1080p, **then** videos processed afterwards use the
  new short side; videos already processed are unchanged.
