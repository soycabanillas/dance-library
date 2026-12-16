-- 0004 — sync of your Instagram saved collections (COL-12). Append-only: never edit after it is committed.

-- When a sync with a complete list no longer found this saved collection on Instagram. Nothing is deleted.
ALTER TABLE collections ADD COLUMN gone_at TEXT;
