import { getDb, now } from "../db";
import placesJson from "@/data/places.json";
import { amapEnabled, nearestPoiName, reverseGeocode } from "./amap";
import { outOfChina } from "./coords";
import type { Place } from "../types";

const RADIUS_KM = 1.5;
/** 归到已有位置的半径；超过这个距离就算另一个地点 */
const MERGE_KM = 1.5;

export interface LocationRow {
  id: string;
  name: string;
  country: string | null;
  lat: number;
  lng: number;
  radius_km: number | null;
  media_count: number;
  cover_media_id: string | null;
  created_at: number;
  updated_at: number;
}

export function haversineKm(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLng = ((bLng - aLng) * Math.PI) / 180;
  const la1 = (aLat * Math.PI) / 180;
  const la2 = (bLat * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * 给一个坐标起名字：先找内置地名表里最近的地点。
 * 离线可用；接入高德逆地理编码后可以换成真实门牌。
 */
export function nearestPlaceName(lat: number, lng: number): { name: string; country: string } {
  let best: { name: string; country: string; d: number } | null = null;
  for (const p of placesJson.places as Place[]) {
    const d = haversineKm(lat, lng, p.lat, p.lng);
    if (!best || d < best.d) best = { name: p.name, country: p.country, d };
  }
  if (best && best.d < 60) return { name: best.name, country: best.country };
  return { name: `${lat.toFixed(3)}, ${lng.toFixed(3)}`, country: "" };
}

/**
 * 给新位置起名，按可靠性从高到低：
 *  1. 用户从搜索框选中的名字（那本来就是他要的地名，且我们已经存过）
 *  2. 高德按坐标搜到的景点名
 *  3. 高德逆地理编码
 *  4. 内置地名表（离线，境外照片就靠它）
 *  5. 经纬度字符串
 */
export async function placeName(
  lat: number,
  lng: number,
  hint?: string,
): Promise<{ name: string; country: string }> {
  const trimmed = hint?.trim();
  if (trimmed) return { name: trimmed, country: "" };

  // 境外不问高德：它对国外返回的是当地语种名（实测日本给过俄语"Святилище Фусими Инари"），
  // 不如离线地名表给的"京都"。选型结论见 docs/05 D10。
  if (amapEnabled() && !outOfChina(lat, lng)) {
    try {
      const poi = await nearestPoiName(lat, lng);
      if (poi?.name) return { name: poi.name, country: "" };
    } catch {
      // 高德超时/报错不该拖垮上传流程，接着往下退
    }
    try {
      const hit = await reverseGeocode(lat, lng);
      // country 取高德返回的国家名（境外照片也能对上），没有就退回省/市
      if (hit?.name) return { name: hit.name, country: hit.country || hit.province || "" };
    } catch {
      // 同上
    }
  }
  return nearestPlaceName(lat, lng);
}

/**
 * 位置归属：手动指定的坐标和自动读出的坐标走同一条规则，
 * 所以手动标的点会和同地点的自动照片合并成一个位置。
 */
export async function assignLocation(
  mediaId: string,
  lat: number,
  lng: number,
  opts: { nameHint?: string } = {},
): Promise<string> {
  const db = getDb();
  const rows = db.prepare("SELECT * FROM locations").all() as unknown as LocationRow[];

  // 已经归过位的，先从原位置计数里减掉，避免重复计数
  const current = db.prepare("SELECT location_id FROM media WHERE id = ?").get(mediaId) as
    | { location_id: string | null }
    | undefined;
  if (current?.location_id) {
    db.prepare("UPDATE locations SET media_count = MAX(media_count - 1, 0) WHERE id = ?").run(
      current.location_id,
    );
  }

  let match: LocationRow | undefined;
  let bestKm = Infinity;
  for (const loc of rows) {
    const radius = loc.radius_km ?? RADIUS_KM;
    const d = haversineKm(lat, lng, loc.lat, loc.lng);
    if (d <= radius && d < bestKm) {
      match = loc;
      bestKm = d;
    }
  }

  const t = now();
  let locationId: string;
  if (match) {
    locationId = match.id;
    db.prepare("UPDATE locations SET media_count = media_count + 1, updated_at = ? WHERE id = ?").run(t, locationId);
  } else {
    const place = await placeName(lat, lng, opts.nameHint);
    locationId = `loc_${Math.random().toString(36).slice(2, 10)}`;
    db.prepare(
      `INSERT INTO locations (id, name, country, lat, lng, radius_km, media_count, cover_media_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
    ).run(locationId, place.name, place.country, lat, lng, RADIUS_KM, mediaId, t, t);
  }

  db.prepare("UPDATE media SET location_id = ?, updated_at = ? WHERE id = ?").run(locationId, t, mediaId);
  return locationId;
}

/** 媒体坐标变了要重新归位（计数由 assignLocation 统一处理） */
export async function reassignLocation(
  mediaId: string,
  lat: number,
  lng: number,
  opts: { nameHint?: string } = {},
): Promise<string> {
  return assignLocation(mediaId, lat, lng, opts);
}

export function listLocations(): LocationRow[] {
  return getDb().prepare("SELECT * FROM locations ORDER BY media_count DESC").all() as unknown as LocationRow[];
}

export function locationById(id: string): LocationRow | undefined {
  return getDb().prepare("SELECT * FROM locations WHERE id = ?").get(id) as LocationRow | undefined;
}

/**
 * 给地图用的位置集合：坐标 + 作品数 + 封面缩略图路径。
 * 默认只统计**公开**内容：私密的既不计入照片数、不当封面，也不让一个只剩私密作品的位置继续出现在地图上。
 * 后台要看全量时传 `includePrivate: true`。
 */
export function locationsForMap(opts: { includePrivate?: boolean } = {}): {
  id: string;
  name: string;
  lat: number;
  lng: number;
  mediaCount: number;
  coverPath: string | null;
}[] {
  // 封面优先用该位置的照片缩略图，没有照片才用视频封面帧（docs/02 §4.5）
  const visFilter = opts.includePrivate ? "" : "AND m.visibility != 'private'";
  const rows = getDb()
    .prepare(
      `SELECT * FROM (
         SELECT l.id, l.name, l.lat, l.lng,
                (SELECT COUNT(*)
                   FROM media m
                  WHERE m.location_id = l.id
                    AND m.status IN ('ready','pending')
                    ${visFilter}) AS visible_count,
                (SELECT mf.path
                   FROM media m
                   JOIN media_files mf ON mf.media_id = m.id AND mf.variant IN ('thumb','poster','large')
                  WHERE m.location_id = l.id AND m.visibility != 'private'
                    AND m.status IN ('ready','pending')
                  ORDER BY (m.kind = 'video') ASC,
                           CASE mf.variant WHEN 'thumb' THEN 0 WHEN 'poster' THEN 1 ELSE 2 END ASC,
                           m.sort_order ASC, m.created_at ASC
                  LIMIT 1) AS cover_path
           FROM locations l
       )
        WHERE visible_count > 0
        ORDER BY visible_count DESC`,
    )
    .all() as unknown as {
    id: string;
    name: string;
    lat: number;
    lng: number;
    visible_count: number;
    cover_path: string | null;
  }[];

  return rows.map((l) => ({
    id: l.id,
    name: l.name,
    lat: l.lat,
    lng: l.lng,
    mediaCount: l.visible_count,
    coverPath: l.cover_path ?? null,
  }));
}

/**
 * 位置对外能看见什么：名字、公开作品数、封面。
 * 私密作品不算数——分享出去的页面不该露出私密照片。
 *
 * 这里的 coverPath 只用于分享页的 og:image，所以取 600 宽的 thumb 而不是 1600 的 large：
 * 爬虫每次预览都抓它，几百 KB 的差值直接变成出站带宽，而 600 宽已过卡片图的最小尺寸。
 */
export function locationPublicInfo(id: string): { name: string; count: number; coverPath: string | null; lastAt: number | null } | null {
  const db = getDb();
  const loc = db.prepare("SELECT id, name FROM locations WHERE id = ?").get(id) as
    | { id: string; name: string }
    | undefined;
  if (!loc) return null;
  const row = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM media
           WHERE location_id = ? AND visibility != 'private' AND status IN ('ready','pending')) AS count,
         (SELECT MAX(COALESCE(taken_at, created_at)) FROM media
           WHERE location_id = ? AND visibility != 'private' AND status IN ('ready','pending')) AS last_at,
         (SELECT mf.path FROM media m
            JOIN media_files mf ON mf.media_id = m.id AND mf.variant IN ('thumb','poster','large')
           WHERE m.location_id = ? AND m.visibility != 'private' AND m.status IN ('ready','pending')
           ORDER BY (m.kind = 'video') ASC,
                    CASE mf.variant WHEN 'thumb' THEN 0 WHEN 'poster' THEN 1 ELSE 2 END ASC,
                    m.created_at ASC
           LIMIT 1) AS cover_path`,
    )
    .get(id, id, id) as { count: number; last_at: number | null; cover_path: string | null };
  return { name: loc.name, count: row.count, coverPath: row.cover_path, lastAt: row.last_at };
}
