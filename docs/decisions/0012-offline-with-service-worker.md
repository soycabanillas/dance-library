# 0012 — Offline copies in Cache Storage, served by a service worker with Range support

- **Status:** accepted · 2026-12-16 (OFF-1 … OFF-5)

## Context

The phones should play and practice with chosen videos without reaching the Mac (at the studio, on a plane, or when
the Mac sleeps). Phase 3 uses an installable web app, not native apps (requirements § 7). A typical video is 10 MB per
minute at 720p, so the top 10 of the practice list is a few hundred MB.

## Options

- **Cache Storage + service worker:** standard on iOS Safari and Android Chrome, readable from the page and the worker,
  stores `Response`s with their headers.
- **IndexedDB blobs:** works, but Safari has had long-standing bugs with large blobs in IndexedDB, and the worker would
  still have to build responses.
- **Origin Private File System:** good for big files, but writing from the page (`createWritable`) and reading from a
  service worker aren't available everywhere we need yet.

## Decision

- **Cache Storage.** The app's shell (index.html, built assets, icons, manifest) goes in a cache named after the build,
  `dl-shell-<hash>`. Offline copies go in `dl-offline-v1`: `video.mp4`, `thumb.jpg` and `preview.mp4` under their
  versioned media URLs, and the video's details under `/api/videos/<id>`.
- **The page runs the sync**, not the worker: it fetches `GET /api/offline`, compares it with what's stored (a pure
  function, `planOfflineSync`, unit-tested), downloads one video at a time, and counts bytes as they arrive for the
  progress bar. A copy is complete when all of its entries are stored; a `meta` entry (`/offline-copies/<id>`, not a
  real route) is written last, and only videos with a `meta` entry count as offline. A download that
  fails deletes what it had stored. Closing the app gives it no chance to: a sync deletes the files that no copy names
  once they are a day old (since 1.14.2). Younger ones may belong to a download in another tab, which the page can't see.
  When nothing arrives for some seconds, the page asks `/api/health`, and cancels the request after four such checks in
  a row without an answer, 24 to 54 seconds (OFF-4.18, since 1.14.4): a short gap in the connection costs no download.
  While the Mac answers, a slow download has no time limit.
- **The worker serves stored media with Range support.** Safari's video element sends `Range` requests and needs
  `206` answers with `Content-Range`. The worker reads the stored response as a `Blob` and answers with a slice of it
  (`parseRange`, a pure function, unit-tested: `bytes=a-b`, `bytes=a-`, `bytes=-n`; past the end → 416; malformed or
  several ranges → the whole file, as servers may ignore Range). Blobs from Cache Storage are backed by files, so
  slicing doesn't load the whole video into memory. Every media request is looked up in storage, and one that isn't
  stored goes to the network unchanged. (A first version kept the list of stored URLs in the worker's memory, updated
  by a message from the page; on the iOS Simulator the list went stale after the worker updated, and stored videos
  didn't play offline.)
- **Network-first with a timeout for quick reads**, then storage: reads that are always quick on the Mac
  (`/api/health`, `/api/settings`, `/api/videos`, `/api/videos/<id>`, `/api/practice`, `/api/categories`, `/api/tags`,
  `/api/offline`) give up after 6 seconds. A stored video's details (`GET /api/videos/<id>`) are then answered from
  its copy; the other reads get `503 {error: 'offline'}`. Both carry the header `X-DL-Offline: 1`, so the page knows
  it's offline. Other requests go to the network untouched (slow ones on the Mac, like Diagnostics, keep working),
  and the page itself checks `/api/health` when any request takes longer than 6 seconds. Requests that change data
  are never answered from storage. An answer 502 counts as no answer, in the worker and in the page (OFF-3.16, since
  1.14.0): the app never sends one, it's what `tailscale serve` answers while the app isn't running. The page keeps the last settings in `localStorage`, so it opens offline in your
  language.
- **Marks live on the Mac** (`videos.keep_offline`), so both phones and the Mac agree. Whether a device keeps copies
  at all is a per-device switch in `localStorage`: on for the phone address, off on `localhost`, so the Mac's browser
  doesn't copy the library into itself.
- **Persistent storage** is requested with `navigator.storage.persist()` each time the app opens on a device that keeps
  copies, until the browser grants it, and when the device switch is turned on (OFF-5.2, since 1.13.0).
- No new dependency: the worker is a small TypeScript file built by Vite as a second entry (`/sw.js`), with the list of
  shell files injected at build time.

## Consequences

- iPhone may remove a site's storage when it's short on space or after weeks without use, unless storage is
  persistent; removing the home-screen icon deletes its copies (requirements § 9).
- The offline video list comes from storage, not from the server's search, so offline search is by title only.
- Checked in Playwright WebKit and Chrome with `setOffline(true)`, and in the iOS Simulator's Safari against a temp
  instance by stopping the server. Not checked on your real phones until you follow the manual checklist.
- Playwright can't intercept requests a service worker handles, so E2E blocks the worker by default and only the
  offline suite turns it on.
