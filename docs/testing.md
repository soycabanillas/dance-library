# Test strategy

## Layers

| Layer       | Tool       | Location            | What it covers                                                                                                                                                                                                                                                                                                                                                              | Runs in verify               |
| ----------- | ---------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| Unit        | Vitest     | `tests/unit`        | Pure logic: shrink plan, URL parsing, filters, practice order, clips, trash, backup plan, keymap, i18n parity, migrations lock, traceability parser                                                                                                                                                                                                                         | yes                          |
| Integration | Vitest     | `tests/integration` | HTTP API via `fastify.inject()` + real SQLite in a temp dir + **real ffmpeg** on tiny videos generated with `testsrc`; fake yt-dlp, fake Trash, fake drives                                                                                                                                                                                                                 | yes                          |
| E2E         | Playwright | `tests/e2e`         | Main flows in Google Chrome **and WebKit** (Safari's engine), plus phone flows with iPhone (WebKit) and Pixel (Chrome) emulation, against `tests/e2e/server.ts` (temp library, fakes): import, add link, categorize, filter, practice tools, markers, clips, trash/restore, backup/restore, language switch, narrow viewport; phase 3: phone access, upload, touch, offline | yes                          |
| Live        | Vitest     | `tests/live`        | Real yt-dlp against public YouTube (metadata, one small download); with `DL_LIVE_ACCOUNTS=1`, your Chrome sign-in, Liked videos, Instagram Saved (first page) and one Instagram download                                                                                                                                                                                    | **no** (`npm run test:live`) |

## Rules

- **Traceability:** test titles start with requirement IDs (`'BRW-2: …'`). `npm run trace` fails when an active
  ID (phases 1–3 and § 12 of the requirements) has no test or spec entry, unless `docs/plan.md` defers it with a
  reason; `npm run trace -- --release` (CI) also fails on an `In progress` row. `.only` is an error; `.skip`
  doesn't count.
- **No binary fixtures.** Videos are generated at test time (`tests/helpers/media.ts`: ffmpeg `testsrc` +
  `sine`, 1–6 s, tiny sizes). Text fixtures (sidecars, backup manifests) are fine.
- **No real user folders.** `tests/setup/safety.ts` sets `DL_TEST=1`. With it set, the config refuses a library
  root outside the OS temp dir, and the real Trash adapter refuses to run.
- **Deterministic time:** services take a `Clock`; tests use `FakeClock` for 30-day trash and 7-day backup rules.
- **Queues in tests:** download spacing is 0 and `ctx.queue.drain()` waits until both queues are idle.
- **Performance:** BRW-5 seeds 5,000 videos and checks that list/filter/search stay under budget.
- **Migrations:** applied migrations are checksummed in `migrations.lock.json` (a unit test compares them), and
  `tests/unit/migrations.test.ts` upgrades a database step by step, keeping its data.
- **Backup format:** `tests/fixtures/backup-v1/` is a committed version-1 backup (sidecars + manifest, no binaries);
  restoring it must keep working forever.
- **Browsers and projects (phase 3):** `playwright.config.ts` has four projects, each with its own
  `tests/e2e/server.ts` and temp library: `chrome` (4799, installed Google Chrome) and `webkit` (4797, Playwright's
  WebKit, `npx playwright install webkit`) run every suite; `iphone` (4796, WebKit with iPhone 15 emulation) and
  `pixel` (4795, Chrome with Pixel 7 emulation) run the phone specs (`phones-*.spec.ts`, `offline.spec.ts`).
  `instagram-sync.spec.ts` is Chrome-only (it uses the DevTools protocol, like Claude in Chrome), and
  `phones-touch.spec.ts` runs only on the phone projects. `npx playwright test --project webkit` runs one project.
- **Service worker in E2E:** the built app registers `/sw.js` (OFF-1). Requests a service worker handles can't be
  intercepted with `page.route`, so `serviceWorkers: 'block'` is the default; `offline.spec.ts` sets `'allow'` and
  goes offline with `context.setOffline(true)` (the page and the worker both lose the network).
- **Touch in E2E:** in the Pixel project a finger is a real touch through the DevTools protocol
  (`Input.dispatchTouchEvent`); Playwright's WebKit can only tap, so the iPhone project sends a press as touch
  pointer events. iOS-only CSS (`-webkit-touch-callout`) and iPhone's lack of element full screen are checked in the
  iOS Simulator instead (manual checklist in the README).
- **Several app instances:** the E2E restore test starts a second `tests/e2e/server.ts` on port 4798 with an empty
  temp library. Every E2E server deletes its temp library when it gets SIGTERM.
- **Login item:** `tests/unit/launchd.test.ts` renders the plist into a temp folder and runs `plutil -lint`. It also
  runs `render-plist.ts` itself with a temporary `HOME` and library root, and checks that launchd's output goes to
  `$HOME/Library/Logs/Dance Library`, never into the library. The install scripts are only read and syntax-checked
  (`sh -n`), never run. `reload-service.sh` (MAC-1) runs against a fake `launchctl` and a fake `curl` placed first
  on `PATH`, with the test label `com.dancelibrary.test`. The fake launchd keeps the service loaded for a few `print`
  calls after `bootout` and refuses `bootstrap` meanwhile, like the real race.
- **Instagram sync skill (COL-12):** `tests/e2e/instagram-sync.spec.ts` runs the skill's `collect-saved.js` in Chrome
  against `tests/fixtures/instagram-saved/saved-page.html`, a synthetic Saved page (lazy loading, virtualised grid)
  served by the test on `https://instagram.test` through `page.route`, so nothing reaches Instagram.
  - The collector and the skill's snippets run through `tests/e2e/javascript-tool.ts`, a stand-in for Claude in
    Chrome's `javascript_tool` (CDP `Runtime.evaluate` in REPL mode). Like the real tool, it doesn't wait for a
    returned Promise (it prints `{}`) and cuts output at 1,000 characters. Don't test the skill with
    `page.evaluate()`: it waits for Promises and returns everything, which is how the first collector passed its tests
    and failed for real.
  - The fixture counts the collector's `scrollTo` calls, to show that re-running it and reading the slices never
    scroll again.
  - The slices assembler (`scripts/lib/instagram-sync.ts`, CLI `scripts/instagram-sync-assemble.ts`) has unit tests.
    A unit test checks the skill's example payload against the endpoint's schema, and an E2E test checks that
    `SKILL.md` quotes the tested snippets exactly.
- **Live tests** use "Me at the zoo" (YouTube `jNQXAC9IVRw`, 19 s, under 1 MB) and only run when `DL_LIVE_TESTS=1`.
- **Live account tests** (`tests/live/collections.test.ts`) run only with `DL_LIVE_ACCOUNTS=1` as well. They read the
  real Chrome sign-in (one Keychain prompt), list Liked videos, list at most 12 Instagram Saved posts with the real
  pacing, and download one video into a temp library. Assertions never print titles or captions.
- **Collections (phase 2):** the sign-in reader, the listing tools and the thumbnail fetcher have fakes
  (`FakeSignInReader`, `FakeCollectionLister`, `FakeImageFetcher`) over a small synthetic YouTube and Instagram world
  (`src/server/adapters/fakes/world.ts`), so listing and downloading agree. The real sign-in reader refuses to run when
  `DL_TEST=1`. Listing parsers are tested against synthetic tool output in `tests/fixtures/listings/` (no real
  usernames, IDs, cookies or captions). Instagram job spacing is 0 in tests, except one test that sets 1 s.

## CI (GitHub Actions) and what only runs on the Mac

`.github/workflows/ci.yml` runs on every PR and every push to `main`, on Ubuntu with Node 24, ffmpeg from apt and
Playwright's Google Chrome and WebKit: typecheck, lint, format, `check:privacy`, unit, integration, E2E (all four
Playwright projects), `trace -- --release` and, on PRs, `check:release`. The deploy waits for it to be green.
`npm run verify` starts with `npm run check:fast`, so a check added to the fast checks runs in both, and
`checks-in-step.test.ts` fails if CI doesn't run every check those two run.

What CI doesn't cover, and where it is checked instead:

| What                                                                | Why not in CI                                                                              |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| MAC-1: the login item plist passes `plutil -lint`                   | `plutil` exists only on macOS. In CI this one test is reported as skipped, with the reason |
| The login item for real, the Keychain prompt, the Trash             | Never run by tests anywhere (fakes everywhere); checked by hand or by the deploy           |
| iOS-only behaviour (`-webkit-touch-callout`, full screen on iPhone) | Only the iOS Simulator or a real iPhone shows it (README › Phones checklist)               |
| Live tests (`npm run test:live`)                                    | Real network and accounts: monthly on the Mac (`/dl-maintenance`), never in CI or verify   |

If a test fails only on Linux, fix the cause (a path, a locale, a tool version); never weaken, skip or delete it to
get CI green. A test may skip itself on Linux only when the tool it needs doesn't exist there, saying so in its skip
note, and it must still run in `npm run verify` on the Mac.

On Linux, Playwright's WebKit plays video through GStreamer (on the Mac, through AVFoundation, like Safari). Right
after `play()` it may still be starting playback, and a pause sent then can be undone: WebKit fires `play` again by
itself. So an E2E test that pauses a video right after playing it first calls `expectPlaying()`
(`tests/e2e/helpers.ts`), which waits until the playhead moves.

## Tooling tests

These cover the protocol's own scripts and carry no requirement ID: `guards.test.ts` (git and Claude Code hooks,
including the hooks run on a temp repository), `pr-ready.test.ts` (whether a PR may be merged: CI, the independent
review of its head, and GitHub failing or timing out, which refuses the merge), `privacy.test.ts` (also `--file` on
a rendered page), `markdown.test.ts` (the converter behind the guide's private page), `boundaries.test.ts` (the
layer rules and their lint rule), `checks-in-step.test.ts` (CI runs what `check:fast` and `verify` run),
`release.test.ts` (versions, changelog, deploy copies, rollback), `health.test.ts`, `runbook-skills.test.ts` (the
runbook and the `dl-` skills agree; the npm scripts and files they name exist) and the rollback test in
`migrations.test.ts` (an older release starts on a database a newer one migrated). `tests/setup/safety.ts` removes
git's `GIT_*` variables, so tests that create git repositories in temp folders never reach this one, even when the
pre-commit hook runs them.

## Adding a feature

1. Add or modify the requirement (`docs/requirements.md`) and its acceptance criteria (`docs/specs/<area>.md`).
2. Write the failing test(s), titled with the ID.
3. Implement, following the layer rules and the matching recipe in `docs/architecture.md`. Keep logic pure in
   `domain/` when possible.
4. `npm run verify`, then commit. The whole procedure, with its two gates, is `/dl-new-feature` (`docs/runbook.md`).
