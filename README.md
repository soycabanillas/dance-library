# Dance Library

A personal web app for swing dance videos: download or link videos from YouTube, Instagram and other sites, import
phone videos from an Inbox folder, organize them with categories and tags, and practice with a mirror, slow motion,
A/B loops and markers. Phase 2 adds **Collections**: browse your YouTube and Instagram lists inside the app and
download or link the videos you pick. It runs on this Mac and is used from a browser at <http://localhost:4747>.

Requirements: [docs/requirements.md](docs/requirements.md). How it is built: [docs/architecture.md](docs/architecture.md).

## Needs

- macOS with Node.js 24 or newer (runs the TypeScript sources directly)
- `ffmpeg` and `ffprobe` (`brew install ffmpeg`)
- `yt-dlp` (`brew install yt-dlp`) and, for Instagram collections, `gallery-dl` (`brew install gallery-dl`), both
  kept up to date by the app once a week
- Google Chrome, for the end-to-end tests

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
`<library>/logs/service.out.log` and `service.err.log`. In Safari, File › Add to Dock turns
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
  folder, with Chrome open and signed in to Instagram, run `/sync-instagram-collections`. Claude reads your Saved
  page with Claude in Chrome, slowly and read only, and stops at the first verification check. The app then adds new
  collections, renames renamed ones and marks deleted ones **Gone from Instagram** without deleting anything. New
  collections are listed the first time you open them. Why it's a skill and not a button:
  [ADR 0009](docs/decisions/0009-instagram-collections-sync-skill.md).

## Commands

| Command                                | What it does                                                                                   |
| -------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `npm start`                            | Build the web client and start the app on port 4747                                            |
| `npm run dev`                          | Server with auto-restart (port 4748) + Vite dev server (port 5173), dev library                |
| `npm run verify`                       | Everything that must pass before a commit: types, lint, format, tests, traceability            |
| `npm test`                             | Unit + integration tests (Vitest)                                                              |
| `npm run test:e2e`                     | Browser tests (Playwright, installed Chrome)                                                   |
| `npm run test:live`                    | Real yt-dlp against YouTube (network; not part of verify)                                      |
| `DL_LIVE_ACCOUNTS=1 npm run test:live` | Also your accounts: Liked videos, Instagram Saved (first page), one download (Keychain prompt) |
| `npm run trace`                        | Check every phase-1 and phase-2 requirement ID has a test (`trace:report` writes a matrix)     |
| `npm run migrations:lock`              | Record the checksum of a new database migration                                                |

## Where things are

- `src/server` — Fastify API, services, SQLite, adapters for ffmpeg / yt-dlp / gallery-dl / browser sign-in / Trash
- `src/client` — React app (mobile-first, English and Spanish)
- `src/shared` — types, link parsing, player logic, translations
- `docs/` — requirements, specs per area (Given/When/Then per ID), decisions (ADRs), plan, progress log, testing
- `tests/` — unit, integration, e2e and live tests; titles start with the requirement ID they cover
  ([docs/traceability.md](docs/traceability.md) lists them per ID)
- `scripts/launchd/` — login item template and install/uninstall scripts

Restore a library from a backup folder with the app (Settings → Restore) or from the command line:

```bash
node scripts/restore.ts --from "/Volumes/Drive/Dance Library Backup" --to "$HOME/Movies/Dance Library"
```
