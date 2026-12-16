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

### Finish

- `tests/live/collections.test.ts`: your Chrome sign-in, Liked videos, the first page (≤ 12 posts) of Instagram
  Saved with the real pacing, and one Instagram download into a temp library. It runs only with
  `DL_LIVE_ACCOUNTS=1 npm run test:live` and never in verify. To allow it, the real sign-in reader also runs under
  `DL_TEST=1` when `DL_LIVE_ACCOUNTS=1` is set.
- **Live run at the end:** `DL_LIVE_ACCOUNTS=1 npm run test:live` passed all 4 tests in 94 s: the phase-1 YouTube
  probe and download; Liked videos listed with the Chrome sign-in; the first page of Instagram Saved listed with the
  real pacing; one Instagram video downloaded and shrunk. No challenge, and no cookie file left behind.
- Fixed after that run: each test library left an empty 0700 folder in the system temp dir (its cookie run folders
  were deleted, but not the folder itself). The app now removes its temp cookie folder on close as well as at start.
  A test covers it, and the 142 empty folders from earlier test runs were deleted.
- `docs/traceability.md` regenerated (66 IDs). README, architecture, testing and CHANGELOG updated.

## Phase-2 summary

**Phase 2 (Collections) is done on branch `claude/phase-2-collections-9aed43`.** It is not merged and nothing was
pushed. All 11 COL IDs are implemented and traced to passing tests. `npm run verify` is green: types, lint, format,
228 unit and integration tests in 30 files, 20 Playwright tests in Chrome, and traceability for 66/66 IDs of phases
1 and 2. The running login item, `~/Movies/Dance Library` and the `main` checkout were not touched.

### What works

- **Collections page:** Liked videos, Watch later and Instagram Saved are there from the start. "Find my playlists"
  adds your YouTube playlists. Paste a link to add a playlist, a channel, an Instagram account (newest 300 posts) or
  an Instagram saved collection (named from its link; rename it). Lists are stored and refreshed in the background,
  on first open and with Refresh.
- **A collection:** thumbnails, title, author and length; status per item (Downloaded / Linked / In queue / Not in
  library); a "Not in library" filter; "New since your last visit"; Download or Add as link for one item, a
  selection, or all. Linked or failed videos are upgraded rather than duplicated, and trashed ones are restored.
  Pre-fill (the collection name as a tag, plus categories) can be remembered per collection. YouTube previews play
  inside the app; Instagram items open the post.
- **Teachers:** link an account or channel to a Teacher value once; every new video from it gets that value, and
  "Also add to N videos" applies it to older ones.
- **Sign-in:** read from Chrome (Default profile; Settings › Collections) once per session, kept in memory only,
  forgotten after 60 minutes unused or with "Forget now". No password is ever asked for or stored. Tools get cookies
  through a 0600 temp file deleted after each run.
- **Instagram, carefully:** jobs ≥ 45 s apart, 8–15 s between listing requests, 3 s between yt-dlp requests, no
  retries. At the first challenge, rate limit or login page, all Instagram work stops: waiting jobs are paused,
  refreshes are refused, and a banner on Collections, the collection and the Queue explains what to do, with
  **Resume Instagram**. YouTube keeps going.
- **Tools:** gallery-dl shows in Diagnostics and gets the weekly `brew upgrade` with yt-dlp.

### Tested live vs with fakes

- **Live, at the start (a probe script, your accounts, redacted output):** YouTube playlists, Liked and Watch later
  list with yt-dlp. Instagram Saved lists with gallery-dl. One video of a multi-video post downloaded with yt-dlp.
  Instagram's collection-names endpoint answered 404, which led to the paste-a-link change in COL-3.
- **Live, at the end (`DL_LIVE_ACCOUNTS=1 npm run test:live`, 4/4 passed):** your Chrome sign-in read by the app,
  Liked videos listed, the first page of Instagram Saved listed with the real pacing, and one Instagram video
  downloaded and shrunk. No challenge.
- **With fakes only:** the stop and Resume after a real challenge, rate limit or login redirect (no challenge happened
  live, and none should be provoked); signed-out and "not allowed" handling; private, age-restricted and members-only
  YouTube retries with the sign-in; channels with Shorts; Instagram accounts and pasted collections; thumbnail fetching
  for collection items; the 60-minute memory limit. Listing parsers are tested on synthetic tool output that follows
  the shapes seen live.
- **Never run:** the weekly `brew upgrade` (disabled in tests). Browsers other than Chrome: Brave, Edge, Vivaldi and
  Chromium use the same decryption, and Firefox and Safari are read by the tools; none were tried.

### What's left

- **After merging, update the running app** (see the report for the commands). The new migration (0003) is applied
  on start.
- The account key is not written to `video.json` sidecars (it would need a new sidecar format version). A restore
  from sidecars alone loses it; teacher matching then falls back to the channel name.
- Instagram saved-collection names can't be listed (the endpoint answers 404), so each collection is added once by
  pasting its link.
- Firefox and Safari are handed to the tools to read themselves (`--cookies-from-browser`), without the app's
  in-memory sign-in, and were never tried. Safari would also need Full Disk Access for the service. Chrome is the
  tested path.

### Decisions to review

1. **COL-3 amended:** Instagram saved collections are added by pasting their link, since their names can't be listed.
2. **COL-11 added**, and COL-4/COL-6 changed to the four statuses and the "Not in library" filter (asked for).
3. **The app reads Chrome's sign-in itself** (ADR 0006): one Keychain prompt per session (you chose Allow each time),
   kept in memory, 60-minute idle limit. Cookies reach tools only through 0600 temp files outside the library.
4. **YouTube downloads stay without cookies**; the sign-in is used for one retry only for private, age-restricted or
   members-only videos, never for "confirm you're not a bot" (ADR 0007).
5. **Instagram links always use the sign-in** when the setting is on (the default), including links pasted on the
   Add page, with 3 s between requests. Turn it off in Settings › Collections.
6. **gallery-dl lists, yt-dlp downloads** (ADR 0008). Accounts list `/posts/`, capped at the newest 300.
7. **Instagram titles** come from the caption's first line when yt-dlp only says "Video by …".
8. The Chrome profile setting accepts folder names like `Default` or `Profile 2` (letters, digits, spaces, `.`, `-`,
   `_`; no `..`).
9. Liked videos, Watch later and Saved keep English names in the database and are shown translated; the "Add the tag"
   pre-fill uses the English name.

## 2026-12-16 — Instagram collections sync (COL-12) and login item restart (MAC-1)

Built on branch `claude/ig-collections-sync-b3a25f` (a git worktree cut from `main` at `f985ad7`), not on `main`.
Nothing was pushed. The running login item, `~/Movies/Dance Library` and the `main` checkout were not touched.

### Reading your collections (Part A)

- You confirmed that Claude in Chrome was connected to your signed-in Chrome profile. I read your Saved page in a new
  tab: two loads of the page, slow scrolling, no clicks, and no challenge. It has 36 saved collections plus "All
  posts". Their names and IDs are not in the repository.
- **Not added yet, by your choice.** In the running app (`main`), adding a collection lists it from Instagram right
  away. 36 of them would have meant about 30 to 45 minutes of paced Instagram requests and a Keychain prompt. You
  chose to wait for the sync instead: it adds collections without listing them. After you merge and update, run
  `/sync-instagram-collections` once.
- **What the Saved page uses** (for ADR 0009): Instagram's web app renders the first collections into the page, and
  persisted GraphQL queries (`/api/graphql`, `/graphql/query`, by `doc_id`) load more on scroll. There is no REST
  endpoint. The grid is virtualised: only the tiles on screen are in the page.

### Decisions

- **Requirement change:** COL-12 added. COL-3 now mentions the sync. COL-9: collections added by the sync are listed
  only when first opened.
- **No in-app "Sync my collections" button** (ADR 0009). A button would need the server to call Instagram's web
  internals: a `doc_id` that changes with each web release, tokens taken from the page, and a private format. That's
  fragile, more likely to be flagged than your own browser, and nobody upstream maintains it for us. The skill reads
  the rendered page in your own Chrome. The endpoint is the stable part, so a button can feed it later if gallery-dl
  or yt-dlp learns to list collection names.
- **Sync matches by Instagram collection ID**, and covers pasted collections too.
  - Renames follow Instagram. A name you gave a collection in the app wins, unless it equals the new Instagram name.
  - Only a complete list marks collections gone. A complete list with no collections is refused.
  - "Gone from Instagram" is a mark (`collections.gone_at`, migration 0004). Nothing is deleted.
- **Removing an Instagram saved collection now hides it,** even a pasted one (it used to delete pasted ones), so the
  next sync doesn't bring it back. Pasting its link shows it again, with its items.
- **The skill sends `complete: false`** when the collector stops before the end of the page. It asks you before
  sending a list that would mark more than half of your collections gone.
- **The collector returns one JSON string.** Claude in Chrome's output filter hid some link values (those made only
  of letters, digits and `/`) as "Base64 encoded data". A JSON string is never caught by it.
- **Login item restart (MAC-1 amended).** `install-login-item.sh` now calls `reload-service.sh`, which:
  - polls `launchctl print` until the old service is gone (30 s at most);
  - retries `bootstrap` up to 5 times;
  - waits for `/api/health` (60 s at most);
  - fails with a clear message if any of these runs out.

  The old static check that the install script itself contains `launchctl bootstrap` now applies to
  `reload-service.sh`. The install script is checked to call it. The new behaviour tests run the script against a
  fake `launchctl` that reproduces the error 5 race.

- **Fixed a race the sync would have exposed:** a finished refresh wrote back the name it had read when it started,
  which could undo a rename made by a sync during the listing. Now only playlists take their name from a listing.
  The new test fails without the fix.
- **Lint:** `.claude/skills/**/*.js` is linted as a plain browser script, without type information. ESLint's type
  service can't load it.

### Tests

- Unit: the sync planner (7), the skill's example payload against the endpoint schema (1), and `reload-service.sh`
  with a fake `launchctl` and `curl` (6, all MAC-1).
- Integration (`tests/integration/collections-sync.test.ts`, 6):
  - add without listing, then list on first open;
  - rename and gone while keeping items, choices, visits and videos;
  - a pasted collection adopted, a removed one kept hidden;
  - a rename that arrives while the collection is being listed is kept;
  - refused inputs change nothing;
  - works while Instagram is stopped, with no sign-in read.
- E2E (`tests/e2e/instagram-sync.spec.ts`, 3):
  - the real collector on a synthetic, lazily loading, virtualised Saved page;
  - it stops on a challenge, a rate-limit message and a login form;
  - "Gone from Instagram" on the Collections page and the collection's page.
- Not run live: the skill end to end against your real account (that's the next sync you run) and the install script
  on your Mac (it would restart the service, which is off limits here).

## 2026-12-16 — Sync skill: read the result in checked slices (COL-12)

The first real `/sync-instagram-collections` run (36 collections added) hit two problems in the skill, both worked
around by hand during the run:

1. **`{}` instead of a result.** The collector was an async function. Claude in Chrome's `javascript_tool` doesn't
   wait for a returned Promise, so it printed `{}`. The E2E tests passed because Playwright's `page.evaluate()` does
   wait.
2. **Cut-off result.** `javascript_tool` cuts its output at about 1,000 characters. The finished result for 36
   collections was about 3.9 KB, and the collector had already cleared its state, so reading it again meant
   collecting again.

No server code changed. Updating needs only a merge: the skill and the scripts are read from the repository.

### Decisions

- **Spec first:** COL-12's "What the skill does" now describes one background pass, a status returned at once, and
  the result read in checked slices.
- **The collector never relies on `await`.** Every run returns a short JSON status synchronously. The first run on a
  page starts one pass in the background. Later runs, and the one-line status snippet the skill polls every 5 s, only
  report it. A pass that is running or done is never repeated on the same page. After "blocked", "wrong-page" or
  "error", a run checks the page again before anything scrolls.
- **The result stays on the page** (`window.__danceLibrarySync`) until the skill has checked it and calls
  `forget()`, so a retry reads it again instead of scrolling again. `forget()` refuses while a pass is running.
- **Slices of at most 800 bytes of UTF-8**, so at most 800 characters whatever the tool counts, which leaves room
  under the 1,000 limit. `reslice(500)` cuts the same list smaller if the limit turns out lower.
- **Two levels of checks:** an FNV-1a check value per slice names the slice to read again; the SHA-256 of the whole
  payload (shown in groups of 8 hex digits, which the tool's output filter doesn't hide) proves the reassembled list
  is the page's. A second mismatch stops the sync. FNV-1a is enough per slice: it catches copying errors, not
  tampering, and the SHA-256 covers the whole.
- **`scripts/instagram-sync-assemble.ts`** puts the slices back together. It prints counts only, never names, and
  writes the exact JSON whose SHA-256 matched; that file is what gets posted.
- **The collector also checks for a block during the final sweep**, not only while loading.
- **Test harness:** `tests/e2e/javascript-tool.ts` runs code through CDP `Runtime.evaluate` in REPL mode without
  waiting for Promises, and cuts output at 1,000 characters. All the skill's E2E tests go through it.

### Tests

- Unit (4, in `tests/unit/instagram-sync.test.ts`): FNV-1a and SHA-256 reference values; reassembly in any order;
  a changed, cut or missing slice named for re-reading, and a whole-list mismatch; the assemble CLI's exit codes and
  output.
- E2E (`tests/e2e/instagram-sync.spec.ts`, now 6):
  - the harness prints `{}` for a Promise and cuts long output;
  - the collector answers at once, makes one pass however often it is run (same number of scrolls as a single
    run), and hands out 30 collections in 5 checked slices; the whole list in one output would be cut;
  - 45 collections with long names, quotes, emoji, a backslash and an untitled tile: a changed slice and a cut slice
    are caught by the CLI, read again from the page and fixed, without scrolling; `reslice(500)` gives the same
    SHA-256;
  - blocked and wrong-page cases, including a rate-limit message that appears mid-pass;
  - the whole skill path posts the checked JSON, and "Gone from Instagram" shows;
  - `SKILL.md` quotes the tested snippets exactly.
- With the old collector, the four collector tests fail; without the one-pass guard, the one-pass and no-scroll
  tests fail.
- Not run live: the updated skill against your real account. That's the next sync you run.

## 2026-12-16 — Phase 3 started: spec (PHN, OFF)

Built on branch `claude/phase-3-phones-d33d56` (a git worktree cut from `main` at `c061cd1`). Nothing is pushed. The
running login item, `~/Movies/Dance Library` and the `main` checkout are not touched; every test and check uses temp
libraries and other ports.

### Your answers at the start

- Tailscale isn't installed on the Mac yet. You'll set it up **after the merge**; I build and test without it.
- `tailscale serve` runs **after the merge, pointing at 4747**, and you run it. No persistent setting changes during
  the build.
- Test phones: an iPhone on **iOS 26** (Safari) and an Android phone on **Android 16** (Chrome).
- Safari testing: Playwright's WebKit was downloaded (`npx playwright install webkit`, 84.7 MiB, into
  `~/Library/Caches/ms-playwright/webkit-2405`), and the iOS Simulator (Xcode, iOS 26.5) may be used against a temp
  instance on localhost.

### A quick check before the spec

A throwaway page (in the session's scratch folder, not in the repository) stored a small H.264 video in Cache Storage
and served it from a service worker with `206` Range responses. In Playwright WebKit with iPhone emulation and in
Chrome, after `context.setOffline(true)`, the page reloaded from the worker and the video played and seeked. Storing a
`Response` built from a counting stream also worked in both, which is how the sync shows progress.

### Decisions

- **Requirements detailed** (spec first): PHN-1 adds the phone access switch in Settings › Phones; PHN-2 says the
  duplicate warning comes before uploading and uploads are imported like Inbox files; PHN-3 adds "every practice tool
  by touch, including full screen on iPhone"; OFF-2 says the marks are saved on the Mac and the Mac's own browser
  keeps no copies. Section 8 lists MagicDNS, HTTPS certificates, `tailscale serve` and the switch.
- **ADR 0010:** the server stays on `127.0.0.1`. Phone access is a switch on the Mac with one exact `ts.net` address
  (not `*.ts.net`). Requests for that address need Tailscale's `Tailscale-User-Login` header, matching your account
  when it's known. That refuses Funnel traffic, tagged devices and devices shared with other people.
- **ADR 0011:** our own small chunk protocol (no tus dependency): 8 MiB chunks stored whole or not at all, strict
  offsets, a quick fingerprint (size + first and last MiB) for the duplicate warning before uploading, and the full
  SHA-256 on the Mac afterwards.
- **ADR 0012:** offline copies in Cache Storage, synced by the page, served by a service worker with Range support.
  Marks on the Mac; whether a device keeps copies is a per-device switch (on for the phone address, off on
  `localhost`).
- **Traceability** now covers phase 3. The eight phase-3 IDs are deferred in `docs/plan.md` while their steps are
  built, as was done for phase 2.

## 2026-12-16 — Phase 3 (phones and offline): summary

Built on branch `claude/phase-3-phones-d33d56` (a git worktree cut from `main` at `c061cd1`), one commit per green
step (7a–8, then this summary). Nothing is merged or pushed. The running login item, `~/Movies/Dance Library` and the
`main` checkout were not touched: every test and check used temp libraries on other ports (4791, 4795–4799).

### What works

- **PHN-1, phone access** (step 7c): Settings › Phones finds the Mac's Tailscale address and turns phone access on.
  Requests for that address need Tailscale's identity header (your account, if known); everything else is refused
  as before. Phone settings can only be changed from the Mac.
- **PHN-2, upload** (step 7d): menu › Upload, one or many files, progress per file and overall, chunks of the size
  the Mac asks for (8 MiB), resume after a dropped connection or a reload, the duplicate warning before uploading,
  then the same shrinking and **New** view as the Inbox.
- **PHN-3, touch** (step 7e): 44-pixel controls on touch screens, press and hold on a card for its preview, Slower
  and Faster buttons, a full-screen button that fills the window where the browser has no element full screen
  (iPhone), timeline dragging without scrolling the page.
- **OFF-1 … OFF-5, offline** (step 8): manifest, icons and a service worker, so the app installs on the home screen
  and opens without a connection; Keep offline per video and in bulk (marks on the Mac), plus the first N of the
  practice list (default 10); offline Library, New and Practice lists with search; offline playback with every
  practice tool, through Range responses from the worker; editing disabled offline; copies updated when the app
  opens or reconnects; menu › Offline with the device switch, sizes, storage estimate, persistent storage, remove one
  or all.

### Tested where

| What                                                        | Chrome | WebKit | iPhone emul. | Pixel emul. | iOS Simulator | Real phones |
| ----------------------------------------------------------- | ------ | ------ | ------------ | ----------- | ------------- | ----------- |
| Every phase-1 and phase-2 E2E suite                         | yes    | yes    | –            | –           | –             | –           |
| Phone access rules (PHN-1)                                  | yes    | yes    | yes          | yes         | –             | no          |
| Upload, dropped connection, resume, duplicate (PHN-2)       | yes    | yes    | yes          | yes         | –             | no          |
| Touch: hold preview, 44 px, every tool by tap, drag (PHN-3) | –      | –      | yes          | yes         | yes (by hand) | no          |
| Install, offline browsing, playback, Range, sync, removal   | yes    | yes    | yes          | yes         | yes (by hand) | no          |
| Upload from the phone's picker                              | –      | –      | –            | –           | no            | no          |

**iOS Simulator** (iPhone 16e, iOS 26.5, Safari against a temp instance on `localhost:4791`; "offline" = that server
stopped): Add to Home Screen shows the Dance icon and name and opens standalone with the dark status bar; the web app
gets persistent storage ("Protected from automatic cleanup"; plain Safari doesn't); copies sync on opening; offline,
the lists show the stored copies with thumbnails, and a stored video plays, seeks to a marker (Range from the
worker), mirrors, slows down, loops a saved A–B and fills the screen with Full screen; a press and hold on a card
neither opens it nor shows iOS's callout; reconnecting brings back the full library. Not tried there: uploading from
the Photos picker (it would need test videos in the shared simulator's Photos library).

It found six problems, all fixed in step 8b with tests where a browser test can catch them:

1. **Stored media didn't play offline** after the worker updated mid-session: the worker answered only URLs on an
   in-memory list the page updated by message, and the list went stale. Now every media request is looked up in
   storage (ADR 0012); the offline E2E also checks thumbnails.
2. **A missing app file got the app's page** (200, HTML), so a phone updating while the Mac rebuilds could store the
   page as the app's code and open blank. Now 404 (OFF-1 spec, integration test).
3. **After reconnecting, pages kept their offline error** ("Needs a connection to the Mac") until reloaded. Now pages
   load again when the Mac answers (OFF-3 spec, E2E).
4. **The menu was squeezed to ~60 px** on a phone when the backup notice showed: the header now has two rows on
   narrow screens.
5. **Holding a player button selected its text** (Copy / Look Up): buttons aren't selectable on touch screens.
6. **The date field was wider than its panel** on iPhone. Also: the iPhone install text now says where Share is on
   iOS 26 (⋯ menu, then View More), the install panel is hidden when opened from the home screen, and the page is
   dark from the first paint.

Unit and integration tests cover the upload protocol (server and client queue), the press-and-hold state machine,
`parseRange`, `planOfflineSync` and the server's offline selection. Tailscale itself isn't installed, so
`tailscale serve` and real `ts.net` certificates were not tried: a fake Tailscale adapter and the headers it would add
stand in for it. The manual checklist in README › Phones covers what only real phones can show.

### Decisions to review

1. **Tailscale identity required** for the phone address, matched against your login when it's known (ADR 0010).
2. **The Mac sets the upload chunk size** (8 MiB, smaller in E2E); uploads keep their originals in Originals until you
   confirm, like Inbox imports (ADR 0011).
3. **Duplicate warning before upload uses a quick fingerprint** (size plus first and last MiB), then the full hash on
   the Mac. The iPhone picker may hand over a converted copy, whose bytes differ from the same video sent by AirDrop:
   neither check finds that pair. The same phone video uploaded twice is found.
4. **Upload list stays while you move around the app**, and is cleared by a reload; the page asks to stay awake.
5. **Keep offline marks are global** (on the Mac) and **the device switch is per device** (off on the Mac's own
   browser). `keep_offline` isn't in the per-video sidecar file, so a restore from sidecars alone loses the marks
   (a backup restore keeps them).
6. **The practice top N counts linked videos** for the position, but only downloaded videos are copied: with N = 10
   and two linked videos near the top, a phone keeps 8.
7. **The service worker answers only quick API reads** with a 6-second timeout, then stored details or a 503 marked
   offline. Slow pages (Diagnostics) go to the network untouched. A malformed Range header gets the whole file
   instead of 416 (ADR 0012).
8. **E2E blocks the service worker** except in `offline.spec.ts`, because Playwright can't intercept requests a
   worker handles.
9. **Status bar `black-translucent`** on iPhone, with safe-area padding, so the dark header runs under the clock.
10. **Icons are generated** from `icon.svg` by `scripts/make-icons.ts` and committed as PNGs.
