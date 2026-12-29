# Dance Library

**Working on the app with Claude? Start with [docs/working-with-claude.md](docs/working-with-claude.md)**: which
skill to use, what to write, and what to check before you say "merge".

A personal web app for swing dance videos: download or link videos from YouTube, Instagram and other sites, import
phone videos from an Inbox folder, organize them with categories and tags, and practice with a mirror, slow motion,
A/B loops and markers. Phase 2 adds **Collections**: browse your YouTube and Instagram lists inside the app and
download or link the videos you pick. Phase 3 adds **phones**: open it on your iPhone and Android phone through
Tailscale, upload videos from the phone, and keep videos on the phone to practice offline. It runs on this Mac and
is used from a browser at <http://localhost:4747>.

Requirements: [docs/requirements.md](docs/requirements.md). How it is built: [docs/architecture.md](docs/architecture.md).

## Needs

- macOS with Node.js 24 or newer (runs the TypeScript sources directly)
- `ffmpeg` and `ffprobe` (`brew install ffmpeg`)
- `yt-dlp` (`brew install yt-dlp`) and, for Instagram collections, `gallery-dl` (`brew install gallery-dl`), both
  kept up to date by the app once a week
- Google Chrome and Playwright's WebKit (`npx playwright install webkit`), for the end-to-end tests
- For phones: [Tailscale](https://tailscale.com/download) on the Mac and the phones (see [Phones](#phones-iphone-and-android))

## Run it

```bash
npm install
npm start
```

Then open <http://localhost:4747>. The server only answers this Mac (127.0.0.1). The library lives in `~/Movies/Dance Library` (videos, `library.sqlite`, the
`Inbox` folder, originals and the app trash). To use another folder, start with `DL_LIBRARY_ROOT=/path npm start` or
put `{ "libraryRoot": "/path" }` in `~/Library/Application Support/Dance Library/config.json`.

For development, `npm run dev` serves the app with live reload at <http://localhost:5173>, using a separate
`dev-library/` folder in this repository (never your real library).

### Start at login

Install a launchd agent that builds the app once, starts it when you log in and restarts it if it stops:

```bash
sh scripts/launchd/install-login-item.sh
```

Run the same command after updating the code. It stops the running app, waits until launchd has really unloaded it,
loads the new version, and waits until <http://localhost:4747> answers. If something doesn't come up, it says so and
exits with an error.

Remove it again (your library is not touched):

```bash
sh scripts/launchd/uninstall-login-item.sh
```

The agent runs `node src/server/main.ts` from this folder with Homebrew on its `PATH`; its own output goes to
`~/Library/Logs/Dance Library/service.out.log` and `service.err.log`, outside the library, so that it starts again
after the Mac restarts (MAC-1). The app's own log is `<library>/logs/app.log`. In Safari, File › Add to Dock turns
<http://localhost:4747> into a Dock app.

### Collections (your YouTube and Instagram lists)

Open **Collections**. Liked videos, Watch later and Instagram Saved are there from the start. "Find my playlists" adds
your YouTube playlists. Paste a link to add a playlist, a channel, an Instagram account or an Instagram saved
collection (open it in the browser and copy the link).

- **Sign-in:** the app uses your browser's sign-in (Chrome, profile `Default`; change it in Settings › Collections).
  macOS asks once per session for "Chrome Safe Storage": choose **Allow**, not Always Allow. The sign-in stays in
  memory only, is forgotten after 60 minutes unused, and no password is ever asked for or stored. See
  [ADR 0006](docs/decisions/0006-signin-from-browser.md).
- **Instagram is slow on purpose,** and it stops all Instagram work at the first verification check, "please wait"
  or login page. A banner then says what to do, with **Resume Instagram**
  ([ADR 0008](docs/decisions/0008-instagram-with-gallery-dl.md)).
- **Sync your Instagram saved collections** (all of them at once, again whenever you like): in Claude Code, in this
  folder, with Chrome open and signed in to Instagram, run `/dl-sync-instagram-collections`. Claude reads your Saved
  page with Claude in Chrome, slowly and read only, and stops at the first verification check. The app then adds new
  collections, renames renamed ones and marks deleted ones **Gone from Instagram** without deleting anything. New
  collections are listed the first time you open them. Why it's a skill and not a button:
  [ADR 0009](docs/decisions/0009-instagram-collections-sync-skill.md).

### Phones (iPhone and Android)

Phones reach the app through **Tailscale**, a private network of your own devices: nothing is open to the internet
and there is no password, because Tailscale knows which devices are yours
([ADR 0010](docs/decisions/0010-phone-access-through-tailscale.md)). The app itself keeps listening on 127.0.0.1
only.

**Set up, once:**

1. Install Tailscale on the Mac and on both phones, and sign in with the same account on all three.
2. In the Tailscale admin console, **DNS** page: turn on **MagicDNS** and **HTTPS Certificates**.
3. On the Mac, forward the private https address to the app (it stays on after restarts):

   ```bash
   tailscale serve --bg 4747
   ```

   `tailscale serve status` shows it; `tailscale serve reset` undoes it. If the `tailscale` command isn't found,
   turn on the command line in the Tailscale menu bar app's settings, or use
   `/Applications/Tailscale.app/Contents/MacOS/Tailscale` instead of `tailscale`.

4. In the app on the Mac, **Settings › Phones**: **Find my Tailscale address**, then **Turn on phone access**. It
   shows the address to open on the phones, `https://<mac>.<tailnet>.ts.net`, and whether `tailscale serve` is
   forwarding to the app.
5. On each phone, open that address (the first visit can take a few seconds while Tailscale gets the certificate)
   and add it to the home screen: **iPhone**, in Safari, Share (in the ⋯ menu on iOS 26) › View More › Add to Home
   Screen; **Android**, in Chrome, ⋮ › Install app. Menu › **Offline** shows the same instructions.

**Using it:**

- **Upload** (menu › Upload): choose one or many videos. They go to the Mac one at a time, in pieces, and continue
  where they stopped after the Wi-Fi drops or the page is reopened (choose the same file again). A video already in
  the library says so, and it's safe to delete it from the phone. Uploads are shrunk and appear in **New**, like the
  Inbox folder ([ADR 0011](docs/decisions/0011-resumable-uploads.md)).
- **Keep offline:** the switch on a video page, or select videos in the library › **Keep offline**. The first 10 of
  the practice list are kept too (Settings › Offline sets the number; 0 turns it off). Phones update their copies
  whenever the app opens with a connection. Menu › **Offline** shows the copies, the space they use, and removes
  them ([ADR 0012](docs/decisions/0012-offline-with-service-worker.md)).
- **Offline** (airplane mode, the Mac asleep, or its app not running): Library, New and Practice show the videos on the
  phone, which play with the mirror, speed, loops and markers. Changes need the Mac.
- Away from home it works whenever the Mac is on and awake and Tailscale is connected on both.

**Check on your phones** (once after setting up, on the iPhone and on the Android phone):

1. Open the address in Safari / Chrome. The library appears. Add it to the home screen and open it from the icon: it
   opens full screen with the Dance icon.
2. Upload: menu › Upload › Choose videos, pick two videos. Both reach **Added**. Turn Wi-Fi off during an upload:
   it says Reconnecting…; turn Wi-Fi back on (with Tailscale connected): it continues. Upload one of them again: it
   says **Already in library**.
3. Open a video: buttons are big enough to tap; press and hold a card in the library to see its preview; full
   screen works (on iPhone it fills the screen).
4. Keep offline: turn on **Keep offline** on a video, then menu › Offline: it downloads, shows the size, and the card
   shows **Offline**. It should say "Protected from automatic cleanup" (Android always; iPhone once it's on the home
   screen).
5. Airplane mode, then open the app from the home screen: the banner says Offline; the kept video and the first
   videos of the practice list are listed and play, with mirror, slower and faster, an A–B loop and a marker jump,
   and seeking to the middle of the video works.
6. Airplane mode off, on the Mac rename that video, then open the app on the phone: the banner goes away and the
   new title appears in menu › Offline.
7. Menu › Offline › Remove all from this device: the copies and the space they used are gone.

## Versions and changes

The running version is in Diagnostics (on the Mac and on each phone) and at <http://localhost:4747/api/version>;
`CHANGELOG.md` says what changed in each one. Changes are made with Claude in Claude Desktop, following
[docs/process.md](docs/process.md): you approve the spec of a feature, then say "merge" on its pull request; Claude
merges it and has you run the deploy in Terminal (`npm run deploy`: a database copy, the restart, health checks and a
version tag). [docs/runbook.md](docs/runbook.md) lists every procedure, from a new feature to a rollback or a new Mac.

## Commands

| Command                                | What it does                                                                                   |
| -------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `npm start`                            | Build the web client and start the app on port 4747                                            |
| `npm run dev`                          | Server with auto-restart (port 4748) + Vite dev server (port 5173), dev library                |
| `npm run verify`                       | Everything that must pass before a merge: types, lint, format, privacy, tests, traceability    |
| `npm test`                             | Unit + integration tests (Vitest)                                                              |
| `npm run test:e2e`                     | Browser tests (Playwright: Chrome, WebKit, iPhone and Pixel emulation)                         |
| `npm run test:visual`                  | Screenshot tests (Linux only: CI's job "Screenshots (Linux)" runs them)                        |
| `npm run test:live`                    | Real yt-dlp against YouTube (network; not part of verify)                                      |
| `DL_LIVE_ACCOUNTS=1 npm run test:live` | Also your accounts: Liked videos, Instagram Saved (first page), one download (Keychain prompt) |
| `npm run check:design`                 | Colours and spacing follow `docs/design.md` (part of `check:fast`)                             |
| `npm run trace`                        | Check every numbered acceptance criterion has a test (`trace:report` writes a matrix)          |
| `npm run check:titles-only`            | Check a branch changed existing tests only in their titles (when numbering criteria)           |
| `npm run migrations:lock`              | Record the checksum of a new database migration                                                |
| `npm run health`                       | Read-only report on the running app: login item, version, backups, disk, tools, log errors     |
| `npm run audit:drift`                  | Report: guides, specs and code that no longer match; `-- --compared …` notes compared specs    |
| `npm run deploy`                       | Deploy `main` to the running app (main checkout, after a merge; see the runbook)               |
| `npm run rollback`                     | Go back to the previous version (asks about the database when needed)                          |

## Where things are

- `src/server` — Fastify API, services, SQLite, adapters for ffmpeg / yt-dlp / gallery-dl / browser sign-in / Trash
- `src/client` — React app (mobile-first, English and Spanish)
- `src/shared` — types, link parsing, player logic, translations
- `docs/` — requirements, specs per area (Given/When/Then per ID), decisions (ADRs), plan, process, runbook,
  testing; `docs/history/` has the build phases' log
- `tests/` — unit, integration, e2e and live tests; titles start with the acceptance criteria they check (`ORG-4.1`;
  [docs/traceability.md](docs/traceability.md) lists them per ID)
- `scripts/launchd/` — login item template and install/uninstall scripts
- `scripts/make-icons.ts` — redraws the home-screen icons in `src/client/public/icons` from `icon.svg`
  (`node scripts/make-icons.ts`, uses the installed Chrome)

Restore a library from a backup folder with the app (Settings → Restore) or from the command line:

```bash
node scripts/restore.ts --from "/Volumes/Drive/Dance Library Backup" --to "$HOME/Movies/Dance Library"
```

Then choose the backup drive in Settings → Backup: a restore doesn't bring it back. The restored library takes that backup
over, and the library it came from can't back up there any more.
