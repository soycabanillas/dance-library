# 0004 — External tools behind adapters, with fakes

- **Status:** accepted · 2026-12-16

## Decision

Every call to something outside the process goes through an interface in `src/server/adapters/types.ts`:

| Adapter       | Real implementation                           | Fake (tests, e2e)                                         |
| ------------- | --------------------------------------------- | --------------------------------------------------------- |
| `Downloader`  | `yt-dlp` (`ytdlp.ts`)                         | Scripted URLs → metadata; downloads generate a tiny video |
| `MediaTool`   | `ffmpeg` / `ffprobe` (`ffmpeg.ts`)            | Real ffmpeg is used in integration tests (it's local)     |
| `SystemTrash` | `/usr/bin/trash` (macOS 15+)                  | Moves files into a temp "trash" folder                    |
| `SystemInfo`  | `defaults read -g AppleLanguages`, `/Volumes` | Fixed locale and a temp folder as the "drive"             |
| `ToolUpdater` | `brew upgrade yt-dlp` (weekly)                | Records calls                                             |

`child_process` is only used inside `src/server/adapters`. The real Trash adapter refuses to run while
`DL_TEST=1`, so tests cannot reach the Mac Trash even by mistake.

## Why

- Tests are fast, deterministic and offline. Live network checks are opt-in (`npm run test:live`).
- When YouTube or Instagram change, fixes stay in one file.
- Phase 2 adds `gallery-dl` and browser-cookie access as new adapters without touching the services.
