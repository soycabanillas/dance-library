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
   │    ├─ diagnostics    tool versions, queue errors, logs, disk
   │    ├─ signin         browser sign-in read once, kept in memory, temp cookie files per tool run (phase 2)
   │    ├─ collections    your YouTube / Instagram lists: refresh, items, status, download / add as link (phase 2)
   │    ├─ accounts       account ↔ teacher links (phase 2)
   │    ├─ instagram      pacing policy and the stop after a challenge (phase 2)
   │    ├─ phones         phone access switch, Tailscale detection (phase 3, ADR 0010)
   │    ├─ uploads        resumable phone uploads into the Inbox import (phase 3, ADR 0011)
   │    └─ offline        what phones keep offline: marks + top N of the practice list (phase 3, ADR 0012)
   ├─ domain/*            pure logic, no I/O (unit-tested)
   ├─ adapters/*          yt-dlp, gallery-dl, Chrome sign-in reader, image fetch, ffmpeg, Mac Trash,
   │                      system info, tool updater, Tailscale CLI (+ fakes)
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
| `collections`        | Phase 2: one row per list you browse (Liked videos, Watch later, Saved, a playlist, channel, account or saved collection): site, kind, URL, name, refresh status, visits, remembered pre-fill, hidden, gone from Instagram (COL-12). |
| `collection_items`   | Phase 2: what the last listing showed, keyed by source key (`youtube:<id>`, `instagram:<shortcode>`), with title, author, account, thumbnail URL, first seen and removed.                                                            |
| `account_teachers`   | Phase 2: account key (`youtube:channel:UC…`, `instagram:<user>`) → Teacher value. `videos.source_account` stores the account of each new video.                                                                                      |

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
  .cache/collection-thumbs/     thumbnails of collection items (phase 2; not backed up, refetched when missing)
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

**Collections (COL, phase 2):** opening a collection records a visit and lists it if it was never listed. A
`collection-refresh` job (network queue) asks the sign-in service for cookies (one Keychain prompt per session, then
memory), writes them to a 0600 temp file, runs yt-dlp (`--flat-playlist`) or gallery-dl (Instagram, streamed, slow),
deletes the file, and merges the listing into `collection_items` (new rows get `first_seen_at`; missing ones are
marked removed only when the listing succeeded). Item status is derived on read from `videos` and `jobs`
(Downloaded / Linked / In queue / Not in library). "Download" and "Add as link" go through the same `resolve` job as
pasted links, with the pre-fill and the item's site; an existing linked or failed video is upgraded instead.
Instagram jobs follow a queue policy: spaced out, and stopped (waiting jobs paused) at the first challenge, rate limit
or login redirect until you press Resume. See ADRs 0006–0008.

**Instagram saved-collections sync (COL-12):** the app can't read the names of your saved collections, so the
project skill `.claude/skills/dl-sync-instagram-collections/` reads them in your Chrome with Claude in Chrome
(`collect-saved.js`, read in checked slices and put back together by `scripts/instagram-sync-assemble.ts`) and posts
them to `POST /api/collections/instagram-sync`. A pure planner (`planInstagramSync`) matches them by Instagram ID: it
adds, renames, marks `gone_at` or clears it, and never deletes. New rows aren't listed until first opened, so a sync
makes no Instagram request from the app. See ADR 0009.

## Phones (phase 3)

```
Phone (Safari / Chrome, or the home-screen app)
   │  HTTPS https://<mac>.<tailnet>.ts.net   (Tailscale, your devices only)
   ▼
tailscale serve on the Mac ──► http://127.0.0.1:4747 (same server; adds Tailscale-User-Login)
```

- **Access (PHN-1, ADR 0010):** `domain/access.ts` decides every request: local hosts as before, plus the saved phone
  address while Settings › Phones is on, with Tailscale's identity header. Only local requests may change phone
  access. The Tailscale CLI is read (never changed) through the `TailscaleCli` adapter.
- **Upload (PHN-2, ADR 0011):** `POST /api/uploads` → `PATCH` chunks with `Upload-Offset` into
  `.work/uploads/<id>.part` → the last chunk hands the file to `inbox.importFile` (originals, duplicate by full hash,
  transcode, New view). A quick fingerprint (`shared/fingerprint.ts`, same code in the browser and Node) gives the
  duplicate warning before uploading.
- **Offline (OFF, ADR 0012):** the service worker (`src/client/sw/sw.ts`, own tsconfig with worker types, built to
  `/sw.js` by a plugin in `vite.config.ts` that injects the list of the app's files) keeps the app shell and answers
  stored media with Range support. The page's sync (`src/client/offline/*`) stores what `GET /api/offline` lists in
  Cache Storage. Marks live on the Mac (`videos.keep_offline`). Pure pieces (`parseRange`, `planOfflineSync`) are in
  `src/shared/offline.ts`; the server's selection (`offlineWanted`) in `src/server/domain/offline.ts`.

## Releases (from 1.1.0)

- **Version (MAC-3):** `vite.config.ts` writes `dist/client/build-info.json` (package version, 7-character commit,
  build time; `scripts/lib/build-info.ts`) and defines the same values in the client bundle. The server's
  `GET /api/version` reads `package.json` and that file; Diagnostics compares it with the bundle the device runs.
- **Deploy and rollback (ADR 0013):** `scripts/deploy.ts` and `scripts/rollback.ts` drive the main checkout and the
  login item; their rules (versions, changelog, database copies, log errors, migrations added) are pure functions in
  `scripts/lib/release.ts`. Database copies go to `<library>/.deploy-backups/`.
- **Guards (`docs/process.md` § 11):** `.githooks/` and `.claude/settings.json` call `scripts/guards/`, whose rules
  are in `scripts/lib/guards.ts`; the privacy patterns are in `scripts/lib/privacy.ts`. CI is
  `.github/workflows/ci.yml`.
- **Merge readiness (`docs/process.md` § 6 item 11):** `scripts/lib/pr-ready.ts` decides whether a PR may be merged
  (open, CI green on its head, independent review of that head); the GitHub call and the git history are passed
  in, so the Claude Code hook (`scripts/guards/gh-helpers.ts`: GitHub within 10 s, git within 12 s in all, refusing
  when either doesn't answer) and `npm run check:pr` share it. `scripts/lib/cli-args.ts` reads gh's arguments as
  gh does.
