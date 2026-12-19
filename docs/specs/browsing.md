# Spec — Browsing and search (BRW)

<!-- criteria -->

### BRW-1 — Grid

- `BRW-1.1` The library shows a grid of cards: thumbnail, title, length, a status badge while not ready, a "practice"
  badge when in the practice list and a "link" badge for linked videos (LNK-2).
- `BRW-1.2` The grid loads in pages as I scroll.

### BRW-2 — Filters

- `BRW-2.1` Filters can include values from any group (and each group's Uncategorized) and tags.
- `BRW-2.2` Values selected in **different** groups must all match (AND).
- `BRW-2.3` Values selected **within one** group match any (OR); Uncategorized counts as one of the group's options.
- `BRW-2.4` Selected tags behave like one more group (any tag matches).
- `BRW-2.5` Views: All, New (ADD-8).
- `BRW-2.6` Trashed videos never appear.

### BRW-3 — Text search

- `BRW-3.1` The search box matches, ignoring case and accents, words in title, notes, song title and artist, tags,
  Teacher / artist values, source title and source channel or account.
- `BRW-3.2` Several words must all match (in any field).

### BRW-4 — Sort

- `BRW-4.1` Sort by date added (default, newest first), date recorded/uploaded, title (A–Z) or length;
- `BRW-4.2` each can be reversed.
- `BRW-4.3` Videos without a date sort last.

### BRW-5 — Fast with 5,000+ videos

- `BRW-5.1` **Given** 5,000 videos with categories and tags, **then** a filtered, searched, sorted page of results is
  returned by the API in under 150 ms on this Mac (test budget 300 ms to avoid flakiness).
