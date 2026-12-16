# 0003 — SQLite as the source of truth, plus a JSON sidecar next to every video

- **Status:** accepted · 2026-12-16 (BAK-3, BAK-4)

## Decision

- `<library>/library.sqlite` holds everything: videos, categories, tags, markers, loops, practice order, jobs,
  trash, settings, backup runs. WAL mode, foreign keys on.
- After every change to a video, the app rewrites `<library>/videos/<id>/video.json`: a readable, self-contained
  description (title, categories as readable paths, tags, notes, song, markers, loops, practice position, source).
  The format has `format: "dance-library/video"` and `formatVersion: 1`.
- Backups copy the video folders (with their sidecars) and a consistent snapshot of the database
  (`VACUUM INTO`).
- Restore uses the database copy when it is present and readable; otherwise it rebuilds the database from the
  sidecars. Both paths are tested, the sidecar path against a committed text fixture.

## Why

The database gives fast queries for 5,000+ videos (BRW-5). The sidecars make the library and its backups readable
without the app and give a second, independent way to recover if the database is lost.

## Consequences

- Every write path must call `sidecars.write(videoId)` (services do this; integration tests check it).
- Schema changes need a migration (append-only, checksummed) and, if the sidecar changes shape, a new
  `formatVersion` with a reader for the old one.
