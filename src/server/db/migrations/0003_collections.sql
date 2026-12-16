-- 0003 — phase 2: your YouTube and Instagram collections (COL). Append-only: never edit after it is committed.

CREATE TABLE collections (
  id INTEGER PRIMARY KEY,
  site TEXT NOT NULL CHECK (site IN ('youtube', 'instagram')),
  kind TEXT NOT NULL CHECK (kind IN ('playlist', 'liked', 'watchlater', 'channel', 'saved', 'collection', 'account')),
  -- Identity within (site, kind): playlist ID, LL, WL, channel handle/ID, 'saved', collection ID, username.
  external_id TEXT NOT NULL,
  -- Name from the site or the link; custom_name wins when the user renamed it.
  name TEXT NOT NULL,
  custom_name TEXT,
  owner TEXT,
  -- What the listing tool is given, and the page to open in the browser.
  url TEXT NOT NULL,
  web_url TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('account', 'pasted')),
  hidden INTEGER NOT NULL DEFAULT 0,
  -- Incremented by every refresh; items not seen by a complete refresh are marked removed (COL-4, COL-9).
  refresh_seq INTEGER NOT NULL DEFAULT 0,
  refresh_status TEXT NOT NULL DEFAULT 'never',
  refresh_error TEXT,
  last_refreshed_at TEXT,
  -- Visits for "New since last visit" (COL-4).
  last_visit_at TEXT,
  previous_visit_at TEXT,
  -- Remembered pre-fill (COL-7): add the name as a tag, category value IDs (JSON array).
  prefill_remember INTEGER NOT NULL DEFAULT 0,
  prefill_add_tag INTEGER NOT NULL DEFAULT 0,
  prefill_values TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  UNIQUE (site, kind, external_id)
);

CREATE TABLE collection_items (
  id INTEGER PRIMARY KEY,
  collection_id INTEGER NOT NULL REFERENCES collections (id) ON DELETE CASCADE,
  -- youtube:<id> or instagram:<shortcode of this video> (LNK-6).
  source_key TEXT NOT NULL,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  author TEXT,
  -- youtube:channel:<id> or instagram:<username> (COL-8).
  account_key TEXT,
  duration_ms INTEGER,
  thumbnail_url TEXT,
  description TEXT,
  part INTEGER,
  part_count INTEGER,
  position INTEGER NOT NULL,
  first_seen_at TEXT NOT NULL,
  seen_refresh INTEGER NOT NULL,
  removed_at TEXT,
  UNIQUE (collection_id, source_key)
);
CREATE INDEX idx_collection_items_key ON collection_items (source_key);
CREATE INDEX idx_collection_items_list ON collection_items (collection_id, removed_at, position);

-- Account → Teacher / artist value (COL-8).
CREATE TABLE account_teachers (
  account_key TEXT PRIMARY KEY,
  site TEXT NOT NULL,
  account_name TEXT NOT NULL,
  value_id INTEGER NOT NULL REFERENCES category_values (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);

-- Account key of the source, so teacher links apply (COL-8).
ALTER TABLE videos ADD COLUMN source_account TEXT;
CREATE INDEX idx_videos_source_account ON videos (source_account);
