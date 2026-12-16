# 0007 — YouTube collections listed with yt-dlp

- **Status:** accepted · 2026-12-16 (COL-2)

## Decision

YouTube collections are listed with yt-dlp, which phase 1 already uses for YouTube (ADR 0004). The listing command is
`yt-dlp -J --flat-playlist --cookies <file> <url>`. "Flat" means one page request per ~100 entries and no
per-video request.

| Collection         | URL given to yt-dlp                                   | yt-dlp extractor                    |
| ------------------ | ----------------------------------------------------- | ----------------------------------- |
| Your playlists     | `https://www.youtube.com/feed/playlists`              | `youtube:tab` (entries = playlists) |
| Liked videos       | `https://www.youtube.com/playlist?list=LL` (`:ytfav`) | `youtube:favorites` / `youtube:tab` |
| Watch later        | `https://www.youtube.com/playlist?list=WL`            | `youtube:watchlater`                |
| A playlist         | `https://www.youtube.com/playlist?list=<id>`          | `youtube:tab`                       |
| A channel (pasted) | `<channel>/videos`, then `<channel>/shorts`           | `youtube:tab`                       |

- **What the app keeps from each entry:**
  - `id` gives the key `youtube:<id>`;
  - `title`, `duration`, `channel` (or `uploader`) and `channel_id`, which gives the account key
    `youtube:channel:<id>` for COL-8;
  - the thumbnail, built as `https://i.ytimg.com/vi/<id>/mqdefault.jpg`.
- Entries titled "[Private video]" or "[Deleted video]" are skipped.
- **Downloads stay as in phase 1,** without the sign-in. The sign-in is added for one retry only when yt-dlp says the
  video is private, age-restricted or members-only (ADR 0006). yt-dlp's wiki warns that using account cookies for
  bulk downloads can get an account flagged. Listing needs the sign-in anyway; downloading public videos doesn't.
- **Pacing:** YouTube jobs use phase 1's spacing (`downloadSpacingSeconds`).

## Checked before choosing (yt-dlp 2026.12.12)

- `yt-dlp --list-extractors` includes `youtube:favorites`, `youtube:watchlater` and `youtube:tab`.
- `--cookies FILE` reads a Netscape cookie file, which works with ADR 0006's one-prompt sign-in.

**Live run with your account on 2026-12-16** (minimal; output redacted, nothing stored):

- `feed/playlists` returned 30 entries on its first page. Each had `_type: url`, `ie_key: YoutubeTab`, a 34-character
  `PL…` id, a title and an owner. There's no item count in flat mode.
- `:ytfav` returned the Liked playlist (id `LL`). Its entries had `id`, `title`, `duration`, `channel`, `channel_id`
  and thumbnails. `:ytwatchlater` worked too.
- The shortest of the first five Liked videos (136 s) downloaded **without** cookies. The temp folder was deleted.

## Alternatives

- **The YouTube Data API:** needs an OAuth app and consent screen, which is more setup for you. It still can't download.
- **Letting yt-dlp read Chrome itself (`--cookies-from-browser`):** one Keychain prompt per run (ADR 0006).
