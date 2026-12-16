# 0010 — Phone access through `tailscale serve`, checked by host and Tailscale identity

- **Status:** accepted · 2026-12-16 (PHN-1). Extends ADR 0005.

## Context

Phones need to reach the app, at home and away, and phone browsers only allow a service worker and offline storage
on HTTPS (or `localhost`). You chose Tailscale: free for your own devices, no port opened on the router, and
`tailscale serve` gives the Mac a private `https://<mac>.<tailnet>.ts.net` address with a real certificate.

What Tailscale's documentation says (read 2026-12-16, kb/1312/serve, kb/1242/tailscale-serve, kb/1223/funnel):

- `tailscale serve --bg <port>` proxies HTTPS on port 443 to `http://127.0.0.1:<port>` and keeps doing so after a
  restart. Only `http://127.0.0.1` targets are allowed for proxies. `tailscale serve reset` removes it.
- Serve adds `Tailscale-User-Login`, `Tailscale-User-Name` and `Tailscale-User-Profile-Pic` for requests from your
  tailnet's users. They are not set for tagged devices or for Funnel (public internet) traffic, and Serve removes
  these headers when a client sends them, "to avoid header spoofing". Devices shared with another account get that
  account's login.
- Serve needs HTTPS certificates turned on for the tailnet (and MagicDNS for the name). Turning HTTPS on publishes the
  machine name in the public Certificate Transparency logs.
- The docs don't say which `Host` the backend sees. The checks below work either way.

## Decision

- **The server keeps listening on `127.0.0.1` only.** Only processes on the Mac, including `tailscale serve`, can
  connect.
- **Phone access is a switch on the Mac** (Settings › Phones), off by default. It stores the phone address and,
  when found, your Tailscale login. Only local requests can change it.
- **Allowed hosts** are the local names (ADR 0005) plus, while the switch is on, exactly the saved phone address.
  A wildcard like `*.ts.net` is not accepted: anyone can get a `ts.net` name.
- **Requests for the phone address must carry `Tailscale-User-Login`,** and it must equal the saved login when there
  is one. This is the identity check:
  - It refuses Funnel traffic. If `tailscale funnel` is ever turned on for this port by mistake, the app stays closed
    to the internet.
  - It refuses devices shared with other people and tagged devices.
  - A process on the Mac could forge the header, but such a process can already use `127.0.0.1` directly, so the
    check doesn't need to defend against it.
- **Cross-site protection** (ADR 0005) now accepts the origin `https://<phone address>` while the switch is on. Other
  `ts.net` origins are refused: a page served by someone else's Funnel must not drive the API from your phone's
  browser.
- **No password.** Tailscale decides which devices are in your tailnet.
- **Detection** runs the Tailscale CLI through an adapter (`TailscaleCli`, faked in tests): `tailscale status --json`
  for `Self.DNSName` and the login of `Self.UserID` in `User`, and `tailscale serve status --json` to show whether
  Serve forwards to this app's port. The JSON format is marked "subject to change", so the parser is defensive and the
  address can always be typed instead.

## Consequences

- One more setup step for you after `tailscale serve`: press "Find my Tailscale address", then "Turn on phone access"
  in Settings on the Mac.
- If you rename the Mac in Tailscale, phones get 403 until you find the address again.
- If Tailscale ever stops sending the identity header, phones get 403. The fix is in one function
  (`checkPhoneAccess`), and the error message names the missing header in the log.
