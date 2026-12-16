# Architecture

## Components

```
Browser (Safari/Chrome on this Mac; phones in phase 3)
   │  HTTP on 127.0.0.1:4747  (JSON API under /api, files under /media)
   ▼
Fastify server  ── src/server/app.ts (security hooks, routes, static client)
   ├─ routes/*            thin HTTP layer: validate (zod) → call a service → JSON
   ├─ services/*          use cases; own the SQL; write sidecars; enqueue jobs
   │    ├─ videos         list/filter/search/detail/edit/bulk/trash
   │    ├─ categories     groups, values, tags (rename, merge, reorder)
   │    ├─ adding         paste links (download or link-only), duplicates
   │    ├─ inbox          scan Inbox folder, import files, originals
   │    ├─ processing     transcode, thumbnails, previews, frames, clips
   │    ├─ queue          two job queues: network (spaced) and process (one at a time)
   │    ├─ practice       ordered practice list
   │    ├─ trash          app trash, 30-day purge
   │    ├─ backup         backup, drive watcher, restore
   │    ├─ sidecars       video.json writer/reader
   │    └─ diagnostics    tool versions, queue errors, logs, disk
   ├─ domain/*            pure logic, no I/O (unit-tested)
   ├─ adapters/*          yt-dlp, ffmpeg, Mac Trash, system info, tool updater (+ fakes)
   └─ db/*                node:sqlite wrapper, append-only checksummed migrations
React client ── src/client (pages, components, hash router, i18n)
Shared ── src/shared (API types, source URL parsing, i18n dictionaries, player logic)
```

The server builds everything from one `AppContext` (`src/server/context.ts`): config, paths, db, adapters, clock,
logger and services. Tests and the E2E server build the same context with fakes and temp folders.

## Data model (SQLite)

| Table                | Purpose                                                                                                                                                                                                                              |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `videos`             | One row per library video. `kind` = `local` (has a file) or `linked` (LNK). Status, metadata, source, song, notes, media facts, preview settings, `practice_position`, `deleted_at` (app trash), `parent_id` (clips), `search_text`. |
| `category_groups`    | Groups (Solo or Couple, Dance style, Video type, Teacher / artist). `key` marks built-in roles (e.g. `teacher` for search).                                                                                                          |
| `category_values`    | Values with optional `parent_id` for nesting (Swing › Lindy Hop).                                                                                                                                                                    |
| `video_categories`   | Video ↔ value.                                                                                                                                                                                                                       |
| `tags`, `video_tags` | Free-form tags (case-insensitive unique).                                                                                                                                                                                            |
| `markers`            | Time markers (`kind` = `user` or `chapter`).                                                                                                                                                                                         |
| `loops`              | Saved A/B loops with a name.                                                                                                                                                                                                         |
| `jobs`               | Background work: queue (`network`/`process`), type, payload, status, progress, attempts, error.                                                                                                                                      |
| `originals`          | Inbox files moved to `Originals/` (hash, size, video, duplicate-of, removed-at). Permanent record of imported hashes (ADD-7).                                                                                                        |
| `trash_items`        | App trash entries: a whole video, or just a file (LNK-5 "keep as link only").                                                                                                                                                        |
| `settings`           | Key → JSON value (quality, language, inbox folder, backup drive, download spacing, …).                                                                                                                                               |
| `backup_runs`        | History of backups (BAK-5, diagnostics).                                                                                                                                                                                             |
| `schema_migrations`  | Applied migrations with checksums.                                                                                                                                                                                                   |

## Library folder layout

```
<library root>/                 default ~/Movies/Dance Library (prod), ./dev-library (dev), a temp dir (tests)
  library.sqlite                the database (+ -wal/-shm)
  Inbox/                        drop phone videos here (ADD-5); the folder is configurable
  Originals/                    Inbox originals waiting for "Confirm & remove originals" (ADD-6)
  videos/<id>/
    video.mp4                   shrunk video (absent for linked videos)
    video.json                  sidecar (readable metadata)
    thumb.jpg                   thumbnail (source thumbnail for linked videos)
    preview.mp4                 silent hover preview (local videos)
    frames/frame-01..12.jpg     thumbnail candidates (created on demand)
  .trash/<trash item id>/       files moved out by "keep as link only" (LNK-5)
  .work/<id>/                   downloads and temp files while processing
  logs/app.log                  structured JSON log (pino); app.1.log is the previous one
```

Config that must live outside the library (where the library is, the port) is read from environment
variables (`DL_LIBRARY_ROOT`, `DL_PORT`) or `~/Library/Application Support/Dance Library/config.json`.

## Data flow

**Add by link (ADD-1, LNK-1):** paste → `adding.addUrls` parses each URL (`src/shared/source-url.ts`) → known
source key already in library? report duplicate : enqueue `resolve` job (network queue) → yt-dlp metadata
(playlists expand into one `resolve` per entry; duplicates skipped) → video row (`pending` or `linked`) with
chapters as markers → mode download: `download` job → `.work/<id>/source.*` → `transcode` job (process queue) →
`videos/<id>/video.mp4`, thumbnail, preview → status `ready`, sidecar written. Mode link: `link-thumb` job saves a
small `thumb.jpg`.

**Inbox (ADD-5…7):** scanner polls the Inbox folder; a file whose size is stable across two scans is hashed →
duplicate? record as duplicate original : create video, move the file to `Originals/`, enqueue `transcode`.
"Confirm & remove originals" sends ready originals to the Mac Trash.

**Practice tools (PLY):** all in the browser (`<video>`, CSS mirror, `playbackRate` with pitch preserved,
A/B loop by time checks). Markers and loops are saved through the API.

**Clips (CLP):** clip editor sends parts → `clip` job cuts each part (frame-exact re-encode) → new videos
copy metadata and shifted markers → original goes to app trash; practice list position replaced by clips.

**Backup (BAK):** drive watcher notices the chosen drive → backup copies new/changed video folders, rewrites
sidecars, snapshots the DB with `VACUUM INTO`, removes folders only for videos purged from the app trash.
Restore copies back and reopens the database (or rebuilds it from sidecars).

## Phase 2/3 hooks

- New download sources (gallery-dl, browser cookies) are new adapters; collection browsing is a new service and
  page that reuses `adding` and the queues.
- Phones: the API is already the only way the UI talks to the server; CSS is mobile-first; media is served with
  Range requests. Tailscale only needs an extra allowed host (ADR 0005).
