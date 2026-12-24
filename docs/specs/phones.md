# Spec — Phones (PHN)

<!-- criteria -->

Phase 3. Decisions: ADR 0010 (phone access through Tailscale), ADR 0011 (resumable uploads).

Words used below:

- **Phone address:** the Mac's Tailscale name, such as `mac.tail1234.ts.net`. Phones open `https://<phone address>`.
- **Local request:** a request whose `Host` is `localhost`, `127.0.0.1` or `[::1]` (any port), as in phases 1 and 2.
- **Touch screen:** a browser whose main pointer is coarse (CSS `pointer: coarse`).

### PHN-1 — Access through Tailscale

- Note: **Your steps, once** (README › Phones): install Tailscale on the Mac and both phones and sign in with one account;
  turn on MagicDNS and HTTPS certificates in the Tailscale admin console; on the Mac run
  `tailscale serve --bg 4747` (HTTPS on port 443, forwarded to `http://127.0.0.1:4747`, kept after restarts).
  `tailscale serve reset` undoes it.
- `PHN-1.1` The server keeps listening on `127.0.0.1` only.
- `PHN-1.2` `tailscale serve` receives HTTPS on the phone address from devices in your tailnet and forwards it to `127.0.0.1:4747`.
- `PHN-1.3` **Phone access switch** (Settings › Phones), **off** by default:
  - `PHN-1.4` "Find my Tailscale address" runs `tailscale status --json` on the Mac and fills in the phone address and your
    Tailscale account (login name). You can also type the address yourself; the account is then left empty.
  - `PHN-1.5` "Turn on phone access" saves the address and account. "Turn off" keeps them for next time.
  - `PHN-1.6` These settings can only be changed from the Mac: a request that isn't local gets 403.
  - `PHN-1.7` The panel shows the address to open on the phones, and whether `tailscale serve` forwards to this app's port
    (from `tailscale serve status --json`), or "Tailscale isn't installed on this Mac" when the CLI isn't found.
  - `PHN-1.8` The CLI is looked for on `PATH`, in `/usr/local/bin`, `/opt/homebrew/bin` and
    `/Applications/Tailscale.app/Contents/MacOS/Tailscale`. Its JSON is read defensively: missing fields mean
    "not found", never a crash.
- **Who gets in:**
  - `PHN-1.9` Local requests: as before (ADR 0005).
  - `PHN-1.10` Requests whose `Host` is the phone address (any letter case, with or without `:443`), only while phone access is
    on. They must carry `Tailscale-User-Login`, which `tailscale serve` sets for your tailnet's users and removes
    when a client sends it. If an account is saved, the login must match it (letter case ignored). This refuses Funnel
    (public internet) traffic, tagged devices, and devices shared with someone else's account.
  - `PHN-1.11` Any other `Host` gets 403, as before. Refused requests say "Only your own devices can use Dance Library".
- `PHN-1.12` **Cross-site protection:** requests that change data (`POST`, `PUT`, `PATCH`, `DELETE`) are refused with 403 when
  `Sec-Fetch-Site` is `cross-site`, when `Origin` is `null`, or when `Origin` is anything but a local origin (any port)
  or exactly `https://<phone address>` while phone access is on. Reads are not checked, as before.
- Note: **No password and no sign-in screen.** Tailscale decides which devices are yours.
- Note: Away from home it works whenever the Mac is on and awake and both devices are connected to Tailscale.

### PHN-2 — Phone upload

- `PHN-2.1` **Upload page** (menu › Upload) in any browser. "Choose videos" opens the phone's picker
  (`<input type="file" accept="video/*" multiple>`); on the Mac it opens a file dialog.
- `PHN-2.2` Each file shows its name, size, a progress bar with percent and MB sent, and a status:
  - `PHN-2.3` Checking · Waiting · Uploading · Reconnecting… · Processing on the Mac · Added (link to the video)
  - `PHN-2.4` **Already in library** (link to the video): "It's safe to delete it from your phone."
  - `PHN-2.5` Failed (the reason) with **Retry**; Cancel while it's waiting or uploading.
- `PHN-2.6` There's also an overall line: files done of total and bytes sent of total.
- `PHN-2.7` Files upload **one at a time** in **8 MiB chunks** (the size the Mac asks for).
- `PHN-2.8` Uploads keep going while you look at other pages of the app; the list stays until the page is reloaded.
- `PHN-2.9` While uploading, the page asks the browser to keep the screen on (Screen Wake Lock, where supported) and
  says "Keep this page open until the upload finishes."
- **Resume:**
  - `PHN-2.10` After a failed chunk (dropped Wi-Fi, the Mac unreachable, the phone locked), the page asks the Mac how much it
    has and continues from there. It retries after 1, 2, 4, 8, 16 and then every 30 seconds, as long as the page is
    open, showing "Reconnecting…". At most the one chunk in flight is sent again.
  - `PHN-2.11` After the page was closed or reloaded, choosing the same file again continues it: the Mac matches it by size and
    quick fingerprint.
- **Duplicate warning (ADD-7):**
  - `PHN-2.12` Before uploading, the page computes a **quick fingerprint**: SHA-256 of the file size, its first MiB and its last
    MiB (or of the whole file when it's 2 MiB or less). If an Inbox file or upload with the same fingerprint and size
    was imported before, nothing is uploaded and the file shows **Already in library**, unless a video is missing that
    file (PHN-2.27).
  - `PHN-2.13` After the upload, the Mac computes the full SHA-256, like the Inbox. A match is recorded as a duplicate original,
    as for the Inbox, and the file shows **Already in library**, unless a video is missing that file (PHN-2.27).
  - `PHN-2.14` Inbox files imported from now on also get a quick fingerprint. When the app starts, it computes the fingerprint
    of older originals that are still in `Originals/`. Originals that were already removed only match by full hash
    after an upload.
  - `PHN-2.27` **Given** a file that a video in the library or the trash is missing (ADD-5.4 to ADD-5.7), **when** I
    choose it on the Upload page, **then** it's uploaded and does what it would do in the Inbox. It shows **Added** with
    a link to the video it went into (`status: 'imported'` with that `videoId`), so the previous phone app shows it too.
- `PHN-2.15` **Import:** a finished upload is imported exactly like an Inbox file: it goes to `Originals/` (kept until "Confirm
  & remove originals", ADD-6), the video is shrunk (SHR), and it shows up in the New view (ADD-8). Its title is the
  file name without the extension.
  - `PHN-2.28` If the Mac can't take a finished upload in (for example, the disk is full), the upload says that it failed,
    nothing of it stays on the Mac, no video is added, and a video without its file is as it was (ADD-5.8). The file is
    still on the phone and can be uploaded again. If the Mac can't even record that it failed, the upload starts again from
    the beginning.
- **Limits:**
  - `PHN-2.16` At most 20 GB per file.
  - `PHN-2.17` The name must have a video extension from the Inbox list. A name without one gets an extension from the file's
    type (`video/quicktime` → `.mov`, `video/mp4` → `.mp4`, others → `.mp4`).
  - `PHN-2.18` The Mac refuses an upload when the library's disk has less free space than the file plus 2 GB: "Not enough space
    on the Mac".
- `PHN-2.19` **Unfinished uploads** are deleted after 7 days without progress. Cancel deletes the partial file right away.
- **Protocol** (ADR 0011), JSON unless said otherwise:
  - `PHN-2.20` `POST /api/uploads` `{name, size, quickHash, type?}` → `{status: 'duplicate', duplicateOf: {videoId, title}}`, or
    the upload `{id, name, size, offset, status: 'uploading', chunkSize}`. An unfinished upload with the same size
    and fingerprint is returned again instead of a new one. `chunkSize` (8 MiB) is the size the page sends per chunk.
  - `PHN-2.21` `PATCH /api/uploads/:id`, body `application/offset+octet-stream` (at most 16 MiB), header `Upload-Offset`. The
    chunk is stored only when it arrived whole, so the stored size is always a chunk boundary.
    - `PHN-2.22` Offset different from the stored size → 409 `{error: 'offset_mismatch', offset}`.
    - `PHN-2.23` Chunk past the declared size → 400. Another chunk for the same upload still being written → 409
      `{error: 'busy', offset}`.
    - `PHN-2.24` Otherwise 200 with the upload. The last chunk imports the file and returns `status: 'imported'` with `videoId`,
      or `status: 'duplicate'` with `duplicateOf`.
  - `PHN-2.25` `GET /api/uploads/:id` → the upload (also after it finished). `DELETE /api/uploads/:id` → cancels it.
  - `PHN-2.26` Unknown or expired upload → 404.

### PHN-3 — Touch controls

- `PHN-3.1` **Large player controls** on touch screens (`pointer: coarse`): every player button and the speed menu
  are at least 44 × 44 px, and every other button and menu is at least 44 px tall (on touch screens the app draws
  menus itself, because Safari draws its own at a fixed small height);
- `PHN-3.2` the timeline is at least 32 px tall and can be dragged with a finger to seek (no page scroll while
  dragging).
- `PHN-3.3` There are also Slower and Faster buttons next to the speed menu.
- `PHN-3.4` **Press and hold a thumbnail** (library, New view, offline list): after 400 ms without moving more than
  10 px, its preview plays muted and looping until the finger lifts.
- `PHN-3.5` Lifting after a hold doesn't open the video; a short tap opens it as before.
- `PHN-3.6` Moving the finger (scrolling) cancels the hold.
- `PHN-3.7` The phone's own long-press menu and image dragging don't appear on cards.
- `PHN-3.8` With a mouse, hovering still plays the preview (THM-2).
- `PHN-3.9` **Every practice tool works by touch:** play and pause (button, or tap the video), −5 s / +5 s, frame step, speed,
  mirror, set A and B, loop on and off, saved loops, markers (add at the current time, jump by tapping a marker in the
  list), and full screen.
- `PHN-3.10` **Full screen on iPhone:** iPhone Safari can't put a page element in full screen, so there the Full screen button
  makes the player fill the window instead. Mirror, the loop and the controls keep working, and "Exit full screen"
  (or the Escape key) returns. Browsers that support element full screen keep using it.
- `PHN-3.11` The practice list can be reordered by touch with its ↑, ↓ and Move to top buttons.
- `PHN-3.12` The screens used on the phone (Library, New, Practice, a video, Upload, Offline, Settings) fit 360 px wide without
  scrolling sideways.
