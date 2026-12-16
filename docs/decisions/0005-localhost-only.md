# 0005 — Localhost-only access, no password (phase 1)

- **Status:** accepted · 2026-12-16 (MAC-2)

## Decision

- The server listens on `127.0.0.1` only. Other devices on the Wi-Fi cannot connect.
- Every request must carry a `Host` header of `localhost`, `127.0.0.1` or `[::1]` (with any port); anything else
  gets 403. This blocks DNS-rebinding attacks from web pages.
- Requests that change data (`POST`, `PUT`, `PATCH`, `DELETE`) must come from the app's own origin: a cross-site
  `Origin` header or `Sec-Fetch-Site: cross-site` gets 403. This stops other websites open in the browser from
  driving the API, since there is no password.
- No authentication in phase 1.

## Phase 3

Tailscale (`tailscale serve`) will proxy HTTPS to `127.0.0.1`. The allowed hosts list then gains the
`*.ts.net` name from config; nothing else changes.
