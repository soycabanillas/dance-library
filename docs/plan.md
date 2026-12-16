# Plan — phases 1 and 2

Checklist mapped to requirement IDs. A step is done when its tasks are checked, `npm run verify` is green and it
is committed. Phase 3 is out of scope here.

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
- [x] Morning summary in `docs/progress-log.md`; README "how to try it"
- [x] `docs/traceability.md` generated

## Phase 2 — Your collections

Spec: `docs/specs/collections.md`. Decisions: ADR 0006 (sign-in), 0007 (YouTube), 0008 (Instagram).

### Step 5a — Spec

- [x] Live check of both tools with your accounts (minimal; findings in ADRs 0007 and 0008)
- [x] COL-11 added; COL-3, COL-4, COL-6 amended (`docs/requirements.md`); acceptance criteria per COL ID
- [x] ADRs 0006–0008; traceability covers phases 1 and 2

### Step 5b — Sign-in and YouTube collections (COL-1, COL-2, COL-4, COL-6, COL-7, COL-8, COL-9, COL-11)

- [ ] Sign-in reader (Chromium cookies, one Keychain prompt) + service (memory, TTL, temp cookie files) (COL-1)
- [ ] Downloader: cookies, `img_index` → one entry, sign-in retry rules; listing adapter for yt-dlp + fakes (COL-1, COL-2)
- [ ] Migration 0003: collections, items, account ↔ teacher, `videos.source_account`
- [ ] Domain: item status, new since last visit, listing merge, collection URL parsing, account keys (COL-4, COL-9, COL-11)
- [ ] Collections service + API: discover, paste, refresh job, items, visit, download / add as link, pre-fill (COL-2, COL-6, COL-7, COL-9, COL-11)
- [ ] Account ↔ teacher links applied on every new video; apply to existing (COL-8)
- [ ] UI: Collections page, collection page (grid, filter, badges, selection, pre-fill, teachers), Settings › Collections
- [ ] E2E: open a collection, filter, download and add as link, statuses, pre-fill remembered, teacher link, phone width

### Step 6 — Instagram (COL-3, COL-5, COL-10)

- [ ] gallery-dl listing adapter (print template, streaming parser, fixtures) + fake (COL-3)
- [ ] Saved, pasted collections and accounts; multi-video posts split per video (COL-3)
- [ ] Preview: YouTube embedded, Instagram opens the post (COL-5)
- [ ] Slow pacing; stop on challenge / rate limit / login redirect; Resume (COL-10)
- [ ] E2E: Instagram collection, the stop banner and resume
- [ ] Weekly update and Diagnostics include gallery-dl

### Finish phase 2

- [ ] `npm run test:live` with your accounts (minimal), once
- [ ] Phase-2 summary in `docs/progress-log.md`; `docs/traceability.md` regenerated; README

## Deferred

Requirement IDs listed here are allowed to have no test. Each needs a reason. Every phase-1 ID has tests. Phase-2
IDs are listed while their step is being built and removed as their tests land.

| ID     | Reason                                     |
| ------ | ------------------------------------------ |
| COL-1  | Phase 2 in progress (step 5b): no code yet |
| COL-2  | Phase 2 in progress (step 5b): no code yet |
| COL-3  | Phase 2 in progress (step 6): no code yet  |
| COL-4  | Phase 2 in progress (step 5b): no code yet |
| COL-5  | Phase 2 in progress (step 6): no code yet  |
| COL-6  | Phase 2 in progress (step 5b): no code yet |
| COL-7  | Phase 2 in progress (step 5b): no code yet |
| COL-8  | Phase 2 in progress (step 5b): no code yet |
| COL-9  | Phase 2 in progress (step 5b): no code yet |
| COL-10 | Phase 2 in progress (step 6): no code yet  |
| COL-11 | Phase 2 in progress (step 5b): no code yet |
