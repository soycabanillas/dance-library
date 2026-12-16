# Spec — Home screen and offline (OFF)

Phase 3. Decision: ADR 0012 (offline copies with a service worker and Cache Storage).

Words used below:

- **This device:** one browser, or one home-screen app, on one phone. On iPhone the home-screen app keeps its storage
  apart from Safari, so each has its own offline copies.
- **Offline copy:** a video's file, thumbnail and preview, plus its details as of the last sync (title, notes, song,
  recorded date, length, categories, tags, markers, saved loops and practice position), stored on this device.
- **Offline:** the Mac can't be reached. That covers no network, Wi-Fi without internet, Tailscale turned off, and the
  Mac asleep or off.

### OFF-1 — Install on the home screen

- The app has a web app manifest (`/manifest.webmanifest`): name "Dance Library", short name "Dance", start URL and
  scope `/`, `display: standalone`, the app's colours, and PNG icons of 192 and 512 px (also as maskable).
  `index.html` links it and has a 180 px PNG `apple-touch-icon` and the iOS web-app meta tags.
- A service worker (`/sw.js`, scope `/`) is registered by production builds. On install it stores the app's own files
  (the "shell"), so the app opens without a connection. Development (`npm run dev`) doesn't register it.
- The Offline page explains how to install: iPhone, Share (in Safari's ⋯ menu on iOS 26) › Add to Home Screen (under
  View More); Android, ⋮ › Install app. When the browser offers its own install prompt (Chrome's
  `beforeinstallprompt`), the page shows an Install button. Opened from the home screen, the page doesn't show them.
- Installing needs HTTPS (the phone address) or `localhost`.
- After the Mac's app is updated, a phone gets the new version the next time it opens the app while connected.
  Old shell files are deleted then. Offline copies are kept.
- A file of the app that the Mac doesn't have (a path with a file extension, such as `/assets/index-abc.js` while
  the app is being rebuilt) gets **404**, never the app's page. Otherwise a phone updating at that moment could store
  the page in place of the app's code and open blank until the next update. Other paths still get the app's page.

### OFF-2 — Keep offline

- **"Keep offline"** switch on the video page, and **Keep offline** / **Don't keep offline** for a selection in the
  library's bulk bar. The marks are saved on the Mac (`videos.keep_offline`), so every phone keeps the same videos,
  and you can set them from the Mac too.
- Only downloaded videos can be kept offline. Linked videos show the switch turned off and disabled, with "Only
  downloaded videos can be kept offline". A marked video that isn't ready yet is kept once it's ready.
- **Automatic:** the first N videos of the practice list are kept offline too. N is set in Settings › Offline: default
  10, 0 turns it off, at most 100. A video leaves the automatic set when it drops below N.
- `GET /api/offline` lists what devices should keep: every ready, downloaded, non-trashed video that is marked or in
  the top N, with the reason (marked, practice or both), its size and its media URLs, plus N.
- **Per device:** the Offline page has a "Keep offline copies on this device" switch. It's on by default when the app
  is opened at the phone address (any address other than `localhost`, `127.0.0.1` or `[::1]`), and off on the Mac.
  While it's off, this device stores no copies. Turning it off removes this device's copies.
- Cards show an **Offline** badge when this device has a copy of the video.

### OFF-3 — Browse and practice offline

- The app notices it's offline when a request to the Mac fails or takes longer than 6 seconds. It then shows the
  banner "Offline: showing the videos kept on this device". It checks again every 15 seconds and when the network
  comes back, and the banner goes away when the Mac answers. The page then loads again from the Mac (the full
  library, not the offline list), without a reload.
- Offline, the app opens from the home screen or from the phone address in the browser, in the language last used
  (the page keeps the last settings it got).
- Offline, Library, New and Practice show the **offline videos**: thumbnail, title, length and practice position,
  sorted by practice position and then by title, with a search box over titles.
- A video page offline shows the details as of the last sync and plays the video with **every practice tool**:
  mirror, speed, frame step, A/B loop, saved loops, jumping to markers, and full screen. Press-and-hold previews work
  on the offline list.
- **Editing needs a connection** (default 8): offline, the buttons and forms that change data are disabled and say
  "Needs a connection to the Mac". The A/B loop can still be set; it just can't be saved.
- A video without an offline copy shows "Not available offline".
- The service worker answers requests for stored videos and previews from storage. A `Range` request gets
  `206 Partial Content` with `Content-Range`, `Content-Length` and `Accept-Ranges: bytes` (Safari needs this to play
  and seek). A range that can't be satisfied gets `416` with `Content-Range: bytes */<size>`. A request without
  `Range` gets the whole file with `200`.

### OFF-4 — Offline copies update when connected

- This device syncs when the app opens while connected, when the connection comes back, after a Keep offline change
  made on this device, and every 10 minutes while the app is open. A sync:
  - asks the Mac for the list (`GET /api/offline`);
  - downloads the missing videos one at a time, showing progress on the Offline page and a small indicator in the
    header;
  - downloads again a video whose file changed (its URL changes);
  - refreshes every kept video's details, thumbnail and preview;
  - removes copies that are no longer in the list.
- A copy only counts as offline once everything it needs is stored. A download that fails or is cut off leaves no
  partial copy and is tried again at the next sync.
- If the phone's storage is full, the sync stops and says "The phone is out of space for offline copies".
- Only one sync runs at a time.

### OFF-5 — Storage used, and removing copies

- The Offline page shows the number of offline videos and the space they use, and the browser's estimate of storage
  used and available (`navigator.storage.estimate()`, when the browser offers it).
- When this device starts keeping copies, the app asks for **persistent storage** (`navigator.storage.persist()`).
  The page shows the answer: "Protected from automatic cleanup" or "The phone may remove offline copies when it's
  short on space".
- Each offline video has **Remove**:
  - for a marked video, it turns Keep offline off on the Mac and deletes the copy (needs a connection);
  - for a video kept because of the practice list, it says so and points to the N setting;
  - for a video that's both, it turns Keep offline off on the Mac; the copy stays while it's in the top N.
- **Remove all from this device** deletes every copy and turns off "Keep offline copies on this device". It works
  offline too.
