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
