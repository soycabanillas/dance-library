# Spec — Browsing and search (BRW)

### BRW-1 — Grid

- The library shows a grid of cards: thumbnail, title, length, a status badge while not ready, a "practice" badge when
  in the practice list and a "link" badge for linked videos (LNK-2). The grid loads in pages as I scroll.

### BRW-2 — Filters

- Filters can include values from any group (and each group's Uncategorized) and tags.
- Values selected in **different** groups must all match (AND). Values selected **within one** group match any (OR);
  Uncategorized counts as one of the group's options. Selected tags behave like one more group (any tag matches).
- Views: All, New (ADD-8). Trashed videos never appear.

### BRW-3 — Text search

- The search box matches, ignoring case and accents, words in title, notes, song title and artist, tags,
  Teacher / artist values, source title and source channel or account. Several words must all match (in any field).

### BRW-4 — Sort

- Sort by date added (default, newest first), date recorded/uploaded, title (A–Z) or length; each can be reversed.
  Videos without a date sort last.

### BRW-5 — Fast with 5,000+ videos

- **Given** 5,000 videos with categories and tags, **then** a filtered, searched, sorted page of results is returned by
  the API in under 150 ms on this Mac (test budget 300 ms to avoid flakiness).
