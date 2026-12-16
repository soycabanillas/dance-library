-- 0005 — phase 3: phone uploads (PHN-2) and offline marks (OFF-2). Append-only: never edit after it is committed.

-- Resumable uploads from a phone's browser (ADR 0011). The bytes received so far live in .work/uploads/<id>.part;
-- the file's size is the offset. A finished upload keeps its row (status, video or duplicate) for the page.
CREATE TABLE uploads (
  id TEXT PRIMARY KEY,
  file_name TEXT NOT NULL,
  size INTEGER NOT NULL,
  quick_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('uploading', 'imported', 'duplicate', 'failed')),
  video_id TEXT,
  duplicate_of TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_uploads_fingerprint ON uploads (quick_hash, size);

-- Quick fingerprint of an imported file: SHA-256 of its size, first MiB and last MiB (PHN-2, ADD-7).
ALTER TABLE originals ADD COLUMN quick_hash TEXT;
CREATE INDEX idx_originals_quick_hash ON originals (quick_hash);

-- "Keep offline" on phones (OFF-2). Saved on the Mac so every phone keeps the same videos.
ALTER TABLE videos ADD COLUMN keep_offline INTEGER NOT NULL DEFAULT 0;
