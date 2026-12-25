# Plan — phases 1, 2 and 3, then releases

Checklist mapped to requirement IDs. A step is done when its tasks are checked, `npm run verify` is green and it
is committed.

## Step 0 — Maintenance scaffolding

- [x] Requirements copied, LNK section added (`docs/requirements.md`)
- [x] CLAUDE.md, architecture, testing, ADRs 0001–0005, specs per area, plan, progress log, README, CHANGELOG
- [x] Tooling: strict TS (server + client), ESLint, Prettier, Vitest projects, Playwright config
- [x] Traceability check (`npm run trace`) with unit tests; `.only` forbidden
- [x] Safety: library-root guard in tests, real Trash adapter refuses under `DL_TEST`
- [x] DB: migration runner, checksummed lock, migration tests
- [x] i18n en/es with key-parity test

## Step 1 — Core library (ADD, SHR, ORG, BRW, LNK)

- [x] Source URL parsing and source keys (ADD-1, LNK-6)
- [x] Adapters: yt-dlp, ffmpeg/ffprobe, Mac Trash, system info + fakes (ADD-2, ADD-3)
- [x] Shrink plan (SHR-1, SHR-2, SHR-3, SHR-5) and transcode with real ffmpeg
- [x] Job queues: network (spaced) + process (one at a time), pause/resume/retry, restart recovery (ADD-4, SHR-4)
- [x] Add links: download or link-only, playlists, duplicates, chapters → markers (ADD-1, ADD-2, ADD-3, LNK-1, LNK-6)
- [x] Inbox scanner, originals, confirm & remove, duplicate warning (ADD-5, ADD-6, ADD-7)
- [x] Categories seed + management; tags (ORG-1…ORG-5)
- [x] Video details and bulk edit (ORG-6, ORG-7)
- [x] List: grid data, filters, search, sort, New view, 5,000-video performance (BRW-1…BRW-5, ADD-8)
- [x] Linked videos as full members, open in browser, link ↔ download switch (LNK-2…LNK-5)
- [x] Sidecar `video.json` written on every change
- [x] UI: library grid, filters, search, sort, bulk bar, Add page, Queue/Inbox page, video details, categories & tags pages, settings (quality, inbox)
- [x] Diagnostics page (tool versions, queue errors, last backup, log tail)
- [x] E2E: add link, import from Inbox, categorize, filter, narrow viewport

## Step 2 — Player and practice (PLY, PRC, THM)

- [x] Player logic: speed steps, keymap, A/B loop, frame step (PLY-1…PLY-6)
- [x] Markers and loops API + UI (PLY-3, PLY-4)
- [x] Thumbnails: auto, "Use this frame", 12 frames (THM-1)
- [x] Hover previews: auto + custom start/length, small files (THM-2, THM-3)
- [x] Practice list: add, bulk add, reorder, move to top, remove, play through (PRC-1, PRC-2)
- [x] E2E: play with practice tools, markers, practice list

## Step 3 — Clips and trash (CLP)

- [x] Clip parts validation, marker/loop shifting (CLP-1, CLP-2)
- [x] Clip job: cut, new videos, original to trash, practice list replacement (CLP-2, CLP-3)
- [x] Trash: list with days left, restore, purge after 30 days, empty now (CLP-4)
- [x] Clip editor UI, trash UI
- [x] E2E: cut clips, trash and restore

## Step 4 — Backup, language, start at login (BAK, LNG, MAC)

- [x] Backup: drive list, incremental copy, sidecars, DB snapshot, manifest, README (BAK-1, BAK-2, BAK-3)
- [x] Auto backup on plug-in, "Back up now", last backup + 7-day warning (BAK-1, BAK-5)
- [x] Deletions reach backup only after purge (BAK-6)
- [x] Restore from DB or sidecars, v1 fixture test, restore CLI (BAK-4)
- [x] Language setting: auto/en/es, header switch (LNG-1)
- [x] launchd plist template + install/uninstall scripts, not loaded (MAC-1)
- [x] Localhost-only binding, host and origin checks (MAC-2)
- [x] Weekly yt-dlp update (requirements default #6), production only
- [x] E2E: backup and restore, language switch

## Finish

- [x] Live test run once (`npm run test:live`)
- [x] Morning summary in `docs/history/progress-log-phases-1-3.md`; README "how to try it"
- [x] `docs/traceability.md` generated

## Phase 2 — Your collections

Spec: `docs/specs/collections.md`. Decisions: ADR 0006 (sign-in), 0007 (YouTube), 0008 (Instagram).

### Step 5a — Spec

- [x] Live check of both tools with your accounts (minimal; findings in ADRs 0007 and 0008)
- [x] COL-11 added; COL-3, COL-4, COL-6 amended (`docs/requirements.md`); acceptance criteria per COL ID
- [x] ADRs 0006–0008; traceability covers phases 1 and 2

### Step 5b — Sign-in and YouTube collections (COL-1, COL-2, COL-4, COL-6, COL-7, COL-8, COL-9, COL-11)

- [x] Sign-in reader (Chromium cookies, one Keychain prompt) + service (memory, TTL, temp cookie files) (COL-1)
- [x] Downloader: cookies, `img_index` → one entry, sign-in retry rules; listing adapter for yt-dlp + fakes (COL-1, COL-2)
- [x] Migration 0003: collections, items, account ↔ teacher, `videos.source_account`
- [x] Domain: item status, new since last visit, listing merge, collection URL parsing, account keys (COL-4, COL-9, COL-11)
- [x] Collections service + API: discover, paste, refresh job, items, visit, download / add as link, pre-fill (COL-2, COL-6, COL-7, COL-9, COL-11)
- [x] Account ↔ teacher links applied on every new video; apply to existing (COL-8)
- [x] UI: Collections page, collection page (grid, filter, badges, selection, pre-fill, teachers), Settings › Collections
- [x] E2E: open a collection, filter, download and add as link, statuses, pre-fill remembered, teacher link, phone width

### Step 6 — Instagram (COL-3, COL-5, COL-10)

- [x] gallery-dl listing adapter (print template, streaming parser, fixtures) + fake (COL-3)
- [x] Saved, pasted collections and accounts; multi-video posts split per video (COL-3)
- [x] Preview: YouTube embedded, Instagram opens the post (COL-5)
- [x] Slow pacing; stop on challenge / rate limit / login redirect; Resume (COL-10)
- [x] E2E: Instagram collection, the stop banner and resume
- [x] Weekly update and Diagnostics include gallery-dl

### Finish phase 2

- [x] `npm run test:live` with your accounts (minimal), once
- [x] Phase-2 summary in `docs/history/progress-log-phases-1-3.md`; `docs/traceability.md` regenerated; README

### After phase 2: Instagram collections sync and login item restart

- [x] COL-12 added and COL-3, COL-9 amended; MAC-1 restart criteria; ADR 0009 (no in-app button)
- [x] Migration 0004 (`collections.gone_at`); sync planner (pure) and `POST /api/collections/instagram-sync` (COL-12)
- [x] "Gone from Instagram" on the Collections page and the collection's page; removing a saved collection hides it
- [x] Project skill `sync-instagram-collections` with its collector, tested against a synthetic Saved page (COL-12)
- [x] `reload-service.sh`: wait for the old service to be gone, retry bootstrap, wait for the app; stubbed tests (MAC-1)

## Phase 3 — Phones

Specs: `docs/specs/phones.md` (PHN), `docs/specs/offline.md` (OFF). Decisions: ADR 0010 (Tailscale access), 0011
(resumable uploads), 0012 (offline copies). Built on branch `claude/phase-3-phones-d33d56`.

### Step 7a — Spec

- [x] PHN-1, PHN-2, PHN-3 and OFF-2 detailed (`docs/requirements.md`); acceptance criteria per PHN and OFF ID
- [x] ADRs 0010–0012, ADR 0005 updated; traceability covers phases 1, 2 and 3

### Step 7b — Safari and phones in the E2E suite

- [x] Playwright projects: Chrome and WebKit for the existing suites, iPhone (WebKit) and Pixel (Chrome) for phase 3
- [x] Fix whatever the existing suites find in WebKit (nothing: all 20 passed unchanged)

### Step 7c — Phone access (PHN-1)

- [x] Host, origin and Tailscale identity checks (pure, unit-tested) with the phone access settings
- [x] Tailscale CLI adapter (status, serve status) + fake; Settings › Phones (Mac only)

### Step 7d — Phone upload (PHN-2)

- [x] Migration 0005: `uploads`, `originals.quick_hash`, `videos.keep_offline`
- [x] Quick fingerprint (shared, same result in Node and the browser); backfill for originals still on disk
- [x] Upload service + API: create/resume, chunks, offsets, busy, duplicates, import, expiry, free space
- [x] Upload page: picker, progress, reconnect with backoff, resume after reload, wake lock
- [x] E2E: upload with a dropped connection, duplicate warning, New view

### Step 7e — Touch controls (PHN-3)

- [x] Press-and-hold gesture (pure state machine) on cards; large controls, timeline drag, Slower/Faster
- [x] Full screen on iPhone (player fills the window)
- [x] E2E (iPhone and Pixel emulation): hold to preview, tap to open, practice tools by touch, 360 px widths

### Step 8 — Home screen and offline (OFF-1 … OFF-5)

- [x] Manifest, PNG icons, iOS meta tags; service worker built by Vite with the shell list (OFF-1)
- [x] Keep offline marks, top N setting, `GET /api/offline`, bulk (OFF-2)
- [x] Range responses from storage (`parseRange`), offline detection, offline list and video page, editing disabled (OFF-3)
- [x] Sync planner (pure) and runner: download, update, remove, progress, quota (OFF-4)
- [x] Offline page: storage estimate, persistent storage, remove one / all, device switch (OFF-5)
- [x] E2E (WebKit and Chrome): keep offline, top N sync, offline browsing and playback with Range, storage and removal

### Finish phase 3

- [x] iOS Simulator check against a temp instance (home screen, offline playback); six fixes it found (8b)
- [x] Phase-3 summary in `docs/history/progress-log-phases-1-3.md`; README › Phones (setup, deployment, manual checklist);
      `docs/traceability.md` regenerated

## After 1.0.0

Each release after 1.0.0 is one PR, built by the protocol in `docs/process.md`.

### 1.1.0 — Maintenance protocol, runbook and version display

- [x] Spec: `docs/process.md`, runbook outline, MAC-3 with acceptance criteria (spec gate)
- [x] MAC-3: build info, `GET /api/version`, Diagnostics (Mac and this device, notice, Reload)
- [x] Traceability covers every active ID (phases and § 12); `--release` refuses "In progress" rows
- [x] Guards: git hooks (`.githooks/`), Claude Code hooks (`.claude/settings.json`), privacy check, with unit tests
- [x] Release tooling: `check:release`, `npm run deploy`, `npm run rollback`, `npm run health`, with unit tests
- [x] CI on GitHub Actions (Linux); macOS-only parts listed in `docs/testing.md`
- [x] Runbook and 13 `dl-` skills, with a test that cross-checks them; issue and PR templates
- [x] CLAUDE.md refreshed; phases' diary moved to `docs/history/`; CHANGELOG 1.0.0 and 1.1.0; ADR 0013
- [x] Private GitHub repository after a history scan; PR with CI green; merged, deployed and tagged `v1.1.0`
- [x] Monthly health check scheduled in Claude Desktop

### 1.2.0 — The app starts again after the Mac restarts

- [x] Spec: MAC-1 changed: launchd's own output goes to `~/Library/Logs/Dance Library`, not the library (spec gate)
- [x] Tests first, then `render-plist.ts`; README, runbook and `/dl-troubleshoot` name the new place

## Deferred

Criteria listed here may have no test, or a part that no test checks. Each needs a reason that starts with `By hand:`,
`Later: #<issue>` or `Bug #<issue>:`. An `In progress (<branch>)` row, for a whole requirement, is allowed only while
that branch is being built: CI refuses it (`docs/process.md` § 5).

| ID        | Reason                                                                                                                                                                                                                                                                                                                                                                                                          |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ADD-1.1   | Bug #23: a line pasted twice, or a link whose resolve is still waiting, is a duplicate with no title                                                                                                                                                                                                                                                                                                            |
| ADD-1.2   | Bug #23: the playlist's count shows on the Queue page as untranslated text                                                                                                                                                                                                                                                                                                                                      |
| ADD-4.1   | Later: #29: the Queue page showing each job's type, video, status and progress (the API is tested)                                                                                                                                                                                                                                                                                                              |
| ADD-4.5   | Bug #27: after a network job that isn't a download, the next waits at most 2 s, not the spacing; Later: #29: the random extra being at most half the spacing                                                                                                                                                                                                                                                    |
| ADD-6.1   | Later: #29: the Inbox page linking each original to its video (the API's listing is tested)                                                                                                                                                                                                                                                                                                                     |
| ADD-7.1   | Later: #29: the words "Already in library" on the Inbox page (the API's flag is tested)                                                                                                                                                                                                                                                                                                                         |
| ADD-7.2   | Later: #29: the words "Already in library" in the Add result (the API's result is tested)                                                                                                                                                                                                                                                                                                                       |
| ADD-8.1   | Bug #27: a video added with a teacher or a collection's pre-fill (COL-7, COL-8) gets category values                                                                                                                                                                                                                                                                                                            |
| BAK-4.13  | Bug #84: in a rebuild from the `video.json` files, a file that is still in the trash of this Mac isn't used                                                                                                                                                                                                                                                                                                     |
| BAK-5.1   | Bug #45: the header shows only the 7-day warning, not when the last backup ran                                                                                                                                                                                                                                                                                                                                  |
| BAK-6.3   | Bug #84: a rebuild from `video.json` files written before 1.6.3 gives such a file back to its video; a restore leaves the file in the video's own folder when the trash folder of its entry holds another video's file; a file purged while 1.4.0 runs after a rollback stays on the other drives; putting back an older, empty trash entry keeps the video's newer file in the backup after that one is purged |
| BRW-1.1   | Later: #29: what the card draws (the API's fields are tested)                                                                                                                                                                                                                                                                                                                                                   |
| BRW-1.2   | Bug #25: the grid drops back to its first page while a video is busy; Later: #29: loading the next page as you scroll                                                                                                                                                                                                                                                                                           |
| BRW-4.1   | Bug #24: titles that start with an accented letter sort after Z                                                                                                                                                                                                                                                                                                                                                 |
| CLP-1.1   | Bug #36: a frame-exact start or end is rounded to 0.1 s when its field loses focus; Later: #40: the editor's controls (cutting is tested)                                                                                                                                                                                                                                                                       |
| CLP-2.1   | Bug #35: a cut that stops part-way and runs again makes its finished parts twice                                                                                                                                                                                                                                                                                                                                |
| CLP-3.2   | Bug #35: the clips don't take a practice place set while the cut runs                                                                                                                                                                                                                                                                                                                                           |
| CLP-4.2   | Bug #39: restoring a kept-as-link file deletes it when the video has a file again                                                                                                                                                                                                                                                                                                                               |
| CLP-4.4   | Later: #40: "Empty now" asking first (emptying is tested)                                                                                                                                                                                                                                                                                                                                                       |
| COL-1.1   | Later: #53: the browser and profile fields in Settings (the setting and its default are tested)                                                                                                                                                                                                                                                                                                                 |
| COL-1.5   | By hand: `DL_LIVE_ACCOUNTS=1 npm run test:live` reads your real Chrome sign-in (other tests never read a browser)                                                                                                                                                                                                                                                                                               |
| COL-1.6   | By hand: the same live test shows the macOS prompt (tests never open the Keychain)                                                                                                                                                                                                                                                                                                                              |
| COL-1.8   | By hand: after that live test, no `dl-cookiedb-…` folder is left in `$TMPDIR`                                                                                                                                                                                                                                                                                                                                   |
| COL-1.9   | Bug #55: the cookies stay in memory after the 60 minutes, though unused; Later: #53: the "Forget sign-in now" button (forgetting is tested)                                                                                                                                                                                                                                                                     |
| COL-1.15  | Later: #53: the four statuses in words on the Collections page (the API is tested)                                                                                                                                                                                                                                                                                                                              |
| COL-1.18  | Later: #53: the message shown on the collection's page (its text is tested)                                                                                                                                                                                                                                                                                                                                     |
| COL-1.19  | Bug #52: only a refresh shows this message, not Find my playlists or a link; By hand: the 2-minute wait, in COL-1.5's live test (leave the prompt open)                                                                                                                                                                                                                                                         |
| COL-1.21  | Later: #53: the checkbox in Settings (the setting and its default are tested)                                                                                                                                                                                                                                                                                                                                   |
| COL-2.1   | Later: #53: the "Find my playlists" button (the listing is tested)                                                                                                                                                                                                                                                                                                                                              |
| COL-2.2   | Bug #52: Liked videos and Watch later can be removed, and stay away until their link is pasted                                                                                                                                                                                                                                                                                                                  |
| COL-3.1   | Bug #52: Saved can be removed, and stays away until its link is pasted                                                                                                                                                                                                                                                                                                                                          |
| COL-3.3   | Later: #53: the rename form on the collection's page (renaming is tested)                                                                                                                                                                                                                                                                                                                                       |
| COL-3.4   | Later: #53: the "Remove from the app" button (removing is tested)                                                                                                                                                                                                                                                                                                                                               |
| COL-4.1   | Later: #53: what each row shows (the API's numbers are tested)                                                                                                                                                                                                                                                                                                                                                  |
| COL-4.2   | Later: #53: the length and the author on the card (the API is tested)                                                                                                                                                                                                                                                                                                                                           |
| COL-4.3   | Bug #50: after a list is removed, a new one can show its pictures; Later: #53: the picture on the card                                                                                                                                                                                                                                                                                                          |
| COL-4.7   | Bug #52: an item found by a Refresh is new again at the next visit; Later: #53: the badge on the card                                                                                                                                                                                                                                                                                                           |
| COL-5.1   | Bug #49: the dialog has no Download or Add as link                                                                                                                                                                                                                                                                                                                                                              |
| COL-6.1   | Later: #53: the "Download selected" button (one item, all, and "Add selected as links" are tested)                                                                                                                                                                                                                                                                                                              |
| COL-6.5   | Later: #53: how many were upgraded and skipped, as shown (the answer and "Queued" are tested)                                                                                                                                                                                                                                                                                                                   |
| COL-8.10  | Later: #53: Remove in Settings (the list, and unlinking through the API, are tested)                                                                                                                                                                                                                                                                                                                            |
| COL-9.4   | Later: #53: "Refreshing…", then the new items and the time                                                                                                                                                                                                                                                                                                                                                      |
| COL-10.2  | Later: #53: the two fields in Settings (the settings and their limits are tested)                                                                                                                                                                                                                                                                                                                               |
| COL-10.3  | Bug #51: a link's thumbnail job starts without the 45 s                                                                                                                                                                                                                                                                                                                                                         |
| COL-10.9  | Bug #51: a link's thumbnail job isn't paused                                                                                                                                                                                                                                                                                                                                                                    |
| COL-10.11 | Later: #53: the banner after a rate limit or a login redirect (its texts, and the challenge's banner, are tested)                                                                                                                                                                                                                                                                                               |
| COL-11.8  | Later: #53: the error on the card (the API is tested)                                                                                                                                                                                                                                                                                                                                                           |
| COL-12.1  | By hand: run /dl-sync-instagram-collections (tests run its script and the endpoint, not Claude in your Chrome)                                                                                                                                                                                                                                                                                                  |
| COL-12.2  | By hand: when you run the skill (its SKILL.md › Steps, 1)                                                                                                                                                                                                                                                                                                                                                       |
| COL-12.3  | By hand: when you run the skill (its SKILL.md › Steps, 2)                                                                                                                                                                                                                                                                                                                                                       |
| COL-12.4  | By hand: when you run the skill (its SKILL.md › Steps, 3)                                                                                                                                                                                                                                                                                                                                                       |
| COL-12.13 | By hand: when you run the skill (its SKILL.md › Steps, 5), that it stops after a second mismatch (naming the slices is tested)                                                                                                                                                                                                                                                                                  |
| COL-12.16 | By hand: when you run the skill (its SKILL.md › Rules), that it sends nothing and tells you (the script stopping is tested)                                                                                                                                                                                                                                                                                     |
| COL-12.17 | By hand: when you run the skill (its SKILL.md › Steps, 5 to 8; clearing the result is tested)                                                                                                                                                                                                                                                                                                                   |
| LNG-1.3   | By hand: with Automatic on, change the Mac's first language and reload (tests never read the Mac's settings)                                                                                                                                                                                                                                                                                                    |
| LNG-1.4   | Bug #43: "Needs a connection to the Mac" and the Mac's error messages stay English; By hand: look at each new screen in Spanish                                                                                                                                                                                                                                                                                 |
| LNK-2.1   | Bug #27: loops can be added only on a video with a player, so not on a linked one (the API is tested)                                                                                                                                                                                                                                                                                                           |
| LNK-3.1   | Later: #29: the new tab (that the source opens is tested)                                                                                                                                                                                                                                                                                                                                                       |
| LNK-4.1   | Later: #29: "Open original" on the video's page (the kept source link is tested)                                                                                                                                                                                                                                                                                                                                |
| LNK-6.1   | Bug #27: the code also folds Facebook's extractors into `facebook:` and writes the extractor in lower case                                                                                                                                                                                                                                                                                                      |
| LNK-6.2   | Bug #23: a duplicate found only after resolving shows on the Queue page, untranslated and by ID                                                                                                                                                                                                                                                                                                                 |
| MAC-1.2   | By hand: after a real Mac restart, `npm run health` shows the login item running and the app answering                                                                                                                                                                                                                                                                                                          |
| MAC-1.3   | Bug #45: the limits are counts of checks: an app that never answers is waited for about 5 minutes, and "5 times" is 5 tries in all                                                                                                                                                                                                                                                                              |
| MAC-1.5   | By hand: Safari › File › Add to Dock opens the app as its own Dock app (the title and icon are tested)                                                                                                                                                                                                                                                                                                          |
| OFF-1.4   | Bug #119: when the phone address answers with an error page (the Mac's app stopped), that page may show instead of the stored app (not confirmed on a phone)                                                                                                                                                                                                                                                    |
| OFF-1.5   | Later: #47: `npm run dev` registers no service worker (#123 first: its page is blank; the test is ready there)                                                                                                                                                                                                                                                                                                  |
| OFF-1.9   | By hand: README › Phones › "Check on your phones" step 1 at the phone address (tests run at 127.0.0.1, already secure)                                                                                                                                                                                                                                                                                          |
| OFF-1.10  | Bug #45: when the Mac takes over 4 s to answer, the update shows one open later                                                                                                                                                                                                                                                                                                                                 |
| OFF-2.3   | Bug #44: bulk Keep offline counts the linked videos it skips in its "Updated N videos" message                                                                                                                                                                                                                                                                                                                  |
| OFF-3.1   | Bug #45: writes, other reads and pages with no service worker stay online if a slow Mac answers the check; Bug #119: an error page from the phone address may not count as offline (not confirmed on a phone)                                                                                                                                                                                                   |
| OFF-3.5   | By hand: from the home screen                                                                                                                                                                                                                                                                                                                                                                                   |
| OFF-3.7   | Bug #45: the practice place isn't shown; By hand: full screen on iPhone                                                                                                                                                                                                                                                                                                                                         |
| OFF-3.9   | Bug #45: Settings and Add aren't disabled offline                                                                                                                                                                                                                                                                                                                                                               |
| OFF-4.4   | Bug #45: a new file of the same size isn't downloaded                                                                                                                                                                                                                                                                                                                                                           |
| OFF-4.5   | Bug #119: details answered from the phone's own copy count as refreshed when the Mac stops answering during a sync                                                                                                                                                                                                                                                                                              |
| OFF-4.7   | Bug #119: after a failed refresh, or a removal during one, a copy counts with a file missing                                                                                                                                                                                                                                                                                                                    |
| OFF-4.8   | Bug #44: one failing video stops the sync for every video after it; Bug #119: a download cut off by closing the app can leave files behind                                                                                                                                                                                                                                                                      |
| OFF-5.1   | Bug #44: the space used grows each time a thumbnail or preview changes; Later: #47: the space shown                                                                                                                                                                                                                                                                                                             |
| OFF-5.2   | Bug #44: a phone that never touches the switch never asks; By hand: README › Phones › "Check on your phones" step 4                                                                                                                                                                                                                                                                                             |
| OFF-5.3   | By hand: the real browsers' answer (README › Phones › "Check on your phones" step 4)                                                                                                                                                                                                                                                                                                                            |
| OFF-5.4   | Bug #45: a copy kept only for the practice list has no Remove; Later: #47: Remove on a copy kept as both (on a marked copy it is tested)                                                                                                                                                                                                                                                                        |
| OFF-5.7   | Later: #47: a browser test of it                                                                                                                                                                                                                                                                                                                                                                                |
| OFF-5.10  | Later: #47: a browser test that the Offline page shows no reason for a copy the Mac doesn't keep (the rule is tested, not the page)                                                                                                                                                                                                                                                                             |
| PHN-1.2   | By hand: the forwarding is your own Tailscale setup, which tests never change; Settings › Phones shows whether `tailscale serve` forwards to this app (PHN-1.7)                                                                                                                                                                                                                                                 |
| PHN-1.4   | Later: #19: typing the address in Settings › Phones, and the account then left empty                                                                                                                                                                                                                                                                                                                            |
| PHN-1.7   | Later: #19: the panel's forwarding line and "Tailscale isn't installed on this Mac" (the API is tested)                                                                                                                                                                                                                                                                                                         |
| PHN-1.8   | Later: #19: the fixed places the CLI is looked for                                                                                                                                                                                                                                                                                                                                                              |
| PHN-2.1   | Later: #19: menu › Upload, and picking several videos                                                                                                                                                                                                                                                                                                                                                           |
| PHN-2.2   | Later: #19: each file's size, progress bar, percent and MB sent                                                                                                                                                                                                                                                                                                                                                 |
| PHN-2.3   | Later: #19: the status labels as shown                                                                                                                                                                                                                                                                                                                                                                          |
| PHN-2.6   | Later: #19: bytes sent of total (files done of total is tested)                                                                                                                                                                                                                                                                                                                                                 |
| PHN-2.8   | Later: #19: uploads going on while you're on another page                                                                                                                                                                                                                                                                                                                                                       |
| PHN-2.9   | Later: #19: the screen kept on (wake lock), and the message's text (that it shows is tested)                                                                                                                                                                                                                                                                                                                    |
| PHN-2.17  | Bug #18: the code keeps `.m4v`, `.3gp`, `.webm` and `.mkv` from the type, where the spec says `.mp4`                                                                                                                                                                                                                                                                                                            |
| PHN-3.1   | Bug #17: some buttons other than the player's are under 44 px tall on touch screens                                                                                                                                                                                                                                                                                                                             |
| PHN-3.3   | Later: #19: their place next to the speed menu (tapping them is tested)                                                                                                                                                                                                                                                                                                                                         |
| PHN-3.4   | Later: #19: press and hold in the New view; its 0.4 s and the lift on the offline list (that it plays there is tested)                                                                                                                                                                                                                                                                                          |
| PHN-3.7   | By hand: on an iPhone, press and hold a card: no system menu and no image drag (the WebKit tests can't show iOS's menu)                                                                                                                                                                                                                                                                                         |
| PHN-3.10  | Later: #19: the A/B loop in the window-filling full screen on iPhone                                                                                                                                                                                                                                                                                                                                            |
| PHN-3.12  | Later: #19: the Offline screen at 360 px                                                                                                                                                                                                                                                                                                                                                                        |
| PLY-3.3   | Later: #40: applying a saved loop sets A and B and turns Loop on (the rest is tested)                                                                                                                                                                                                                                                                                                                           |
| PLY-4.2   | Bug #39: clicking a marker's tick on the timeline seeks to where the click lands, not to the marker                                                                                                                                                                                                                                                                                                             |
| PLY-5.1   | Later: #40: a frame step while playing pauses (the step is tested)                                                                                                                                                                                                                                                                                                                                              |
| PLY-5.2   | Later: #40: the mirror while in real full screen (on iPhone's window-filling full screen it is tested)                                                                                                                                                                                                                                                                                                          |
| PLY-6.2   | Bug #37: shortcuts are also ignored in the speed menu and in checkboxes                                                                                                                                                                                                                                                                                                                                         |
| PRC-1.1   | Later: #40: the Library's bulk "Add to practice list" (the API is tested)                                                                                                                                                                                                                                                                                                                                       |
| PRC-1.3   | Bug #38: a row dragged down lands one place short; Later: #40: the remove controls (the API is tested)                                                                                                                                                                                                                                                                                                          |
| PRC-2.3   | Later: #40: "Open in browser" and no player in practice mode (the linked panel is tested)                                                                                                                                                                                                                                                                                                                       |
| SHR-4.2   | Bug #26: a linked video being downloaded shows no status on its page; Later: #29: the status on the card and page                                                                                                                                                                                                                                                                                               |
| SHR-5.1   | Later: #29: choosing 480p or 1080p in Settings (the setting's effect is tested)                                                                                                                                                                                                                                                                                                                                 |
| THM-1.1   | Bug #39: a video processed again keeps its earlier thumbnail time                                                                                                                                                                                                                                                                                                                                               |
| THM-1.4   | Later: #40: the card's thumbnail changing after a pick (the API is tested)                                                                                                                                                                                                                                                                                                                                      |
| THM-2.1   | Bug #39: 4–5⅓ s videos start before 25%, one under 0.5 s reports 0.5 s, a video processed again keeps its window                                                                                                                                                                                                                                                                                                |
| THM-2.2   | Later: #40: the hover preview playing (shown, muted and looping is tested)                                                                                                                                                                                                                                                                                                                                      |
| THM-2.3   | Bug #39: the chosen start and length are moved to stay inside the video; Later: #40: setting them from the player                                                                                                                                                                                                                                                                                               |
