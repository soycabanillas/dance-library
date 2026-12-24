-- 0008 — a video that is only missing its file (BAK-4.16, BAK-6.14). Append-only: never edit after it is committed.

-- 1: a restore couldn't read the file, so its only copy may be in a backup. Its status, its error and its kind change
-- with what is tried next; this stays until the video has a file again.
ALTER TABLE videos ADD COLUMN file_missing INTEGER NOT NULL DEFAULT 0;

CREATE TRIGGER video_file_found AFTER UPDATE OF has_file ON videos WHEN NEW.has_file = 1 AND NEW.file_missing = 1
BEGIN
  UPDATE videos SET file_missing = 0 WHERE id = NEW.id;
END;
