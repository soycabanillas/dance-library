# Spec — Home screen and offline (OFF)

<!-- criteria -->

Phase 3. Decision: ADR 0012 (offline copies with a service worker and Cache Storage).

Words used below:

- **This device:** one browser, or one home-screen app, on one phone. On iPhone the home-screen app keeps its storage
  apart from Safari, so each has its own offline copies.
- **Offline copy:** a video's file, thumbnail and preview, plus its details as of the last sync (title, notes, song,
  recorded date, length, categories, tags, markers, saved loops and practice position), stored on this device.
- **Offline:** the Mac can't be reached. That covers no network, Wi-Fi without internet, Tailscale turned off, the Mac
  asleep or off, and the Mac's app not running.

### OFF-1 — Install on the home screen

- `OFF-1.1` The app has a web app manifest (`/manifest.webmanifest`): name "Dance Library", short name "Dance", start
  URL and scope `/`, `display: standalone`, the app's colours, and PNG icons of 192 and 512 px (also as maskable).
- `OFF-1.2` `index.html` links it and has a 180 px PNG `apple-touch-icon` and the iOS web-app meta tags.
- `OFF-1.3` A service worker (`/sw.js`, scope `/`) is registered by production builds.
- `OFF-1.4` On install it stores the app's own files (the "shell"), so the app opens without a connection.
- `OFF-1.5` Development (`npm run dev`) doesn't register it.
- `OFF-1.6` The Offline page explains how to install: iPhone, Share (in Safari's ⋯ menu on iOS 26) › Add to Home
  Screen (under View More); Android, ⋮ › Install app.
- `OFF-1.7` When the browser offers its own install prompt (Chrome's `beforeinstallprompt`), the page shows an Install
  button.
- `OFF-1.8` Opened from the home screen, the page doesn't show them.
- `OFF-1.9` Installing needs HTTPS (the phone address) or `localhost`.
- `OFF-1.10` After the Mac's app is updated, a phone gets the new version the next time it opens the app while
  connected.
- `OFF-1.11` Old shell files are deleted then.
- `OFF-1.12` Offline copies are kept.
- `OFF-1.13` A file of the app that the Mac doesn't have (a path with a file extension, such as `/assets/index-abc.js`
  while the app is being rebuilt) gets **404**, never the app's page. Otherwise a phone updating at that moment could
  store the page in place of the app's code and open blank until the next update.
- `OFF-1.14` Other paths still get the app's page.

### OFF-2 — Keep offline

- `OFF-2.1` **"Keep offline"** switch on the video page, and **Keep offline** / **Don't keep offline** for a selection
  in the library's bulk bar.
- `OFF-2.2` The marks are saved on the Mac (`videos.keep_offline`), so every phone keeps the same videos, and you can
  set them from the Mac too.
- `OFF-2.3` Only downloaded videos can be kept offline.
- `OFF-2.4` Linked videos show the switch turned off and disabled, with "Only downloaded videos can be kept offline".
- `OFF-2.5` A marked video that isn't ready yet is kept once it's ready.
- `OFF-2.6` **Automatic:** the first N videos of the practice list are kept offline too.
- `OFF-2.7` N is set in Settings › Offline: default 10, 0 turns it off, at most 100.
- `OFF-2.8` A video leaves the automatic set when it drops below N.
- `OFF-2.9` `GET /api/offline` lists what devices should keep: every ready, downloaded, non-trashed video that is
  marked or in the top N, with the reason (marked, practice or both), its size and its media URLs, plus N. It also
  names (`waiting`, with their reason and practice position) the downloaded, non-trashed videos that are marked or in
  the top N and have no file to give right now: the file is missing, in error, or being downloaded or shrunk. And it
  names (`unwanted`, their IDs) the videos this library knows and devices shouldn't keep: in the trash or deleted for
  good, neither marked nor in the top N, or made a link only (but see OFF-4.15).
- `OFF-2.10` **Per device:** the Offline page has a "Keep offline copies on this device" switch.
- `OFF-2.11` It's on by default when the app is opened at the phone address (any address other than `localhost`,
  `127.0.0.1` or `[::1]`), and off on the Mac.
- `OFF-2.12` While it's off, this device stores no copies.
- `OFF-2.13` Turning it off removes this device's copies.
- `OFF-2.14` Cards show an **Offline** badge when this device has a copy of the video.

### OFF-3 — Browse and practice offline

- `OFF-3.1` The app notices it's offline when a request to the Mac fails or takes longer than 6 seconds.
- `OFF-3.2` It then shows the banner "Offline: showing the videos kept on this device".
- `OFF-3.3` It checks again every 15 seconds and when the network comes back, and the banner goes away when the Mac
  answers.
- `OFF-3.4` The page then loads again from the Mac (the full library, not the offline list), without a reload.
- `OFF-3.5` Offline, the app opens from the home screen or from the phone address in the browser, in the language last
  used (the page keeps the last settings it got).
- `OFF-3.6` Offline, Library, New and Practice show the **offline videos**: thumbnail, title, length and practice
  position, sorted by practice position and then by title, with a search box over titles.
- `OFF-3.7` A video page offline shows the details as of the last sync and plays the video with **every practice
  tool**: mirror, speed, frame step, A/B loop, saved loops, jumping to markers, and full screen.
- `OFF-3.8` Press-and-hold previews work on the offline list.
- `OFF-3.9` **Editing needs a connection** (default 8): offline, the buttons and forms that change data are disabled
  and say "Needs a connection to the Mac".
- `OFF-3.10` The A/B loop can still be set; it just can't be saved.
- `OFF-3.11` A video without an offline copy shows "Not available offline".
- `OFF-3.12` The service worker answers requests for stored videos and previews from storage.
- `OFF-3.13` A `Range` request gets `206 Partial Content` with `Content-Range`, `Content-Length` and
  `Accept-Ranges: bytes` (Safari needs this to play and seek).
- `OFF-3.14` A range that can't be satisfied gets `416` with `Content-Range: bytes */<size>`.
- `OFF-3.15` A request without `Range` gets the whole file with `200`.
- `OFF-3.16` When the phone address answers that the Mac's app isn't running (error 502), the phone treats it as
  offline: the stored app opens, with the offline banner and the offline videos.

### OFF-4 — Offline copies update when connected

- `OFF-4.1` This device syncs when the app opens while connected, when the connection comes back, after a Keep
  offline change made on this device, and every 10 minutes while the app is open. A sync:
  - `OFF-4.2` asks the Mac for the list (`GET /api/offline`);
  - `OFF-4.3` downloads the missing videos one at a time, showing progress on the Offline page and a small indicator
    in the header;
  - `OFF-4.4` downloads again a video whose file changed (its URL changes);
  - `OFF-4.5` refreshes every kept video's details, thumbnail and preview;
  - `OFF-4.6` removes the copies of the videos the list names as `unwanted`.
- `OFF-4.7` A copy only counts as offline once everything it needs is stored.
- `OFF-4.8` A download that fails or is cut off leaves no partial copy and is tried again at the next sync.
- `OFF-4.9` If the phone's storage is full, the sync stops and says "The phone is out of space for offline copies".
- `OFF-4.10` Only one sync runs at a time.
- `OFF-4.11` **Given** a copy on this device of a video that is still marked or in the top N, **when** the Mac has no
  file to give for it (a restore couldn't read it, BAK-4.16; its download or shrink failed; it's being downloaded or
  shrunk again), **then** a sync leaves the copy as it is: its file, thumbnail, preview and the details of the last
  sync before that. It still plays offline (OFF-3.7), and it's still in the offline list and in the space used
  (OFF-5.1). Only the copy's reason and practice position follow the Mac, so the Offline page says why it's kept
  now.
- `OFF-4.12` Once the Mac has a file for that video again, the next sync treats the copy like any other: it's
  downloaded again if the file changed (OFF-4.4), and its details are refreshed (OFF-4.5).
- `OFF-4.13` A sync removes a copy only when the video is in the trash or deleted for good, when it's neither marked
  nor in the top N any more, or when it was made a link only. Other than that, a copy only goes when I remove it on
  this device (OFF-2.13, OFF-5.4, OFF-5.8).
- `OFF-4.14` A copy of a video this Mac's library doesn't know (an empty library before a restore, or one restored
  from an older backup) stays until I remove it on this device.
- `OFF-4.15` A downloaded video whose file the Mac is missing is never `unwanted`: its copy stays also after I unmark
  it on the Mac, and also after it became a link while the library still knows that its file is missing, until I
  remove it on this device or the video is in the trash.
- `OFF-4.16` A finished copy shows in the Offline page's list, and its card gets the Offline badge (OFF-2.14), as soon
  as it's stored, while the sync goes on with the other videos.
- `OFF-4.17` A video that can't be downloaded or refreshed doesn't stop the others: the sync goes on with the next one,
  and at its end the Offline page says "Some offline copies couldn't be updated; they'll be tried again".
- `OFF-4.18` When the Mac stops answering during a sync, the sync stops there and the Offline page says "Couldn't
  update the offline copies; they'll be tried again". Details that this device answers from its own copy (OFF-3.7)
  don't count as an answer of the Mac.
- `OFF-4.19` A sync asked for while another one runs starts when that one ends, also when it ended with an error,
  unless the Mac no longer answers: then the next one starts when the connection comes back (OFF-4.1).
- Note: a phone still running the app of 1.6 removes such copies until it has updated (OFF-1.10), which takes one
  opening of the app while connected. And a phone whose Mac runs 1.6 again (after a rollback) removes them as 1.6 did.

### OFF-5 — Storage used, and removing copies

- `OFF-5.1` The Offline page shows the number of offline videos and the space they use, and the browser's estimate of
  storage used and available (`navigator.storage.estimate()`, when the browser offers it).
- `OFF-5.2` While this device keeps copies and they aren't protected yet, the app asks for **persistent storage**
  (`navigator.storage.persist()`) each time it opens, and when "Keep offline copies on this device" is turned on.
- `OFF-5.3` The page shows the answer: "Protected from automatic cleanup" or "The phone may remove offline copies when
  it's short on space".
- `OFF-5.4` Each offline video has **Remove**:
  - `OFF-5.5` for a marked video, it turns Keep offline off on the Mac and deletes the copy (needs a connection);
  - `OFF-5.6` for a video kept because of the practice list, it says so and points to the N setting;
  - `OFF-5.7` for a video that's both, it turns Keep offline off on the Mac; the copy stays while it's in the top N.
- `OFF-5.8` **Remove all from this device** deletes every copy and turns off "Keep offline copies on this device".
- `OFF-5.9` It works offline too.
- `OFF-5.10` Remove (OFF-5.4) decides from what the Mac says at that moment, not from the reason this device stored:
  it shows on every copy the Mac doesn't keep for the practice list alone, and on a copy of a video the Mac doesn't
  know or doesn't want kept it deletes the copy. Such a copy shows no reason on the page, only its size: the one it
  stored is no longer true. Offline the page can't ask the Mac, and shows the reason each copy stored at its last
  sync.
