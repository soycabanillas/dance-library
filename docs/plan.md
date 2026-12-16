# Plan — phase 1

Checklist mapped to requirement IDs. A step is done when its tasks are checked, `npm run verify` is green and it
is committed. Phases 2 and 3 are out of scope here.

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

- [ ] Player logic: speed steps, keymap, A/B loop, frame step (PLY-1…PLY-6)
- [ ] Markers and loops API + UI (PLY-3, PLY-4)
- [ ] Thumbnails: auto, "Use this frame", 12 frames (THM-1)
- [ ] Hover previews: auto + custom start/length, small files (THM-2, THM-3)
- [ ] Practice list: add, bulk add, reorder, move to top, remove, play through (PRC-1, PRC-2)
- [ ] E2E: play with practice tools, markers, practice list

## Step 3 — Clips and trash (CLP)

- [ ] Clip parts validation, marker/loop shifting (CLP-1, CLP-2)
- [ ] Clip job: cut, new videos, original to trash, practice list replacement (CLP-2, CLP-3)
- [ ] Trash: list with days left, restore, purge after 30 days, empty now (CLP-4)
- [ ] Clip editor UI, trash UI
- [ ] E2E: cut clips, trash and restore

## Step 4 — Backup, language, start at login (BAK, LNG, MAC)

- [ ] Backup: drive list, incremental copy, sidecars, DB snapshot, manifest, README (BAK-1, BAK-2, BAK-3)
- [ ] Auto backup on plug-in, "Back up now", last backup + 7-day warning (BAK-1, BAK-5)
- [ ] Deletions reach backup only after purge (BAK-6)
- [ ] Restore from DB or sidecars, v1 fixture test, restore CLI (BAK-4)
- [ ] Language setting: auto/en/es, header switch (LNG-1)
- [ ] launchd plist template + install/uninstall scripts, not loaded (MAC-1)
- [ ] Localhost-only binding, host and origin checks (MAC-2)
- [ ] Weekly yt-dlp update (requirements default #6), production only
- [ ] E2E: backup and restore, language switch

## Finish

- [ ] Live test run once (`npm run test:live`)
- [ ] Morning summary in `docs/progress-log.md`; README "how to try it"
- [ ] `docs/traceability.md` generated

## Deferred

Requirement IDs listed here are allowed to have no test. Each needs a reason.

| ID    | Reason                                      |
| ----- | ------------------------------------------- |
| PLY-4 | Scheduled for step 2: tests not written yet |
| BAK-3 | Scheduled for step 4: tests not written yet |
| BAK-4 | Scheduled for step 4: tests not written yet |
| BAK-6 | Scheduled for step 4: tests not written yet |
| MAC-1 | Scheduled for step 4: tests not written yet |
