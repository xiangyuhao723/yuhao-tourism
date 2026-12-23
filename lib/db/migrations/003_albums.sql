-- 003_albums.sql
-- 篇章（trips 表在 001 就预留了，一直没人用）+ 景点篇（sections）。
-- 规则照旧：只做增量，加表/加列/加索引，不动任何已有数据。
-- 归组是"读的时候算"，所以已有的 3 张照片一行都不用改，不归篇章也照样在地图上。

-- trips 补两个和 locations/sections 对齐的字段
ALTER TABLE trips ADD COLUMN updated_at INTEGER;

-- 景点篇：属于某个篇章，可选绑一个已拍位置（落在该位置的照片自动归入）。
-- 封面和顺序不存库——封面取篇内第一张能显示的照片，顺序按篇内最早的照片日期算，
-- 少两个会和照片数据打架的字段。
CREATE TABLE IF NOT EXISTS sections (
  id          TEXT PRIMARY KEY,
  trip_id     TEXT NOT NULL REFERENCES trips(id),
  title       TEXT NOT NULL,
  location_id TEXT REFERENCES locations(id),
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

-- 一个位置最多绑给一个景点，否则同一批照片会同时出现在两个篇章里
CREATE UNIQUE INDEX IF NOT EXISTS idx_sections_location ON sections(location_id) WHERE location_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sections_trip ON sections(trip_id);

-- 照片手工归入的景点；篇章本身仍走已有的 media.trip_id（归了篇章但没分景点的情况）
ALTER TABLE media ADD COLUMN section_id TEXT REFERENCES sections(id);
CREATE INDEX IF NOT EXISTS idx_media_section ON media(section_id);
