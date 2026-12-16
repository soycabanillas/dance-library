# 0009 — Instagram collection names synced by a Claude Code skill, not by the app

- **Status:** accepted · 2026-12-16 (COL-12). The skill was renamed `dl-sync-instagram-collections` in 1.1.0, when every
  project skill got the `dl-` prefix (`docs/process.md`); the old name is kept below as written.

## Context

The app can't read the names of your Instagram saved collections. Instagram's old endpoint for them
(`/api/v1/collections/list/`) answers 404, and gallery-dl has no extractor for them (ADR 0008). So COL-3 has you paste
each collection's link once.

You want a sync you can run again whenever you like, and ideally a "Sync my collections" button in the app. The app
can't drive Claude in Chrome. A button would therefore mean that the **server** fetches the list itself, with the
sign-in it already reads from Chrome (ADR 0006).

## What the Saved page uses

This was looked at on 2026-12-16 in your Chrome, read only, by loading the Saved page twice and scrolling it once.

- `instagram.com/<you>/saved/` is rendered by Instagram's web app (its components are named
  `PolarisProfileSavedTab…`). The first collections come inside the page, as the web app's own route data.
- More collections load as you scroll, through `POST /api/graphql` and `POST /graphql/query`. These are persisted
  GraphQL queries, named by a `doc_id` that's built into the web app's JavaScript. There is no REST endpoint.
- The grid is virtualised: only the collections on screen are in the page at a time. A reader has to collect them
  while it scrolls.
- Each collection is a link `/<you>/saved/<slug>/<id>/` with its name as the link text. This is the same link that
  pasting accepts (COL-3).

## Options

1. **A button: the server loads the Saved page** with the sign-in and parses the route data embedded in the HTML.
2. **A button: the server calls the GraphQL query** with a `doc_id` copied from the web app.
3. **A button: a download tool lists the names.** Neither gallery-dl 1.32.22 nor yt-dlp can (ADR 0008).
4. **A Claude Code skill** reads the rendered page in your real Chrome with Claude in Chrome. It then sends the names
   and links to a new app endpoint that adds or updates collections by Instagram ID (**chosen**).

## Weighing

- **Feasibility.** Options 1 and 2 are possible, but only through Instagram's internals:
  - The `doc_id` changes when Instagram ships a new web build.
  - The requests need tokens that the web app reads from the page (`lsd`/`fb_dtsg`, `x-ig-app-id`, CSRF).
  - The embedded route data is a private format.
  - Nobody upstream keeps this working for us, unlike gallery-dl's extractors.
- **Risk to your account.**
  - One request per sync is little traffic. But a server request without the web app's JavaScript and tokens looks
    less like you than a page load in your browser, so it's more likely to be flagged.
  - The COL-10 stop would only act after a challenge had already happened.
  - The skill loads the pages you'd load yourself, in your own browser, slowly, and stops at the first challenge
    without retrying.
- **Maintenance.**
  - Options 1 and 2 add a parser for a private format, plus fixtures and a live test. Any Instagram web release can
    break them, often silently.
  - The skill depends only on the collection link format, which COL-3 already depends on, and on a short collector
    script. When the page layout changes, Claude can adapt while it runs, and the endpoint stays the same.
- **Cost of the skill.** It needs Claude Code and Claude in Chrome, and you start it from Claude Code, not from a
  button.

## Decision

- **No in-app button for now.** The project skill `sync-instagram-collections` reads the list.
- `POST /api/collections/instagram-sync` (COL-12) applies it. It:
  - adds new collections;
  - renames by Instagram ID;
  - marks the ones missing from a complete list as gone, without deleting anything;
  - keeps items, choices and visits.
- The endpoint is the stable contract. Any future reader can feed it: a button, or a tool that learns to list
  collection names.
- **Synced collections aren't listed when they're added.** Each one is listed the first time you open it (COL-9), so
  a sync makes no Instagram request from the app.

## Revisit when

- gallery-dl or yt-dlp gains an extractor for collection names. A button would then be a small job that runs the
  tool, with the COL-10 pacing and stop, and posts to the same endpoint.

## Consequences

- To sync, you run `/sync-instagram-collections` in Claude Code, in this project, with Chrome open and signed in to
  Instagram.
- The collector script (`.claude/skills/sync-instagram-collections/collect-saved.js`) is tested against a sanitized
  page that copies the Saved page's link structure and its virtualised grid. When Instagram changes the page, that
  test and the script change together.
- Removing an Instagram saved collection now hides it, even one that was pasted (COL-3), so a sync doesn't bring back
  one you removed.
