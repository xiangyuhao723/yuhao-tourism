-- 001_init.sql
-- 初始表结构。迁移规则：只做增量（加表/加列/加索引），永不 DROP 或重命名已有列。

CREATE TABLE IF NOT EXISTS locations (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  country       TEXT,
  lat           REAL NOT NULL,
  lng           REAL NOT NULL,
  radius_km     REAL,
  media_count   INTEGER NOT NULL DEFAULT 0,
  cover_media_id TEXT,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS trips (
  id            TEXT PRIMARY KEY,
  title         TEXT NOT NULL,
  summary       TEXT,
  start_date    INTEGER,
  end_date      INTEGER,
  cover_media_id TEXT,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS media (
  id              TEXT PRIMARY KEY,
  kind            TEXT NOT NULL DEFAULT 'photo',
  title           TEXT,
  caption         TEXT,
  taken_at        INTEGER,
  lat             REAL,
  lng             REAL,
  location_source TEXT,
  location_id     TEXT REFERENCES locations(id),
  trip_id         TEXT REFERENCES trips(id),
  sort_order      INTEGER NOT NULL DEFAULT 0,
  visibility      TEXT NOT NULL DEFAULT 'public',
  is_favorite     INTEGER NOT NULL DEFAULT 0,
  width           INTEGER,
  height          INTEGER,
  duration        INTEGER,
  taken_year      INTEGER,
  taken_month     INTEGER,
  exif_json       TEXT,
  hue             INTEGER,
  status          TEXT NOT NULL DEFAULT 'pending',
  error           TEXT,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS media_files (
  id       TEXT PRIMARY KEY,
  media_id TEXT NOT NULL REFERENCES media(id) ON DELETE CASCADE,
  variant  TEXT NOT NULL,
  path     TEXT NOT NULL,
  bytes    INTEGER,
  width    INTEGER,
  height   INTEGER,
  format   TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS jobs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  type       TEXT NOT NULL,
  payload    TEXT,
  status     TEXT NOT NULL DEFAULT 'pending',
  attempts   INTEGER NOT NULL DEFAULT 0,
  error      TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_media_location ON media(location_id);
CREATE INDEX IF NOT EXISTS idx_media_trip     ON media(trip_id);
CREATE INDEX IF NOT EXISTS idx_media_taken   ON media(taken_at);
CREATE INDEX IF NOT EXISTS idx_media_geo     ON media(lat, lng);
CREATE INDEX IF NOT EXISTS idx_media_status  ON media(status);
CREATE INDEX IF NOT EXISTS idx_files_media   ON media_files(media_id);
CREATE INDEX IF NOT EXISTS idx_jobs_status   ON jobs(status);
