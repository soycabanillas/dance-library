# Spec — Phones (PHN)

Phase 3. Decisions: ADR 0010 (phone access through Tailscale), ADR 0011 (resumable uploads).

Words used below:

- **Phone address:** the Mac's Tailscale name, such as `mac.tail1234.ts.net`. Phones open `https://<phone address>`.
- **Local request:** a request whose `Host` is `localhost`, `127.0.0.1` or `[::1]` (any port), as in phases 1 and 2.
- **Touch screen:** a browser whose main pointer is coarse (CSS `pointer: coarse`).

### PHN-1 — Access through Tailscale

- **Your steps, once** (README › Phones): install Tailscale on the Mac and both phones and sign in with one account;
  turn on MagicDNS and HTTPS certificates in the Tailscale admin console; on the Mac run
  `tailscale serve --bg 4747` (HTTPS on port 443, forwarded to `http://127.0.0.1:4747`, kept after restarts).
  `tailscale serve reset` undoes it.
- The server keeps listening on `127.0.0.1` only. `tailscale serve` receives HTTPS on the phone address from devices
  in your tailnet and forwards it to `127.0.0.1:4747`.
- **Phone access switch** (Settings › Phones), **off** by default:
  - "Find my Tailscale address" runs `tailscale status --json` on the Mac and fills in the phone address and your
    Tailscale account (login name). You can also type the address yourself; the account is then left empty.
  - "Turn on phone access" saves the address and account. "Turn off" keeps them for next time.
  - These settings can only be changed from the Mac: a request that isn't local gets 403.
  - The panel shows the address to open on the phones, and whether `tailscale serve` forwards to this app's port
    (from `tailscale serve status --json`), or "Tailscale isn't installed on this Mac" when the CLI isn't found.
  - The CLI is looked for on `PATH`, in `/usr/local/bin`, `/opt/homebrew/bin` and
    `/Applications/Tailscale.app/Contents/MacOS/Tailscale`. Its JSON is read defensively: missing fields mean
    "not found", never a crash.
- **Who gets in:**
  - Local requests: as before (ADR 0005).
  - Requests whose `Host` is the phone address (any letter case, with or without `:443`), only while phone access is
    on. They must carry `Tailscale-User-Login`, which `tailscale serve` sets for your tailnet's users and removes
    when a client sends it. If an account is saved, the login must match it (letter case ignored). This refuses Funnel
    (public internet) traffic, tagged devices, and devices shared with someone else's account.
  - Any other `Host` gets 403, as before. Refused requests say "Only your own devices can use Dance Library".
- **Cross-site protection:** requests that change data (`POST`, `PUT`, `PATCH`, `DELETE`) are refused with 403 when
  `Sec-Fetch-Site` is `cross-site`, when `Origin` is `null`, or when `Origin` is anything but a local origin (any port)
  or exactly `https://<phone address>` while phone access is on. Reads are not checked, as before.
- **No password and no sign-in screen.** Tailscale decides which devices are yours.
- Away from home it works whenever the Mac is on and awake and both devices are connected to Tailscale.

### PHN-2 — Phone upload

- **Upload page** (menu › Upload) in any browser. "Choose videos" opens the phone's picker
  (`<input type="file" accept="video/*" multiple>`); on the Mac it opens a file dialog.
- Each file shows its name, size, a progress bar with percent and MB sent, and a status:
  - Checking · Waiting · Uploading · Reconnecting… · Processing on the Mac · Added (link to the video)
  - **Already in library** (link to the video): "It's safe to delete it from your phone."
  - Failed (the reason) with **Retry**; Cancel while it's waiting or uploading.
- There's also an overall line: files done of total and bytes sent of total.
- Files upload **one at a time** in **8 MiB chunks** (the size the Mac asks for). Uploads keep going while you look
  at other pages of the app; the list stays until the page is reloaded. While uploading, the page asks the browser to keep the screen
  on (Screen Wake Lock, where supported) and says "Keep this page open until the upload finishes."
- **Resume:**
  - After a failed chunk (dropped Wi-Fi, the Mac unreachable, the phone locked), the page asks the Mac how much it
    has and continues from there. It retries after 1, 2, 4, 8, 16 and then every 30 seconds, as long as the page is
    open, showing "Reconnecting…". At most the one chunk in flight is sent again.
  - After the page was closed or reloaded, choosing the same file again continues it: the Mac matches it by size and
    quick fingerprint.
- **Duplicate warning (ADD-7):**
  - Before uploading, the page computes a **quick fingerprint**: SHA-256 of the file size, its first MiB and its last
    MiB (or of the whole file when it's 2 MiB or less). If an Inbox file or upload with the same fingerprint and size
    was imported before, nothing is uploaded and the file shows **Already in library**.
  - After the upload, the Mac computes the full SHA-256, like the Inbox. A match is recorded as a duplicate original,
    as for the Inbox, and the file shows **Already in library**.
  - Inbox files imported from now on also get a quick fingerprint. When the app starts, it computes the fingerprint
    of older originals that are still in `Originals/`. Originals that were already removed only match by full hash
    after an upload.
- **Import:** a finished upload is imported exactly like an Inbox file: it goes to `Originals/` (kept until "Confirm
  & remove originals", ADD-6), the video is shrunk (SHR), and it shows up in the New view (ADD-8). Its title is the
  file name without the extension.
- **Limits:**
  - At most 20 GB per file.
  - The name must have a video extension from the Inbox list. A name without one gets an extension from the file's
    type (`video/quicktime` → `.mov`, `video/mp4` → `.mp4`, others → `.mp4`).
  - The Mac refuses an upload when the library's disk has less free space than the file plus 2 GB: "Not enough space
    on the Mac".
- **Unfinished uploads** are deleted after 7 days without progress. Cancel deletes the partial file right away.
- **Protocol** (ADR 0011), JSON unless said otherwise:
  - `POST /api/uploads` `{name, size, quickHash, type?}` → `{status: 'duplicate', duplicateOf: {videoId, title}}`, or
    the upload `{id, name, size, offset, status: 'uploading', chunkSize}`. An unfinished upload with the same size
    and fingerprint is returned again instead of a new one. `chunkSize` (8 MiB) is the size the page sends per chunk.
  - `PATCH /api/uploads/:id`, body `application/offset+octet-stream` (at most 16 MiB), header `Upload-Offset`. The
    chunk is stored only when it arrived whole, so the stored size is always a chunk boundary.
    - Offset different from the stored size → 409 `{error: 'offset_mismatch', offset}`.
    - Chunk past the declared size → 400. Another chunk for the same upload still being written → 409
      `{error: 'busy', offset}`.
    - Otherwise 200 with the upload. The last chunk imports the file and returns `status: 'imported'` with `videoId`,
      or `status: 'duplicate'` with `duplicateOf`.
  - `GET /api/uploads/:id` → the upload (also after it finished). `DELETE /api/uploads/:id` → cancels it.
  - Unknown or expired upload → 404.

### PHN-3 — Touch controls

- **Large player controls** on touch screens (`pointer: coarse`): every player button and the speed menu are at
  least 44 × 44 px, and every other button and menu is at least 44 px tall (on touch screens the app draws menus
  itself, because Safari draws its own at a fixed small height); the
  timeline is at least 32 px tall and can be dragged with a finger to seek (no page scroll while dragging). There are
  also Slower and Faster buttons next to the speed menu.
- **Press and hold a thumbnail** (library, New view, offline list): after 400 ms without moving more than 10 px, its
  preview plays muted and looping until the finger lifts. Lifting after a hold doesn't open the video; a short tap
  opens it as before. Moving the finger (scrolling) cancels the hold. The phone's own long-press menu and image
  dragging don't appear on cards. With a mouse, hovering still plays the preview (THM-2).
- **Every practice tool works by touch:** play and pause (button, or tap the video), −5 s / +5 s, frame step, speed,
  mirror, set A and B, loop on and off, saved loops, markers (add at the current time, jump by tapping a marker in the
  list), and full screen.
- **Full screen on iPhone:** iPhone Safari can't put a page element in full screen, so there the Full screen button
  makes the player fill the window instead. Mirror, the loop and the controls keep working, and "Exit full screen"
  (or the Escape key) returns. Browsers that support element full screen keep using it.
- The practice list can be reordered by touch with its ↑, ↓ and Move to top buttons.
- The screens used on the phone (Library, New, Practice, a video, Upload, Offline, Settings) fit 360 px wide without
  scrolling sideways.
