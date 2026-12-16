# 0008 — Instagram listed with gallery-dl, downloaded with yt-dlp

- **Status:** accepted · 2026-12-16 (COL-3, COL-10)

## Decision

- **Listing uses gallery-dl** (Homebrew, 1.32.22). It runs with `--cookies <file>` (ADR 0006), `-R 0` (no
  retries), `--sleep-request 8.0-15.0` (Setting, COL-10) and `-N` with a print template, so nothing is downloaded:

  | Collection       | URL given to gallery-dl                           | gallery-dl extractor | Instagram endpoint                    |
  | ---------------- | ------------------------------------------------- | -------------------- | ------------------------------------- |
  | Saved            | `https://www.instagram.com/me/saved/all-posts/`   | `saved`              | `/api/v1/feed/saved/posts/`           |
  | Saved collection | `https://www.instagram.com/me/saved/<name>/<id>/` | `collection`         | `/api/v1/feed/collection/<id>/posts/` |
  | Account          | `https://www.instagram.com/<user>/posts/`         | `posts`              | GraphQL user feed (12 per page)       |
  - The user part of the Saved URLs is ignored by gallery-dl: it reads the signed-in account's saved posts.
  - Accounts use `/posts/` rather than `/reels/`, because gallery-dl's reels extractor makes one extra request per
    reel (`api.media(code)`). `/posts/` returns full media in pages of 12. It's capped at the newest 300 posts
    (`--post-range 1-300`).

- **Print template:** `-N` prints one line per file with fields JSON-encoded (`{field!j}`) and separated by tabs,
  behind a `DLC1` marker. Lines are parsed as they arrive (`parseGalleryDlLine`), so items are stored while the listing
  runs, and an early stop keeps what was read. `-j` would print one big JSON document only at the end; with private
  fields included, that's about 15 KB per video.
  - **Fields:** `post_shortcode`, `shortcode` (per video), `num` and `count` (slide position and number of slides),
    `post_url`, `username`, `fullname`, `description`, `post_date`, `display_url` (thumbnail), `video_url` (only to
    tell videos from photos) and the start of `_ytdl_manifest_data`.
  - **Duration:** from the DASH manifest's `mediaPresentationDuration`.
- **Downloading and link metadata stay on yt-dlp,** as in phase 1 (ADD-2, LNK-1), now with `--cookies <file>` and
  `--sleep-requests 3`.
  - For one video of a multi-video post, the app stores the link `…/p/<post>/?img_index=<n>` and passes
    `--playlist-items <n>`.
  - yt-dlp names each video of a post by the shortcode of its own media ID (`_pk_to_id`). gallery-dl's per-file
    `shortcode` uses the same conversion, so collection items and pasted links get the same key
    `instagram:<shortcode>` (LNK-6).
- **Stopping (COL-10):** these messages from either tool stop all Instagram work until you press Resume
  (`classifyToolError`):
  - gallery-dl: `HTTP redirect to challenge page`, `HTTP redirect to login page`;
  - Instagram: `checkpoint_required`, `challenge_required`, `feedback_required`, "Please wait a few minutes", 429;
  - yt-dlp: "login required" / "rate-limit reached".

## Checked before choosing

- **yt-dlp 2026.12.12** lists `instagram:user (CURRENTLY BROKEN)`, so it can't read account pages. It has no
  saved-posts extractor.
- **gallery-dl 1.32.22** (`gallery_dl/extractor/instagram.py`) has `saved`, `collection`, `posts`, `reels` and
  `user`.
  - It reads only browser cookies: username/password login was removed.
  - Its built-in `request_interval` is 6–12 s.
  - It aborts on redirects to `/accounts/login/` or `/challenge/`.
  - It has **no extractor that lists collection names.**

**Live run with your account on 2026-12-16** (minimal: about 4 Instagram requests, 8–15 s apart, output redacted):

- `GET /api/v1/collections/list/` (what Instagram's web app used for collection names) returned **404 HTML** twice,
  with and without parameters and with browser-like headers. Collection names can't be listed, so you paste each
  collection's link once (COL-3 amended).
- `gallery-dl -j --post-range 1-12` on Saved returned 12 posts with 30 files, all videos with a DASH manifest. The
  first had `count` 2 (a two-video post). All the fields above were present, and
  `mediaPresentationDuration="PT35.626667S"`.
- yt-dlp with `--cookies` and `--playlist-items 1` downloaded the first video of that post: 35.6 s, 1080×1920,
  15.5 MB, into a temp folder that was then deleted. There was no challenge.

## Alternatives

- **Calling Instagram's private web API directly:** more code of our own to keep up with Instagram's changes. The one
  endpoint that would have helped, collection names, is gone.
- **Downloading with gallery-dl too:** possible (`--range <n>`), but yt-dlp already handles Instagram downloads,
  merging and metadata in phase 1. One download path means one place to fix.
- **The Instagram Graph API:** only for business/creator accounts' own media, not your saved posts.

## Consequences

- gallery-dl is a new tool. It's updated weekly with yt-dlp (`brew upgrade yt-dlp gallery-dl`) and shown in
  Diagnostics.
- When Instagram changes, gallery-dl usually ships a fix within days. Our side is the print template and its
  parser, which are unit-tested with synthetic fixtures (`tests/fixtures/listings/`).
