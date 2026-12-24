-- 0007 — the files given up by keeping a video as a link only (BAK-6.3, BAK-6.14). Append-only: never edit after it is
-- committed.

-- A backup removes a video's file and preview only when its ID is here: a video that is a link for any other reason may
-- have its only copy in the backup.
CREATE TABLE purged_files (
  video_id TEXT PRIMARY KEY,
  purged_at TEXT NOT NULL
);

-- The ones given up before this table. Until now a restore didn't leave a video without its file, so any other link has
-- nothing in the backup.
INSERT INTO purged_files (video_id, purged_at)
SELECT id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM videos
WHERE kind = 'linked' AND has_file = 0
  AND id NOT IN (SELECT video_id FROM trash_items WHERE kind = 'file');

-- A video that has a file again gives nothing up.
CREATE TRIGGER video_has_file AFTER UPDATE OF has_file ON videos WHEN NEW.has_file = 1
BEGIN
  DELETE FROM purged_files WHERE video_id = NEW.id;
END;
