-- 0001 — initial schema. Append-only: never edit after it is committed; add a new migration instead.

CREATE TABLE videos (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('local', 'linked')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'downloading', 'processing', 'ready', 'linked', 'error')),
  title TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  song_title TEXT NOT NULL DEFAULT '',
  song_artist TEXT NOT NULL DEFAULT '',
  source_url TEXT,
  source_site TEXT,
  source_key TEXT,
  source_title TEXT,
  source_channel TEXT,
  source_upload_date TEXT,
  source_description TEXT,
  source_thumbnail_url TEXT,
  recorded_at TEXT,
  duration_ms INTEGER,
  width INTEGER,
  height INTEGER,
  fps REAL,
  file_size INTEGER,
  has_file INTEGER NOT NULL DEFAULT 0,
  thumb_version INTEGER NOT NULL DEFAULT 0,
  thumb_time_ms INTEGER,
  preview_version INTEGER NOT NULL DEFAULT 0,
  preview_start_ms INTEGER,
  preview_duration_ms INTEGER NOT NULL DEFAULT 4000,
  practice_position INTEGER,
  parent_id TEXT,
  search_text TEXT NOT NULL DEFAULT '',
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE INDEX idx_videos_source_key ON videos (source_key);
CREATE INDEX idx_videos_created ON videos (created_at);
CREATE INDEX idx_videos_deleted ON videos (deleted_at);
CREATE INDEX idx_videos_practice ON videos (practice_position) WHERE practice_position IS NOT NULL;

CREATE TABLE category_groups (
  id INTEGER PRIMARY KEY,
  key TEXT UNIQUE,
  name TEXT NOT NULL,
  position INTEGER NOT NULL
);

CREATE TABLE category_values (
  id INTEGER PRIMARY KEY,
  group_id INTEGER NOT NULL REFERENCES category_groups (id) ON DELETE CASCADE,
  parent_id INTEGER REFERENCES category_values (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  position INTEGER NOT NULL
);
CREATE INDEX idx_values_group ON category_values (group_id);

CREATE TABLE video_categories (
  video_id TEXT NOT NULL REFERENCES videos (id) ON DELETE CASCADE,
  value_id INTEGER NOT NULL REFERENCES category_values (id) ON DELETE CASCADE,
  PRIMARY KEY (video_id, value_id)
);
CREATE INDEX idx_video_categories_value ON video_categories (value_id);

CREATE TABLE tags (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE
);

CREATE TABLE video_tags (
  video_id TEXT NOT NULL REFERENCES videos (id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
  PRIMARY KEY (video_id, tag_id)
);
CREATE INDEX idx_video_tags_tag ON video_tags (tag_id);

CREATE TABLE markers (
  id INTEGER PRIMARY KEY,
  video_id TEXT NOT NULL REFERENCES videos (id) ON DELETE CASCADE,
  time_ms INTEGER NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'user' CHECK (kind IN ('user', 'chapter')),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_markers_video ON markers (video_id, time_ms);

CREATE TABLE loops (
  id INTEGER PRIMARY KEY,
  video_id TEXT NOT NULL REFERENCES videos (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  start_ms INTEGER NOT NULL,
  end_ms INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_loops_video ON loops (video_id);

CREATE TABLE jobs (
  id INTEGER PRIMARY KEY,
  queue TEXT NOT NULL CHECK (queue IN ('network', 'process')),
  type TEXT NOT NULL,
  video_id TEXT REFERENCES videos (id) ON DELETE CASCADE,
  payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'paused', 'done', 'error')),
  progress REAL NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  result TEXT,
  error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  finished_at TEXT
);
CREATE INDEX idx_jobs_queue ON jobs (queue, status, id);

CREATE TABLE originals (
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL,
  file_name TEXT NOT NULL,
  size INTEGER NOT NULL,
  hash TEXT NOT NULL,
  video_id TEXT,
  duplicate_of TEXT,
  created_at TEXT NOT NULL,
  removed_at TEXT
);
CREATE INDEX idx_originals_hash ON originals (hash);

CREATE TABLE trash_items (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('video', 'file')),
  video_id TEXT NOT NULL,
  title TEXT NOT NULL,
  reason TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  trashed_at TEXT NOT NULL
);
CREATE INDEX idx_trash_video ON trash_items (video_id);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE backup_runs (
  id INTEGER PRIMARY KEY,
  trigger TEXT NOT NULL,
  target TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'ok', 'error')),
  copied INTEGER NOT NULL DEFAULT 0,
  skipped INTEGER NOT NULL DEFAULT 0,
  removed INTEGER NOT NULL DEFAULT 0,
  bytes INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT
);
