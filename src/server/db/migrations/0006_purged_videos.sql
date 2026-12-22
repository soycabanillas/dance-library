-- 0006 — the videos deleted for good (BAK-6.4). Append-only: never edit after it is committed.

-- A backup removes a video's folder only when its ID is here, so a library that never had the video can't delete it.
-- Kept for good: each drive learns of a deletion at its own next backup.
CREATE TABLE purged_videos (
  video_id TEXT PRIMARY KEY,
  purged_at TEXT NOT NULL
);

-- The ones purged before this table that other tables still name. Of the rest (downloads, links) no trace is left.
INSERT OR IGNORE INTO purged_videos (video_id, purged_at)
SELECT video_id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM (SELECT video_id FROM originals UNION SELECT video_id FROM uploads)
WHERE video_id IS NOT NULL AND video_id NOT IN (SELECT id FROM videos);

-- A trigger, so that a deletion made by the previous release (after a rollback) is recorded too.
CREATE TRIGGER videos_purged AFTER DELETE ON videos
BEGIN
  INSERT OR IGNORE INTO purged_videos (video_id, purged_at)
  VALUES (OLD.id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;
