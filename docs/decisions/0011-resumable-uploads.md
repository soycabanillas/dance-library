# 0011 — Resumable phone uploads with our own small chunk protocol

- **Status:** accepted · 2026-12-16 (PHN-2)

## Context

4K phone videos can be several GB. Phone Wi-Fi drops, phones lock their screen, and iPhone Safari stops a page's
network requests when it goes to the background. An upload must continue where it stopped, and the duplicate warning
(ADD-7) should come before uploading gigabytes.

## Options

1. **tus** (tus.io) with `tus-js-client` and a server library. Proven protocol, but two new dependencies, a server
   middleware that doesn't fit Fastify's routes and checks, and more protocol than we need (extensions, metadata
   encoding, creation-with-upload).
2. **One request per file** with `Range`-style resume. A dropped request leaves a partial body that the server must
   accept byte by byte, and phones give no progress events for `fetch` uploads.
3. **Our own chunk protocol in the spirit of tus:** create, then `PATCH` chunks with `Upload-Offset`, ask for the
   offset after a failure.

## Decision

Option 3, with no new dependency.

- `POST /api/uploads` creates an upload (or returns the unfinished one with the same size and quick fingerprint) and
  checks duplicates first. `PATCH /api/uploads/:id` appends one chunk at `Upload-Offset`. `GET` returns the offset.
  The full contract is in `docs/specs/phones.md` (PHN-2).
- **Chunks of 8 MiB, stored whole or not at all.** The Mac says the chunk size in each answer (`chunkSize`), so it
  can change without updating phones that still have the old page open (the e2e server uses 64 KiB). The server reads a chunk into memory (at most 16 MiB), then
  appends it to `.work/uploads/<id>.part`. A request cut off mid-chunk stores nothing, so the stored size is always
  the offset and nothing has to be repaired.
- **The client uses `XMLHttpRequest` per chunk** for upload progress events (`fetch` has none in Safari). After any
  failure it reads the offset with `GET` and continues, with backoff (1, 2, 4, 8, 16, then 30 s). A 409 already
  carries the offset. Refusals (400, 404 after one re-create, 413, 507) end the file as Failed with the reason; no
  answer, 408, 429, 500 and 502–504 are retried. A chunk with no upload progress for 45 s is cancelled and retried.
- **Offsets are checked strictly** (409 with the stored offset), and one chunk per upload is written at a time (409
  busy), so a retry racing an old request can't corrupt the file.
- **Quick fingerprint before uploading:** SHA-256 of the size, the first MiB and the last MiB. Web Crypto can't hash a
  file incrementally, and reading gigabytes on a phone to hash them would take long and use memory. The full SHA-256
  is still computed on the Mac when the upload finishes, so ADD-7's content-hash rule stays the authority. The
  fingerprint is stored on `originals.quick_hash` for every new import, and filled in at startup for originals still
  in `Originals/`.
- **Import goes through the Inbox code** (`inbox.importFile`): same originals table, duplicate record, transcode job
  and New view.
- Unfinished uploads expire after 7 days without progress.

## Consequences

- If iOS converts a video while picking it (the picker can hand Safari a converted copy), its bytes differ from a copy
  that reached the Inbox by AirDrop, so neither hash finds it. Uploading the same phone video twice is still found.
- The upload page must stay open (with the screen on) for the upload to make progress; it continues when you come
  back to it.
