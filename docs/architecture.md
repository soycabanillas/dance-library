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

## Layer rules

Every file in `src/` belongs to one layer, and a layer imports only the layers its row lists (and itself).
`npm run lint` checks every import, so the commit hook, `check:fast`, `verify` and CI refuse a wrong one and name the
rule it breaks: `import`, `import type`, re-exports, `import('…')` and types written `import('…').T`. An `import()`
whose path is computed is refused, since it can't be checked. A relative import names its file with its extension
(`.ts` or `.json` on the server; also `.tsx` and `.css` in the client); a folder or `.js` is refused. The table lives
in `scripts/lib/boundaries.ts`, the ESLint rule (`dl/layers`) in `scripts/eslint/boundaries.ts`, their tests in
`tests/unit/boundaries.test.ts`.

| Layer              | Files                                                                    | May import                                                          | Node modules | Packages |
| ------------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------- | ------------ | -------- |
| shared             | `src/shared/`                                                            | —                                                                   | none         | none     |
| client             | `src/client/` (pages, service worker, …)                                 | shared                                                              | none ¹       | yes      |
| domain             | `src/server/domain/`                                                     | shared                                                              | `node:path`  | none     |
| adapter interfaces | `src/server/adapters/types.ts`                                           | domain, shared                                                      | none         | none     |
| adapters           | `src/server/adapters/`                                                   | adapter interfaces, domain, shared                                  | all          | yes      |
| fakes              | `src/server/adapters/fakes/`                                             | adapters, adapter interfaces, domain, shared                        | all          | yes      |
| db                 | `src/server/db/`                                                         | shared                                                              | all but ²    | yes      |
| services           | `src/server/services/`                                                   | server root, domain, db, adapter interfaces, shared, `package.json` | all but ²    | yes      |
| routes             | `src/server/routes/`                                                     | server root, services, domain, shared                               | `node:path`  | yes      |
| server root        | the other files in `src/server` (context, config, errors, logger, paths) | services, domain, db, adapter interfaces, shared                    | all but ²    | yes      |
| app                | `src/server/app.ts`                                                      | server root, routes, services, domain, adapter interfaces, shared   | all but ²    | yes      |
| main               | `src/server/main.ts`                                                     | app, server root, services, domain, adapters (both), db, shared     | all but ²    | yes      |

¹ In the client, only `node:…` counts as Node: a bare `events` or `buffer` is the npm package Vite bundles.
² All but `node:child_process`, `node:module` and `node:worker_threads`, which start processes or load modules by
name; lint also refuses `process.getBuiltinModule` outside the adapters.

In words:

1. **Domain logic is pure.** No I/O, no clock, no chance: the time, random values and ids come in as arguments. Lint
   refuses `new Date()` without arguments, any `Date(…)` call, `Date.now` and `Math.random` (called or not),
   `crypto`, `performance`, `globalThis`, timers, and browser or Node globals there.
2. **`src/shared` runs on both sides** (the Mac and the browser): no Node module, no package, no browser or Node
   global, `globalThis` included. Web Crypto (`crypto`) exists in both, so it's allowed.
3. **Routes are thin:** check the input with zod, call a service, answer. They use the context only as
   `ctx.services`: lint follows every function parameter called `ctx` in a route (every route file names it so) and
   refuses any other part of it (`ctx.db`, `ctx['db']`, `const { db } = ctx`) and passing it on whole (an alias, an
   argument, a spread, a computed key). A context reached under another name is left to the review.
4. **External tools only through adapters.** Only adapters start processes (`run` and `findTool` in
   `adapters/process.ts`). Services use them as `ctx.adapters.…`, typed by `adapters/types.ts`, so the tests can put
   the fakes in their place. Only `main.ts` imports the real adapters, nothing in `src/` imports `main.ts`, and only
   `main.ts` imports `app.ts`. Nothing in `src/` imports the fakes; the tests and the E2E server do.
5. **The client and the server meet only in `src/shared`:** the API's shapes in `src/shared/types.ts`. The pages
   call the server through `src/client/api.ts`; only the offline sync (`src/client/offline/`) and the service worker
   fetch on their own, because they store or answer the responses themselves.

**Exceptions** are listed one by one, with their reason, in `EXCEPTIONS` (`scripts/lib/boundaries.ts`). Today:

- `routes/collections.ts` streams a stored thumbnail (`node:fs`);
- `routes/system.ts` checks that the Inbox folder typed in Settings exists (`node:fs`), asks the system adapter for
  the Mac's languages (`ctx.adapters`) and puts the library and Inbox folders in the settings answer (`ctx.paths`);
- `services/signin.ts` uses the pure cookie helpers kept in `adapters/signin.ts`.

Lint reports an exception its file no longer needs, a file in `src/` that belongs to no layer (a new folder: add it
here and to `LAYERS`), and a file it can't place in the repository (run through a linked folder). A new exception,
or a change to a rule, changes this section first; the review checks they agree, and what lint can't see (a route
doing a service's work by other means, a context under another name).

## Data model (SQLite)

| Table                | Purpose                                                                                                                                                                                                                                                                                                                                                           |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `videos`             | One row per library video. `kind` = `local` (has a file) or `linked` (LNK). Status, metadata, source, song, notes, media facts, preview settings, `file_missing` (a restore couldn't read its file, BAK-4.16), `practice_position`, `deleted_at` (app trash), `parent_id` (clips), `search_text`.                                                                 |
| `category_groups`    | Groups (Solo or Couple, Dance style, Video type, Teacher / artist). `key` marks built-in roles (e.g. `teacher` for search).                                                                                                                                                                                                                                       |
| `category_values`    | Values with optional `parent_id` for nesting (Swing › Lindy Hop).                                                                                                                                                                                                                                                                                                 |
| `video_categories`   | Video ↔ value.                                                                                                                                                                                                                                                                                                                                                    |
| `tags`, `video_tags` | Free-form tags (case-insensitive unique).                                                                                                                                                                                                                                                                                                                         |
| `markers`            | Time markers (`kind` = `user` or `chapter`).                                                                                                                                                                                                                                                                                                                      |
| `loops`              | Saved A/B loops with a name.                                                                                                                                                                                                                                                                                                                                      |
| `jobs`               | Background work: queue (`network`/`process`), type, payload, status, progress, attempts, error.                                                                                                                                                                                                                                                                   |
| `originals`          | Inbox files moved to `Originals/` (hash, size, video, duplicate-of, removed-at). Permanent record of imported hashes (ADD-7).                                                                                                                                                                                                                                     |
| `trash_items`        | App trash entries: a whole video, or just a file (LNK-5 "keep as link only"). A file that isn't on this Mac is found by looking in its folder, not by a column (CLP-4.6).                                                                                                                                                                                         |
| `settings`           | Key → JSON value (quality, language, inbox folder, backup drive, download spacing, the library's ID, …).                                                                                                                                                                                                                                                          |
| `backup_runs`        | History of backups (BAK-5, diagnostics).                                                                                                                                                                                                                                                                                                                          |
| `purged_videos`      | IDs of the videos deleted for good, filled by a trigger; a backup removes only their folders (BAK-6.4, ADR 0016). A rebuild from the `video.json` files takes the videos it leaves out off that list (BAK-4.12).                                                                                                                                                  |
| `purged_files`       | IDs of the videos kept as a link only whose last file has left the trash; a backup removes only their `video.mp4` and `preview.mp4` (BAK-6.14, ADR 0016). A trigger takes a video off once it has a file again. A video that is only missing its file (`videos.file_missing`, also `fileMissing` in its `video.json`: a restore couldn't read it) is never on it. |
| `schema_migrations`  | Applied migrations with checksums.                                                                                                                                                                                                                                                                                                                                |
| `collections`        | Phase 2: one row per list you browse (Liked videos, Watch later, Saved, a playlist, channel, account or saved collection): site, kind, URL, name, refresh status, visits, remembered pre-fill, hidden, gone from Instagram (COL-12).                                                                                                                              |
| `collection_items`   | Phase 2: what the last listing showed, keyed by source key (`youtube:<id>`, `instagram:<shortcode>`), with title, author, account, thumbnail URL, first seen and removed.                                                                                                                                                                                         |
| `account_teachers`   | Phase 2: account key (`youtube:channel:UC…`, `instagram:<user>`) → Teacher value. `videos.source_account` stores the account of each new video.                                                                                                                                                                                                                   |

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
  .trash/<trash item id>/       files moved out by "keep as link only" (LNK-5). After a restore, a folder that isn't its
                                item's may stay here: it can be the only copy of a file. The Trash page lists it from
                                the disk, and only "Empty now" deletes it (CLP-4.12 to CLP-4.15, ADR 0017)
  .work/<id>/                   downloads and temp files while processing
  .work/before-restore-<uuid>/  the files a restore is replacing, until it ends (BAK-4.11). One left here is from a restore
                                that was cut short: it can have the only copy of a file, so nothing deletes it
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
move the file to `Originals/` → by its hash, `domain/originals.ts` says where it goes: a new video; back into its
own video, when that one has no file and no job; a new video again, for a clip without its file whose longer video was
deleted for good; or a duplicate original → enqueue `transcode`, except for a duplicate. "Use this file" and the check
before a phone upload ask the same function. "Confirm & remove originals" sends the originals to the Mac Trash whose video
has its file or was deleted for good.

**Practice tools (PLY):** all in the browser (`<video>`, CSS mirror, `playbackRate` with pitch preserved,
A/B loop by time checks). Markers and loops are saved through the API.

**Clips (CLP):** clip editor sends parts → `clip` job cuts each part (frame-exact re-encode) → new videos
copy metadata and shifted markers → original goes to app trash; practice list position replaced by clips. The job's
payload remembers the video of each part it has begun and whether it's finished, so a cut that runs again goes on from
there (CLP-2.3). When the app starts, when a restore ends, when a cut stops early, after the trash deletes something for
good and after a deleted video is restored from it, `processing.finishStopped` settles the videos that nothing works on any more: with a whole file they become ready (SHR-4.4), without one they're an error.

**Backup (BAK):** drive watcher notices the chosen drive → backup copies new/changed video folders, rewrites
sidecars, snapshots the DB with `VACUUM INTO`, removes folders only for videos purged from the app trash (their IDs are
in `purged_videos`). Before anything is written, `backupRefusal` (`domain/backup.ts`) compares the library's ID with
the one in the backup's manifest and refuses another library's backup, or one newer than the backup this library was
restored from. Every file is replaced in one step (`replaceFile`). A file the library is only missing stays in the backup
(`filesToKeep`). Restore copies back and swaps the database (or rebuilds it from the sidecars it can read), gives the
library a new ID that may go on with that backup, and undoes all of it when it fails. A file that the drive can't read is
skipped while the drive still answers (`copyFromDrive` in `services/drive-copy.ts`), and `settleFiles` makes the rows
match what was copied. See ADR 0016.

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
  `src/shared/offline.ts`; the server's selection (`offlineWanted`; `offlineWaiting` for the videos
  whose copies a phone keeps although the Mac has no file to give right now, OFF-4.11; `offlineUnwanted` for the only
  copies a phone's sync removes, OFF-4.6) in
  `src/server/domain/offline.ts`.

## Releases (from 1.1.0)

- **Version (MAC-3):** `vite.config.ts` writes `dist/client/build-info.json` (package version, 7-character commit,
  build time; `scripts/lib/build-info.ts`) and defines the version and commit in the client bundle. The server's
  `GET /api/version` reads `package.json` and that file; Diagnostics compares it with the bundle the device runs.
- **Deploy and rollback (ADR 0013):** `scripts/deploy.ts` and `scripts/rollback.ts` drive the main checkout and the
  login item; their rules (versions, changelog, database copies, log errors, migrations added) are pure functions in
  `scripts/lib/release.ts`. Database copies go to `<library>/.deploy-backups/`.
- **Guards (`docs/process.md` § 11):** `.githooks/` and `.claude/settings.json` call `scripts/guards/`, whose rules
  are in `scripts/lib/guards.ts`; the privacy patterns are in `scripts/lib/privacy.ts`. CI is
  `.github/workflows/ci.yml`.
- **Merge readiness (`docs/process.md` § 6 item 11):** `scripts/lib/pr-ready.ts` decides whether a PR may be merged
  (open, CI green on its head, independent review of that head, a "Left for later" that says "Nothing" or lists an
  issue in each entry, and no issue that the merge would close; § 11, note 5 has the details); the GitHub call and
  the git history are passed in, so the Claude Code hook (`scripts/guards/gh-helpers.ts`: GitHub within 10 s, git
  within 12 s in all, refusing when either doesn't answer) and `npm run check:pr` share it. `scripts/lib/cli-args.ts`
  reads gh's arguments as gh does.

## Recipes

The usual changes, step by step, in the order that keeps the layer rules. Each follows the protocol
(`docs/process.md`): requirement and criteria first, a failing test before the code, a version when the app changes.
The names below are the code's own; search for them rather than for line numbers.

The tests build the app the same way production does, with fakes: `createHarness()` in `tests/helpers/harness.ts`
(integration: `h.api(method, url, body)`, `h.drain()`), and `tests/e2e/server.ts` for Playwright.

### Add an API endpoint

1. Put the request and response shapes in `src/shared/types.ts` (plain JSON). The phones may run the previous
   release for a while, so a new request field is optional and a response only gains fields (`docs/process.md` § 9).
2. Add the route in `src/server/routes/<area>.ts`, inside `register<Area>Routes(app, ctx)`: parse the body or the
   parameters with zod (`z.object({…}).parse(req.body)`), call a service through `ctx.services`, return a plain
   object. For errors, throw `notFound`, `badRequest`, `conflict` or `AppError` from `src/server/errors.ts`; `app.ts`
   turns them, and zod's errors, into JSON with the right status. A new route file is registered in `buildApp`
   (`src/server/app.ts`).
3. The work itself goes in a service (next recipe), and the decisions in pure functions in `src/server/domain`.
4. Add a method to `api` in `src/client/api.ts` with its `get`, `post`, `put`, `patch` or `del` helper.
5. Test it with an integration test in `tests/integration/` (`h.api(…)`), and the domain functions with unit tests.

### Add a service

1. Create `src/server/services/<name>.ts` exporting `create<Name>Service(ctx: AppContext)`, which returns an object of
   functions. It gets the whole context: `ctx.db` (the SQL lives in services: `ctx.db.all`, `get`, `run`, `tx`),
   `ctx.adapters` (tools, and the clock as `ctx.adapters.clock`), `ctx.paths`, `ctx.config` and `ctx.log`. It reaches
   other services lazily: `const settings = () => ctx.services.settings`.
2. Register it in `src/server/context.ts`: the import, a field in `interface Services`, and
   `name: create<Name>Service(ctx)` in the block that ends `satisfies Services`. Timers start and stop in
   `startBackground` and `stopBackground`; jobs are registered in a `registerJobs()` called at the end of
   `createContext`.
3. Add it to the list under "Components" above.
4. Test it through the harness; test its pure parts in `src/server/domain` with unit tests.

### Add an adapter and its fake

1. Declare the interface in `src/server/adapters/types.ts`, and add a field for it to `interface Adapters`.
2. Write the real adapter in `src/server/adapters/<name>.ts` as `class … implements <Interface>`. It runs its tool
   with `run(…)` and `findTool(…)` from `adapters/process.ts`. An adapter that changes something on the Mac (the
   Trash, Homebrew) refuses to run when `DL_TEST=1`.
3. Write the fake in `src/server/adapters/fakes/index.ts` as `class Fake… implements <Interface>`, with public fields
   the tests set and counters they read (see `FakeTailscale`).
4. Put it in the three places that build `Adapters`: `src/server/main.ts` (the real one), `tests/helpers/harness.ts`
   (the fake, also exposed on the harness; `live` uses the real one) and `tests/e2e/server.ts` (the fake).
5. Services use it as `ctx.adapters.<name>` and never import the adapter itself; lint refuses that.
6. Test the real adapter against a small fake program in `tests/unit` (as `TailscaleCommand` in
   `phone-access.test.ts`), and the services against the fake. Background: ADR 0004.

### Add a database migration

1. Add `src/server/db/migrations/NNNN_name.sql`, with the next number and a lowercase name. Only add things: new
   tables, new columns with a default. Dropping or renaming a column takes two releases (`docs/process.md` § 9),
   because a rollback runs the previous release on the new database.
2. Run `npm run migrations:lock` to record its checksum in `migrations.lock.json`. The commit hook refuses changes to
   a migration that's already on `main`.
3. It runs when the app opens the database (`openDatabase` → `migrate`), one transaction per file. The deploy copies
   the database first, and the rollback asks what to do with it.
4. `tests/unit/migrations.test.ts` already checks the lock, an empty database, an upgrade that keeps the data and a
   rollback. Test the new columns through the services that use them.

### Add a page

1. Create `src/client/pages/<Name>Page.tsx` exporting `<Name>Page()`: `const t = useT()`, data through
   `useLoad(() => api.…(), [])` from `hooks.ts`, a root element with `data-testid="<name>-page"`, and
   `t('common.loading')` while it loads.
2. Show it: add a `case` to the `switch (first)` in `Page()` (`src/client/App.tsx`); the hash router
   (`src/client/router.ts`) gives `useRoute`, `navigate` and `href`. For a menu entry, add `{ path, key: 'nav.…' }`
   to `NAV`.
3. Every string through `t('key')` (see "Add a translation key"). Styles go in `src/client/styles.css`, in a section
   of their own, phone first, with the colours, spacing and sizes of `docs/design.md` (`npm run check:design`).
4. Test it with an E2E spec in `tests/e2e/` (`page.goto('/#/<path>')`, `getByTestId`). A page the phones use is also
   added to `PHONE_SPECS` in `playwright.config.ts`, and checked with `expectNoHorizontalScroll`.
5. Give it a picture: an entry in `SCREENS` (`tests/visual/screens.spec.ts`). CI's job "Screenshots (Linux)" then
   fails for its two missing pictures, which come from that job's `screenshots` artifact with the user's OK
   (`docs/testing.md` › Screenshots). A page that can't have one gets its reason in `NO_PICTURE`
   (`scripts/lib/drift.ts`) and in that section; the monthly `npm run audit:drift` reports any other.

### Add a background job

1. Choose the queue: `network` (downloads and listings, spaced out) or `process` (ffmpeg, one job at a time).
2. Declare its payload next to the handler (like `ClipPayload` in `services/processing.ts`). The handler is
   `(job, ctl) => Promise<string | void>`: it reads `ctl.payload<…>()`, reports `ctl.progress(fraction)` and stops on
   `ctl.signal`. Payloads are stored in the database: a job queued before a deploy or a rollback may run on the other
   release, so new payload fields are optional, and payloads never hold cookies or other secrets (COL-1).
3. Register it in its service's `registerJobs()`: `q.register(type, queue, handler, onError)`. A job that talks to
   Instagram also goes in `siteOf` (`services/instagram.ts`), which spaces Instagram work out and stops it after a
   challenge.
4. Queue it with `ctx.services.queue.enqueue(type, videoId or null, payload)`. A failed job isn't retried by itself:
   it shows its error and the user presses Retry. A job that was running when the app stopped runs again at the next
   start, so a handler must cope with running twice.
5. Test it with `createHarness({ startQueue: true })` and `await h.drain()`; E2E tests wait with `waitForQueue`.

### Add a setting

1. Add the stored key and its default to `StoredSettings` and `SETTING_DEFAULTS` (`src/server/services/settings.ts`).
   Settings are JSON values in the `settings` table, so no migration is needed.
2. Add the field to `interface Settings` (`src/shared/types.ts`).
3. In `src/server/routes/system.ts`: add it to the `settings()` answer of `GET /api/settings`, add an optional zod
   field with its limits to the `PATCH /api/settings` schema, and save it.
4. In the client, add it to the `Pick<Settings, …>` of `api.updateSettings`; the control in `SettingsPage.tsx` saves
   through `save(…)` and keeps the same limits.
5. Add its `settings.…` strings. Test the PATCH and the GET with an integration test, including the 400 for a value
   out of range; an E2E test can set it with `request.patch('/api/settings', …)`.

### Add a translation key

1. Add the key to `src/shared/i18n/en.ts`, with placeholders written `{name}`. `MessageKey` is made from this file.
2. Add the same key to `src/shared/i18n/es.ts`, which is a `Record<MessageKey, string>`, so a missing key fails the
   typecheck.
3. Use it in the client with `const t = useT()` (`src/client/i18n.tsx`) and `t('key', { name })`. Only the client
   translates; the server uses `src/shared/i18n` only to choose the language (`resolveLocale`).
4. `tests/unit/i18n.test.ts` checks that both languages have the same keys and placeholders and no empty text.

### Make an API work offline on the phones

1. Add the path's pattern to `QUICK_READS` in `src/client/sw/sw.ts`. The service worker then gives the Mac 6 s to
   answer. When it doesn't, the page gets a 503 with `OFFLINE_HEADER`, which switches it to offline mode
   (`src/client/offline/connection.ts`).
2. To answer from storage instead, the sync must store the response (`OfflineSync` in `src/client/offline/sync.ts`,
   with every stored URL listed in `copyUrls` in `store.ts`, so removing a copy removes it all), and `quickRead`
   must answer it from `OFFLINE_CACHE`. Today only `/api/videos/<id>` works this way.
3. Otherwise, give the page an offline view built from the stored copies (`useOffline().offline`, `listCopies`; see
   `PracticePage` with `OfflineLibrary`).
4. Requests that change data are never answered from storage. Cache names and media URLs stay readable by the
   previous release (`docs/process.md` § 9). What the phones keep is decided on the Mac (`offlineWanted`,
   `offlineWaiting` and `offlineUnwanted` in `domain/offline.ts`, behind `GET /api/offline`); the pure parts shared by both sides are in `src/shared/offline.ts`
   (`planOfflineSync`, `keptReason`, `parseRange`). The worker's list of app files is made at build time by the `serviceWorker()`
   plugin in `vite.config.ts`.
5. Test the pure parts in `tests/unit/offline.test.ts`, the sync, the connection check and the worker's events in
   `tests/unit/phone` (with an in-memory Cache Storage), and what the pages show in `tests/e2e/offline.spec.ts`, the
   only spec that allows the service worker (`context.setOffline(true)`). Background: ADR 0012.
