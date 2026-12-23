-- 002_geocode_cache.sql
-- 高德地理编码结果的缓存。地名和坐标都是稳定数据，查一次存下来，
-- 避免每次搜索、每张照片都去打高德（个人 key 配额 5000 次/天）。

CREATE TABLE IF NOT EXISTS geocode_cache (
  key        TEXT PRIMARY KEY,
  kind       TEXT NOT NULL,
  value      TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_geocode_kind ON geocode_cache(kind);
