# Test strategy

## Layers

| Layer       | Tool       | Location            | What it covers                                                                                                                                                                                                                                                                                                                                                              | Runs in verify                        |
| ----------- | ---------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| Unit        | Vitest     | `tests/unit`        | Pure logic: shrink plan, URL parsing, filters, practice order, clips, trash, backup plan, keymap, i18n parity, migrations lock, traceability parser; the phone's offline code and service worker, with stand-ins for the browser                                                                                                                                            | yes                                   |
| Integration | Vitest     | `tests/integration` | HTTP API via `fastify.inject()` + real SQLite in a temp dir + **real ffmpeg** on tiny videos generated with `testsrc`; fake yt-dlp, fake Trash, fake drives                                                                                                                                                                                                                 | yes                                   |
| E2E         | Playwright | `tests/e2e`         | Main flows in Google Chrome **and WebKit** (Safari's engine), plus phone flows with iPhone (WebKit) and Pixel (Chrome) emulation, against `tests/e2e/server.ts` (temp library, fakes): import, add link, categorize, filter, practice tools, markers, clips, trash/restore, backup/restore, language switch, narrow viewport; phase 3: phone access, upload, touch, offline | yes                                   |
| Live        | Vitest     | `tests/live`        | Real yt-dlp against public YouTube (metadata, one small download); with `DL_LIVE_ACCOUNTS=1`, your Chrome sign-in, Liked videos, Instagram Saved (first page) and one Instagram download                                                                                                                                                                                    | **no** (`npm run test:live`)          |
| Screenshots | Playwright | `tests/visual`      | Each main screen at a desktop and a phone size, compared pixel for pixel with its picture (Linux Chromium in Playwright's image; § Screenshots)                                                                                                                                                                                                                             | **no** (CI job "Screenshots (Linux)") |

## Rules

- **Traceability:** unit and integration titles start with the numbered criteria they check (`'ORG-4.1: …'`); an E2E
  journey may name the requirement alone (`'ORG-4: …'`). `npm run trace` fails when an active ID (phases 1–3 and
  § 12 of the requirements) has no spec entry, when one of its criteria has no test and `docs/plan.md` doesn't defer
  it with a reason, when a spec file doesn't number its criteria, or when `docs/traceability.md` is out of date;
  `npm run trace -- --release` (CI) also fails on an `In progress` row. `.only` is an error; `.skip` doesn't count
  (`docs/process.md` § 5, `tests/unit/criteria.test.ts`).
- **No binary fixtures.** Videos are generated at test time (`tests/helpers/media.ts`: ffmpeg `testsrc` +
  `sine`, 1–6 s, tiny sizes). Text fixtures (sidecars, backup manifests) are fine. The one exception is the
  screenshot tests' pictures (`tests/visual/__screenshots__`, § Screenshots).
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
  `phones-touch.spec.ts` runs only on the phone projects. `npm run test:e2e -- --project webkit` runs one project.
- **Browser test runs take turns:** the ports are fixed, so `npm run test:e2e` (`scripts/e2e.ts`, also inside `verify`)
  first takes a lock shared by every worktree: `browser-tests.lock` in the main repository's git folder
  (`scripts/lib/browser-lock.ts`). A run that finds it taken waits, however long it takes, and prints which session
  holds it (branch, folder, process, since when), again every minute; `Ctrl+C` stops waiting.
  - A run doesn't take the lock, and stops waiting for it, when any process that started it (the session, its shell,
    npm) is gone, so it doesn't run the tests for nobody. `verify` notes those processes before its first check
    (`scripts/started-by.ts`), so a session that ended during the other checks counts too. So don't start either one
    detached from a shell that ends (`nohup … &`). A run that already has the lock finishes.
  - The lock covers the build and the browser tests, not the rest of `verify`, which can run side by side.
  - It is SQLite's exclusive lock on an empty file, held by the process that runs Playwright, so the system drops it
    when that process ends, even with `kill -9`. Never delete the file to "free" it. `browser-tests.json` beside it
    only says who holds it.
  - A killed run can't stop its servers, so it gives them its process ID (`tests/e2e/server.ts --run`), and they stop
    by themselves when that process is gone (`tests/integration/e2e-server.test.ts`).
  - `npx playwright test` takes no lock: use `npm run test:e2e -- <playwright options>`.
- **Service worker in E2E:** the built app registers `/sw.js` (OFF-1). Requests a service worker handles can't be
  intercepted with `page.route`, so `serviceWorkers: 'block'` is the default; `offline.spec.ts` sets `'allow'` and
  goes offline with `context.setOffline(true)` (the page and the worker both lose the network).
  For a Mac that answers slowly, a download that stops halfway, or a Mac whose app isn't running, it opens the app
  through a small proxy in front of the test server (`tests/e2e/slow-mac.ts`).
- **The phone's offline code in unit tests:** `tests/unit/phone` runs `src/client/offline` and, in its `sw` folder, the
  service worker in Node, with stand-ins for Cache Storage, `localStorage` and `fetch` (`browser.ts`). Each of the two
  folders has its own `tsconfig.json`, because the page's DOM types and the worker's can't be mixed, and the root one
  leaves both out. `npm run typecheck` checks all of them.
- **Touch in E2E:** in the Pixel project a finger is a real touch through the DevTools protocol
  (`Input.dispatchTouchEvent`); Playwright's WebKit can only tap, so the iPhone project sends a press as touch
  pointer events (`tests/e2e/finger.ts`). iOS-only CSS (`-webkit-touch-callout`) and iPhone's lack of element full screen are checked in the
  iOS Simulator instead (manual checklist in the README).
- **Several app instances:** the E2E backup tests start a second `tests/e2e/server.ts` on ports 4798, 4800 and 4802, each with an
  empty temp library, and the screenshot tests one on 4794. Every E2E server deletes its temp library when it gets
  SIGTERM.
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
Playwright's Google Chrome and WebKit: typecheck, lint, `check:design`, format, `check:privacy`, unit, integration,
E2E (all four Playwright projects), `trace -- --release` and, on PRs, `check:release`. A second job, "Screenshots
(Linux)", runs the screenshot tests in Playwright's image (§ Screenshots). The merge check and the deploy wait for
both to be green.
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

On Linux, Playwright's WebKit plays video through GStreamer (on the Mac, through AVFoundation, like Safari). There, a
pause that arrives while the playhead is finishing a jump can be undone: WebKit fires `play` again by itself, with no
`play()` from the page, also with a bare `<video>` (issue 107). The jump can be the A/B loop's, a seek, or a hidden one:
the first play after a speed change starts with it. So an E2E test pauses only once the playhead is `PAST_JUMP` past its
last jump: it first calls `expectPlaying()` (`tests/e2e/helpers.ts`), or, in a loop, waits for the middle of it. It
pauses once and never tries again, so a pause that the app loses still fails the test.

## Screenshots

`tests/visual/screens.spec.ts` takes fourteen screens (the library, a video, its clip editor, practice, add, upload,
collections, a collection, queue, Inbox, Trash, categories, settings, diagnostics) at two sizes, full page: `desktop`
(1280 × 800) and `phone` (Pixel 7, 412 wide, at scale 1). `toHaveScreenshot` compares each with its picture in
`tests/visual/__screenshots__/<size>/<screen>.png`, pixel for pixel. They carry no requirement ID: they guard the look
of every screen, whatever changed it. Two pages have no picture: New, which is the library with another filter, and
Offline, which shows this browser's storage and offline copies and needs the service worker, which the screenshot
browser blocks so that nothing cached changes a picture.

- **Same input on every run.** `seed.setup.ts` adds the same synthetic library through the API (fake videos, a
  playlist followed as a collection, categories, tags, a practice list, a video in the Trash). The server
  (`tests/e2e/server.ts --base dl-visual --clock …`) keeps its library in a fixed folder of the temp dir, so the
  paths the pages show don't change, and its clock stays at `tests/visual/time.ts`. The browser's clock stays at the
  same time, in UTC, in `en-US`. Animations and the text cursor are off. Each screen is taken once it has all it
  shows: no request for half a second, every image drawn, the fonts loaded. Video frames are masked (solid boxes).
- **Diagnostics hides what the build and CI's machine decide:** the version and build time, the Node, SQLite, ffmpeg
  and ffprobe versions, the free disk space. Their labels stay in the picture; the values take no room, since under
  a box they would still set the columns' widths (a build at 12:41 PM, wider than one at 1:25 PM, moved the rows
  beside them). Its warnings and errors show "None": one logged while seeding fails the picture, as it should.
- **The video page and the Trash get a fixed file size:** ffmpeg makes the seeded videos on each run, and their size
  depends on how many processor cores the machine has (184 KB on one, 187 KB on another).
- **One run at a time on a machine:** the server's port (4794) and folder are fixed, and a second server refuses to
  start while the first one runs.
- **Linux only.** The pictures are Linux Chromium with Linux fonts, made in Playwright's Docker image
  (`mcr.microsoft.com/playwright:v<version>-noble`, with Node 24 and ffmpeg added), whose tag follows
  `@playwright/test` (`tests/unit/screenshots.test.ts`). The Mac's fonts differ, so on a Mac `npm run test:visual`
  explains this and stops, and they aren't in `npm run verify`. The CI job "Screenshots (Linux)" runs them on every
  PR and push; the merge check needs it green, like every CI check.
- **When a screen changes on purpose,** or a screen is added, the job fails and keeps two artifacts for 7 days:
  `screenshot-differences` (each changed screen's expected, actual and diff pictures) and `screenshots` (every
  picture, the new ones included). With the user's OK for the download, the new pictures replace the old ones:

  ```bash
  rm -rf tests/visual/__screenshots__
  sh scripts/gh.sh run download <run id> -n screenshots -D tests/visual/__screenshots__
  ```

  They are committed through the hooks, in the change that changed the screens. The PR's description names the
  screens whose pictures changed or were added; at the merge gate Claude shows the user the old and new picture of
  each (of a new screen, its picture). A screen removed or renamed leaves its old picture in the artifact: delete it
  (`tests/unit/screenshots.test.ts` fails while a picture has no screen).

- **Never accept new pictures for a change that wasn't meant to change a screen:** that difference is the bug the
  tests exist to catch.
- **After a Playwright update** the image's tag changes with it, and its Chromium may draw a little differently:
  `/dl-update-dependencies` takes new pictures the same way and shows the differences. ffmpeg comes from Ubuntu's
  packages on each run: if an update of it ever changes the seeded videos' thumbnails, the job fails the same way;
  when only the thumbnails differ, take new pictures.

## Tooling tests

These cover the protocol's own scripts and carry no requirement ID: `guards.test.ts` (git and Claude Code hooks,
including the hooks run on a temp repository), `pr-ready.test.ts` (whether a PR may be merged: CI, the independent
review of its head, and GitHub failing or timing out, which refuses the merge), `privacy.test.ts` (also `--file` on a
rendered page, and files' names in a temp repository), `markdown.test.ts` (the converter behind the guide's private
page), `repo-links.test.ts` (that page's links to GitHub, that the guide names every document with a link, never as
code, what `check:privacy --guide` lets through and refuses, and that the page made from the guide passes it),
`mockup.test.ts` (the spec gate's mockup: what a drawing may hold, the two frames' styles, the example drawing against
the app's menu and classes, and no file left when it holds personal data; `tests/e2e/mockup.spec.ts` clicks through the
page in Chrome and WebKit), `boundaries.test.ts` (the layer rules and their lint rule), `design.test.ts`
(`check:design`: colours, spacing, `design-allow`, the page and manifest colours, `docs/design.md` naming every
variable), `checks-in-step.test.ts` (CI runs what `check:fast` and `verify` run; lint leaves out the sessions'
worktrees), `screenshots.test.ts` (CI's Playwright image follows `@playwright/test`; the screenshot tests stay out of
`verify`; every picture belongs to a screen), `release.test.ts` (versions, changelog, deploy copies, rollback),
`health.test.ts` (the health report's rules, and `readTail` on temp files), the integration test `health-report.test.ts`
(the real `npm run health`, `printService()` and `processElapsed()`, against a fake `launchctl` and `ps` first on `PATH`
with a temp home and library), `runbook-skills.test.ts` (the runbook and the `dl-` skills agree; the npm scripts and
files they name exist), `drift.test.ts` (the monthly drift audit: what counts as a name of a file, command or skill, the
lists that have to be complete, and `npm run audit:drift` on this repository and on a temporary one) and the rollback
test in `migrations.test.ts` (an older release starts on a database a newer one migrated). `tests/setup/safety.ts`
removes git's `GIT_*` variables, so tests that create git repositories in temp folders never reach this one, even when
the pre-commit hook runs them.

## Adding a feature

1. Add or modify the requirement (`docs/requirements.md`) and its acceptance criteria (`docs/specs/<area>.md`).
2. Write the failing test(s), titled with the criteria they check (`docs/process.md` § 5); then
   `npm run trace:report`.
3. Implement, following the layer rules and the matching recipe in `docs/architecture.md`. Keep logic pure in
   `domain/` when possible.
4. `npm run verify`, then commit. The whole procedure, with its two gates, is `/dl-new-feature` (`docs/runbook.md`).
