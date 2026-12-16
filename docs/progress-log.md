# Progress log

Newest entries at the bottom. Decisions taken without the user are marked **Decision**; review them.

## 2026-12-16 — night 1

### Step 0 (setup)

- Project folder `~/Developer/DanceVideos`, `git init` (branch `main`, local commits only, no remote).
- Installed `yt-dlp` 2026.12.12 with Homebrew. Node 24.16, ffmpeg 8.1.2 (libx264, aac), Python 3.14 present.
- User answers before sleeping: local commits **yes**; npm dependencies **yes**; live yt-dlp test **metadata + 1 tiny
  download**; port **4747**.
- **Decision:** stack in ADR 0001 — Fastify 5, `node:sqlite`, React 19 + Vite 8, Vitest 5, Playwright 1.66,
  TypeScript 6.0 (7.0 is out, but typescript-eslint supports only < 6.1).
- **Decision:** E2E uses the installed Google Chrome (`channel: 'chrome'`) with a throwaway profile: the cached
  Playwright Chromium is an older build than Playwright 1.66 needs, and real Chrome plays H.264.

### Step 1 (core library: ADD, SHR, ORG, BRW, LNK)

- Wrote the whole server (all phase-1 services, adapters, routes) and the React client in one pass first, then tests
  step by step. The later steps' code is therefore already in this commit; their tests, plan boxes and commits follow
  per step.
- Tests: unit (pure rules, parsers, i18n, migrations, safety guards), integration (API + SQLite + real ffmpeg on
  generated videos, fakes for yt-dlp/Trash/drives) and Playwright E2E (add link, Inbox import + confirm, categorize +
  filter + search, bulk edit, 375 px screen).
- Fixes found by tests: pasted text now gives one result per line (words around links are ignored, so a non-link line
  is one "invalid" row, not one per word); long paths wrap on narrow screens; the traceability scanner now reads test
  titles that contain other quote characters; Fastify's deprecated `disableRequestLogging` replaced by `LogController`.
- **Decision:** search also covers the source channel/account (BRW-3 spec updated). Useful for "all videos from this
  teacher's channel".
- **Decision:** the Inbox treats files with identical content (SHA-256) as duplicates even when names differ (ADD-7),
  so test videos are generated with a distinct metadata tag.
- BRW-5: a filtered + searched + sorted page over 5,000 videos is well under the 300 ms budget on this Mac.

### Step 2 (player, practice list, thumbnails: PLY, PRC, THM)

- Integration tests for markers, loops, the practice list (order, move to top, removal on trash, neighbours) and
  thumbnails/previews with real ffmpeg (10% thumbnail, 12 frames, 4 s preview from 25%, custom window, ≤ 400 px,
  silent, < 250 KB).
- E2E in Chrome: mirror (CSS flip), speed with `preservesPitch`, frame step, A/B loop really jumping back while playing,
  markers and every keyboard shortcut (ignored while typing), "Use this frame", 12-frame picker, hover preview, and the
  practice list (add from player, move to top, down, drag, play through with Previous/Next, linked video in the list).
- Fix: editing a saved loop so that A equals B is now rejected (it was only checked on create).

### Step 3 (clips and trash: CLP)

- Integration tests: part validation and the one-cut-at-a-time rule, two parts cut frame-exact (±2 frames at 25 fps)
  with categories, tags, song, notes, date and parent link copied, markers and loops shifted into the clip; original
  to the trash as "clipped"; clips take its place in the practice list; trash days left, restore, purge after 30 days
  (fake clock) and at start, "Empty now" including kept-as-link files.
- E2E: clip editor (add parts at the current time, set end from now, type a time, nudge a frame, rename a part,
  preview stops at the part end, cut), trash with reason and days left, delete → restore, empty now.
- Fix: `queue.drain()` now fails at once when the queue is not running instead of waiting for its timeout.

### Step 4 (backup, language, start at login: BAK, LNG, MAC)

- Integration tests: drive list, choose a drive, back up now (refused without a drive or while running), automatic
  backup when the drive appears and again after 24 h (fake clock), incremental copy (a second run copies nothing; a
  rename copies only `video.json`), readable backup layout, 7-day warning, trashed items kept until purged, restore
  from the database and from `video.json` files, restore from the text-only `tests/fixtures/backup-v1/` fixture,
  newer formats refused, and the `scripts/restore.ts` CLI.
- MAC-2: real listen on 127.0.0.1, 403 for other host names (API and media) and for cross-site changes, which change
  nothing. LNG-1: Automatic follows the Mac's language, the choice persists across restarts.
- MAC-1: `scripts/launchd/` has the plist template, `render-plist.ts`, `install-login-item.sh` and
  `uninstall-login-item.sh`. A unit test lints the rendered plist with `plutil` and syntax-checks the scripts.
  **Nothing was installed or loaded.**
- Weekly yt-dlp update: `diagnostics.checkToolUpdate()` was extracted from the timer so it can be tested with the fake
  clock and fake updater.
- E2E: choose drive → back up now → warning and header pill disappear; restoring over a non-empty library is refused;
  restore into a second, empty app instance shows the video and plays it. Language: header switch, Settings select,
  kept after reload, user text not translated, Spanish pages still fit 375 px.
- Decisions:
  - The plist runs `/opt/homebrew/bin/node` (the Homebrew symlink), not the versioned Cellar path, so a
    `brew upgrade node` does not break the login item. Service logs go to `<library>/logs/service.*.log`.
  - The install script builds the client once (`npm run build`) and the service runs `src/server/main.ts` directly,
    instead of `npm start`, which rebuilds on every start.
  - The E2E server now deletes its temp library when it stops.

### Finish

- Live test, run once: `npm run test:live` passed (2 tests, 13 s). yt-dlp read the metadata of YouTube `jNQXAC9IVRw`
  ("Me at the zoo", 19 s), then downloaded, shrank and thumbnailed it in a temp library. The test checks that the
  temp library is gone afterwards.
- `npm start` checked against a temp library (`DL_LIBRARY_ROOT=<temp>`, so `~/Movies` was not touched): it serves the
  app at <http://localhost:4747> on 127.0.0.1 only, and a foreign `Host` gets 403. Then I stopped it.
- `docs/traceability.md` generated: 55/55 phase-1 IDs have tests, nothing deferred.
- Playwright now stops its web server with SIGTERM, so E2E temp libraries are deleted.

## Morning summary

**Phase 1 is done.** Every phase-1 requirement (ADD, SHR, ORG, BRW, THM, PLY, PRC, CLP, BAK, LNG, MAC, LNK; 55 IDs) is
implemented and traced to passing tests. `npm run verify` is green: types, lint, format, 168 unit and integration
tests in 25 files, 14 Playwright tests in Chrome, and traceability. There are 5 local commits on `main`, one per green
step. There is no remote and nothing was pushed.

### What works

- **Adding:** paste one or many links (YouTube, Instagram, TikTok, Facebook, anything yt-dlp reads). Each one is
  downloaded or kept as a link only. Pasting the same video again is flagged as a duplicate. Playlists are expanded.
  The queue is spaced out, can be paused per queue or per job, and survives a restart. Phone videos dropped into
  `~/Movies/Dance Library/Inbox` are imported, and originals are kept until you confirm them.
- **Shrinking:** H.264 with AAC sound, short side 720 px by default (the quality setting offers 480, 720 or 1080),
  up to 60 fps. Videos that are already small are never enlarged. Processing runs one video at a time, and failures
  show up in the queue with Retry.
- **Organizing and browsing:** category groups with nested values (seeded with Solo/Couple, Dance style, Video type
  and Teacher), free tags, bulk edit, notes, song and recorded date. The grid has filters that combine AND across
  groups and OR within a group, plus Uncategorized, search across title, notes, tags, song and channel, sorting, and a
  "New" view. It fits 375 px phones.
- **Player:** mirror, speeds from 0.25× to 1.5× that keep pitch, saved A/B loops, markers (including YouTube
  chapters), frame step, full screen and keyboard shortcuts. One practice list with Play in order.
- **Thumbnails:** automatic at 10% of the video, "Use this frame", a 12-frame picker, and small silent hover previews
  with a custom start and length.
- **Clips:** cut any number of parts with exact frames. Each clip keeps the categories, tags and notes and gets the
  markers that fall inside it. The original goes to the app trash, which keeps things 30 days and has Restore and
  "Empty now".
- **Linked videos:** stored as links, with Open in browser and timestamped marker links. They can be downloaded later,
  and a downloaded video can go back to "link only".
- **Backup:** pick a drive once. A backup starts when the drive is plugged in, then daily while it stays connected,
  and "Back up now" works any time. Backups are incremental, and the folder can be read without the app (`video.json`
  per video plus a copy of the database). After 7 days without a backup there is a warning in Settings and the
  header. Restore works from Settings or with `node scripts/restore.ts`.
- **Other:** English and Spanish (Automatic follows the Mac's language). A Diagnostics page shows tool versions, the
  library, queue errors and the log. yt-dlp is updated weekly. The server answers this Mac only.

### How to try it

```bash
cd ~/Developer/DanceVideos
npm start
```

Open <http://localhost:4747>. The first start creates `~/Movies/Dance Library`. To try it on a throwaway library
first, use `DL_LIBRARY_ROOT=/tmp/dance-try npm start`, or `npm run dev` for the `dev-library/` folder at
<http://localhost:5173>. Things to try:

1. **Add:** paste a YouTube link and choose Download, or Link only.
2. **Inbox:** drop a phone video into `~/Movies/Dance Library/Inbox`.
3. **Organize:** open a video, set categories and tags, then filter the Library.
4. **Practice:** add markers, an A/B loop, mirror and 0.5× speed; add a few videos to Practice and Play in order.
5. **Clips:** Cut clips on a longer video, then look in Trash.
6. **Backup:** in Settings, choose a drive (or a custom folder), then Back up now.

**Start at login.** This is not installed; run it yourself when you want it:

```bash
sh ~/Developer/DanceVideos/scripts/launchd/install-login-item.sh
```

Undo with `sh ~/Developer/DanceVideos/scripts/launchd/uninstall-login-item.sh`.

### Not verified for real (by design, or no way to check overnight)

- Downloads were live-tested only on YouTube. Instagram, TikTok and Facebook go through the same yt-dlp adapter,
  and their link parsing is unit-tested, but no real download from those sites was made. Posts that need you signed in
  (some Instagram links, per ADD-2) are phase 2; in phase 1 they fail in the queue with yt-dlp's message and Retry.
- The real Mac Trash adapter (used for confirmed originals and for "keep link only") and `brew upgrade yt-dlp` were
  never run; tests use fakes, as required. Backup was tested against folders, not a physical external drive.
- E2E ran in Chrome only. Safari, which you would use for Add to Dock, was not automated.
- The login item was only linted, never loaded.

### What's left

- Nothing in phase 1. Phases 2 (phone and offline) and 3 are out of scope. The API is JSON, screens are mobile-first,
  and `video.json` sidecars plus the sync-friendly IDs (12 base-36 characters) are meant to keep those phases easy to
  add.

### Decisions to review

All are listed above under each step. The ones most worth a look:

1. **Stack** (ADR 0001): Fastify, `node:sqlite`, React and Vite, with Node 24 running TypeScript directly (no build
   step for the server).
2. **Video format** (ADR 0002): H.264, 720p, up to 60 fps. **Storage** (ADR 0003): SQLite plus a `video.json` per
   video.
3. **Localhost only, no password** (ADR 0005). Data-changing requests from other sites are refused.
4. The Inbox treats files with identical content as duplicates, even when their names differ.
5. Search also matches the source channel or account.
6. The login item runs the Homebrew `node` symlink and `src/server/main.ts` directly, with the client built once at
   install time.
7. The default library is `~/Movies/Dance Library`, and the default port is 4747.

## 2026-12-16 — phase 2 (your collections)

Built on branch `claude/phase-2-collections-9aed43` (a git worktree), not on `main`. The running login item
(`main`, port 4747, `~/Movies/Dance Library`) was not touched.

### Step 5a (spec)

- User answers at the start:
  - browser **Chrome, Default profile**;
  - Keychain: **"Allow" each time, not "Always Allow"** (with Always Allow, any program could use `security` to read
    Chrome's key without asking);
  - `brew install gallery-dl` **yes** (1.32.22 installed);
  - live checks with their accounts **now and once at the end**.
- Live check with the user's accounts (minimal; redacted output only; temp files deleted). Three Keychain prompts,
  because the first two runs of my probe script failed after reading the key (a 64-bit cookie timestamp, then the
  Instagram endpoint below). Findings are in ADRs 0006–0008:
  - YouTube: your playlists, Liked and Watch later list with yt-dlp, and public videos download without cookies.
  - Instagram: Saved lists with gallery-dl; one video of a two-video post downloaded with yt-dlp
    (`--playlist-items`); no challenge.
  - Instagram's collection-names endpoint (`/api/v1/collections/list/`) answers 404.
- **Decision (requirement change):** COL-3 amended. Saved collections are added once by pasting their link, because
  their names can't be listed (404 above). After that they're listed by name.
- **Decision (requirement change, asked for):** COL-11 added. COL-4 and COL-6 now use the statuses Downloaded /
  Linked / In queue / Not in library and the filter "Not in library".
- **Decision:** ADR 0006. The app reads Chrome's sign-in itself, once per session, and keeps it in memory. That's one
  Keychain prompt per session instead of one per tool run, which "Allow each time" would otherwise mean. Tools get
  cookies through a 0600 temp file deleted after each run.
- **Decision:** ADR 0008. gallery-dl lists Instagram and yt-dlp downloads, so there's one download path. Accounts
  list `/posts/` (12 per request) rather than `/reels/` (one extra request per reel), capped at the newest 300
  posts.
- **Decision:** YouTube downloads stay without cookies. The sign-in is used for one retry only when a video is
  private, age-restricted or members-only. That's less account exposure (ADR 0007).
- Traceability now covers phases 1 and 2 (`PHASES` in `scripts/check-traceability.ts`). Phase-2 IDs are deferred in
  `docs/plan.md` while their step is being built.

### Step 5b (sign-in, YouTube collections, UI)

- Server: sign-in service (memory with a 60-minute idle limit, one shared read, temp cookie files), yt-dlp listings,
  migration 0003 (collections, items, account ↔ teacher, `videos.source_account`), refresh and "Find my playlists"
  jobs, item status, visits, download / add as link with pre-fill, teacher links.
- Client: Collections page, collection page, Settings › Collections, Instagram stop banner (Collections, a
  collection, Queue). en/es strings.
- Tests: synthetic fixtures (`tests/fixtures/listings/`), unit tests for the cookie decryption, parsers, URLs and
  rules, integration tests for every COL ID, six Playwright flows including phone width. One phase-1 unit test gained
  `channelId: null` in its expected object (a new field of the parse result; nothing was loosened).
- **Decision:** temp cookie files live in `<system temp>/dance-library-signin/<hash of the library path>/`, never
  inside the library, so a backup can't pick one up. Leftovers are deleted when the app starts.
- **Decision:** Liked videos, Watch later and Saved are stored with English names and shown in your language unless
  you rename them. The "Add the tag" pre-fill uses the stored name, so it's "Liked videos" in both languages.
- **Decision:** Instagram titles. yt-dlp calls Instagram videos "Video by …". When the listing has a caption, its
  first line (up to 100 characters) becomes the title instead. The full caption stays in the description.
- **Decision:** linking an account to a teacher also matches older videos without a stored account by site and
  channel name. Those videos then learn their account key, so a later channel rename doesn't matter.
- **Decision:** thumbnails of collection items are fetched once, at most 3 at a time, and cached in
  `<library>/.cache/collection-thumbs/`. The backup doesn't copy them (it copies `videos/` and the database).
- **Decision:** "Add as link" on an item whose download failed turns that video into a link (no second video).

### Step 6 (Instagram)

- gallery-dl listing for Saved, pasted saved collections and accounts. Each video of a multi-video post is its own
  item (`instagram:<slide shortcode>`, link with `?img_index=n`). Downloading one slide passes `--playlist-items n`
  to yt-dlp.
- Pacing and the stop work through a policy on the network queue: Instagram jobs start ≥ 45 s × 1–1.5 apart,
  gallery-dl waits 8–15 s between requests with retries off, and yt-dlp waits 3 s. A challenge, a 429 / "please
  wait", or a login redirect stops all Instagram work. Waiting jobs are paused (`jobs.error = 'stopped:instagram'`),
  refreshes are refused (409), and "Resume Instagram" puts the paused jobs back.
- **Decision:** after Resume, a collection that was refused while stopped and never listed goes back to "Not listed
  yet", so the next visit lists it.
- **Decision:** the weekly tool update runs `brew upgrade` for `yt-dlp` and `gallery-dl` one at a time, so a
  gallery-dl problem never blocks yt-dlp updates. Diagnostics show the gallery-dl version.
- **Left as is:** the account key (`source_account`) is in the database and its backup copy, but not in the
  `video.json` sidecars, which would need a new sidecar format version. A restore from sidecars alone loses it.
  Teacher matching then falls back to the channel name.
