import { getDb, now } from "../db";
import { gcj02ToWgs84, wgs84ToGcj02 } from "./coords";

/**
 * 高德 Web 服务封装。
 *
 * 三件事：
 *  1. 只在服务端用（key 不能进浏览器代码）。
 *  2. 高德返回 GCJ-02，我们存 WGS84 —— 出口处一律转。
 *  3. 结果进 geocode_cache 表：地名和坐标是稳定数据，查一次存下来，
 *     同一个景点只花一次配额（个人 key 5000 次/天）。
 */

const BASE = "https://restapi.amap.com/v3";
const TIMEOUT_MS = 6000;

export interface PlaceHit {
  id: string;
  name: string;
  address: string;
  city: string;
  province: string;
  /** WGS84（我们存库的坐标） */
  lat: number;
  lng: number;
  type: string;
}

export interface ReverseHit {
  name: string;
  address: string;
  city: string;
  province: string;
  country: string;
}

export function amapKey(): string | null {
  return process.env.AMAP_KEY?.trim() || null;
}

export function amapEnabled(): boolean {
  return !!amapKey();
}

async function amapGet<T>(path: string, params: Record<string, string>): Promise<T> {
  const key = amapKey();
  if (!key) throw new Error("未配置 AMAP_KEY");
  const url = new URL(`${BASE}${path}`);
  url.searchParams.set("key", key);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`高德返回 HTTP ${res.status}`);
    const json = await res.json();
    if (json.status !== "1") throw new Error(`高德接口报错：${json.info ?? "未知"}`);
    return json as T;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 高德经常把空值返回成数组（"city":[]），统一取第一个字符串。
 */
function firstText(v: unknown): string {
  if (typeof v === "string") return v;
  if (Array.isArray(v)) {
    const s = v.find((x) => typeof x === "string");
    return typeof s === "string" ? s : "";
  }
  return "";
}

/**
 * 从 regeo 结果里挑一个能当位置名的字符串。
 *
 * 高德的字段很不一致：景点名有时在 neighborhood（"鼓浪屿风景名胜区"），
 * 有时 building 里塞的是民宿或商店名（比景点更具体但不是我们要的），
 * 有时两者都是空数组，名字只出现在 formatted_address 尾部（"北京市东城区东华门街道天安门-城楼"）。
 * 所以先取 neighborhood，再取 building，都拿不到就剥行政前缀看剩什么。
 */
function pickPlaceName(rc: AmapRegeocode, comp: NonNullable<AmapRegeocode["addressComponent"]>): string {
  const direct = firstText(comp.neighborhood?.name) || firstText(comp.building?.name);
  if (direct) return direct;

  const full = firstText(rc.formatted_address);
  if (full) {
    // 依次剥掉省/市/区/街道，剩下的就是 POI 名或门牌
    let rest = full;
    for (const part of [comp.province, comp.city, comp.district, comp.township]) {
      const p = firstText(part);
      if (p && rest.startsWith(p)) rest = rest.slice(p.length);
    }
    rest = rest.trim();
    if (rest) return rest;
  }

  return (
    firstText(comp.businessAreas?.[0]?.name) || firstText(comp.township) || firstText(comp.district) || full
  );
}

/* ---------- 缓存 ---------- */

function cacheGet<T>(key: string): { value: T } | null {
  const row = getDb().prepare("SELECT value FROM geocode_cache WHERE key = ?").get(key) as
    | { value: string }
    | undefined;
  if (!row) return null;
  try {
    return { value: JSON.parse(row.value) as T };
  } catch {
    return null;
  }
}

function cacheSet(key: string, kind: string, value: unknown): void {
  getDb()
    .prepare("INSERT OR REPLACE INTO geocode_cache (key, kind, value, created_at) VALUES (?, ?, ?, ?)")
    .run(key, kind, JSON.stringify(value), now());
}

/* ---------- 三个接口 ---------- */

/**
 * 地名关键词 → 候选地点。
 * 高德返回的 location 是 "lng,lat" 的 GCJ-02，这里统一转成 WGS84 返回。
 */
export async function searchPlaces(
  keyword: string,
  opts: { city?: string; limit?: number } = {},
): Promise<PlaceHit[]> {
  const q = keyword.trim();
  if (!q) return [];
  const limit = Math.min(Math.max(opts.limit ?? 10, 1), 20);
  const cacheKey = `q:${opts.city ?? ""}:${q}:${limit}`;

  const cached = cacheGet<PlaceHit[]>(cacheKey);
  if (cached) return cached.value;

  const params: Record<string, string> = {
    keywords: q,
    offset: String(limit),
    page: "1",
    extensions: "base",
  };
  if (opts.city) {
    params.city = opts.city;
    params.citylimit = "true";
  }

  const json = await amapGet<{ pois?: AmapPoi[] }>("/place/text", params);
  const hits: PlaceHit[] = [];
  for (const poi of json.pois ?? []) {
    const [lng, lat] = String(poi.location).split(",").map(Number);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const wgs = gcj02ToWgs84(lng, lat);
    hits.push({
      id: poi.id ?? "",
      name: firstText(poi.name),
      address: firstText(poi.address),
      city: firstText(poi.cityname),
      province: firstText(poi.pname),
      lat: wgs.lat,
      lng: wgs.lng,
      type: firstText(poi.type),
    });
  }
  cacheSet(cacheKey, "place", hits);
  return hits;
}

interface AmapPoi {
  id?: string;
  name?: string;
  address?: string;
  cityname?: string;
  pname?: string;
  type?: string;
  location: string;
}

/**
 * 坐标 → 附近 POI 名。命名一个新位置时用这个，而不是 regeo：
 * regeo 的 neighborhood/building 字段常常是空数组，名字只以拼接串出现在 formatted_address 尾部
 * （"鼓浪屿鼓浪屿风景名胜区"），没法可靠切分；place/around 返回的是干净的单个 POI 名。
 * 优先要风景名胜类（旅行相册的坐标基本都在景点上），附近没有景点就返回 null 交给下一级。
 */
export async function nearestPoiName(
  lat: number,
  lng: number,
  radiusM = 1200,
): Promise<{ name: string; type: string } | null> {
  const cacheKey = `p:${lat.toFixed(4)},${lng.toFixed(4)}:${radiusM}`;
  const cached = cacheGet<{ name: string; type: string } | null>(cacheKey);
  if (cached) return cached.value;

  const gcj = wgs84ToGcj02(lng, lat);
  const json = await amapGet<{ pois?: AmapPoi[] }>("/place/around", {
    location: `${gcj.lng.toFixed(6)},${gcj.lat.toFixed(6)}`,
    types: "110000|110200|110100", // 风景名胜 / 景区 / 公园
    radius: String(radiusM),
    offset: "5",
    sortrule: "distance",
  });

  const first = (json.pois ?? []).find((p) => firstText(p.name));
  const hit = first ? { name: firstText(first.name), type: firstText(first.type) } : null;
  cacheSet(cacheKey, "poi", hit);
  return hit;
}

/**
 * 坐标 → 地点名（逆地理编码）。
 * 入参是 WGS84，先转成 GCJ-02 再问高德；返回的名字是文本，不涉及坐标。
 */
export async function reverseGeocode(lat: number, lng: number): Promise<ReverseHit | null> {
  const cacheKey = `r:${lat.toFixed(5)},${lng.toFixed(5)}`;
  const cached = cacheGet<ReverseHit | null>(cacheKey);
  if (cached) return cached.value;

  const gcj = wgs84ToGcj02(lng, lat);
  const json = await amapGet<{ regeocode?: AmapRegeocode }>("/geocode/regeo", {
    location: `${gcj.lng.toFixed(6)},${gcj.lat.toFixed(6)}`,
  });
  const rc = json.regeocode;
  if (!rc) {
    cacheSet(cacheKey, "regeo", null);
    return null;
  }

  const comp = rc.addressComponent ?? {};
  const hit: ReverseHit = {
    name: pickPlaceName(rc, comp),
    address: firstText(rc.formatted_address),
    city: firstText(comp.city),
    province: firstText(comp.province),
    country: firstText(comp.country),
  };
  cacheSet(cacheKey, "regeo", hit);
  return hit;
}

interface AmapRegeocode {
  formatted_address?: string;
  addressComponent?: {
    city?: string | { name?: string };
    province?: string;
    country?: string;
    district?: string;
    township?: string;
    street?: string;
    neighborhood?: { name?: string; type?: string };
    building?: { name?: string };
    businessAreas?: { name?: string }[];
  };
}

/**
 * 地址 → 坐标（正向地理编码）。
 * 比 place/text 更适合"完整地址"，比 place/text 更慢，返回的坐标精度低一些。
 */
export async function geocodeAddress(
  address: string,
  opts: { city?: string } = {},
): Promise<{ lat: number; lng: number; name: string } | null> {
  const a = address.trim();
  if (!a) return null;
  const cacheKey = `a:${opts.city ?? ""}:${a}`;
  const cached = cacheGet<{ lat: number; lng: number; name: string } | null>(cacheKey);
  if (cached) return cached.value;

  const params: Record<string, string> = { address: a };
  if (opts.city) params.city = opts.city;

  const json = await amapGet<{ geocodes?: { location?: string }[] }>("/geocode/geo", params);
  const first = json.geocodes?.[0];
  if (!first?.location) {
    cacheSet(cacheKey, "geo", null);
    return null;
  }
  const [lng, lat] = first.location.split(",").map(Number);
  const wgs = gcj02ToWgs84(lng, lat);
  const hit = { lat: wgs.lat, lng: wgs.lng, name: a };
  cacheSet(cacheKey, "geo", hit);
  return hit;
}
