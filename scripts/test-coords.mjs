// 验证 GCJ-02 ↔ WGS84 转换算法。
//
// 权威基准用高德官方的坐标转换接口（coordsys=gps，即 WGS84 → GCJ-02）：
//   本地算法算出来的 GCJ-02 要和官方输出差几米以内；
//   再用本地的反向算法把官方的 GCJ-02 转回 WGS84，应当精确还原原始坐标——
//   这一步同时验证了反向算法（官方接口的 map→gps 方向是原样返回的，反向只能靠本地）。
//
// 另外顺带查一下高德 place/text 里的 POI 坐标落在哪（POI 质心与地标锚点本就有差）。
//
// 用法： node scripts/test-coords.mjs
import path from "node:path";
import { gcj02ToWgs84, wgs84ToGcj02 } from "../lib/server/coords.ts";

for (const f of [".env.local", ".env.development.local"]) {
  try {
    process.loadEnvFile(path.join(process.cwd(), f));
  } catch {
    // 没有就纯靠环境变量
  }
}

const KEY = process.env.AMAP_KEY;
if (!KEY) {
  console.error("没有 AMAP_KEY，跳过（写进 .env.development.local 或设环境变量）");
  process.exit(1);
}

/** 拿几个真实点的 WGS84 坐标（来自各地标测绘资料） */
const POINTS = [
  { name: "天安门", lat: 39.9075, lng: 116.39123 },
  { name: "天坛", lat: 39.88222, lng: 116.40667 },
  { name: "颐和园", lat: 39.99972, lng: 116.27528 },
  { name: "钟楼", lat: 34.26111, lng: 108.94194 },
  { name: "广州塔", lat: 23.10667, lng: 113.32444 },
  { name: "西湖", lat: 30.2489, lng: 120.1394 },
  { name: "外滩", lat: 31.2397, lng: 121.4903 },
  { name: "黄山光明顶", lat: 30.13211, lng: 118.16639 },
];

function haversineM(aLat, aLng, bLat, bLng) {
  const R = 6371000;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLng = ((bLng - aLng) * Math.PI) / 180;
  const la1 = (aLat * Math.PI) / 180;
  const la2 = (bLat * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** 高德官方转换：WGS84 → GCJ-02 */
async function officialGcj(lng, lat) {
  const url = new URL("https://restapi.amap.com/v3/assistant/coordinate/convert");
  url.searchParams.set("key", KEY);
  url.searchParams.set("locations", `${lng},${lat}`);
  url.searchParams.set("coordsys", "gps");
  url.searchParams.set("output", "json");
  const res = await fetch(url);
  const json = await res.json();
  if (json.status !== "1" || !json.locations) return null;
  const [gLng, gLat] = String(json.locations).split(",").map(Number);
  return { lat: gLat, lng: gLng };
}

let pass = 0;
let fail = 0;
console.log("地标        | 本地 vs 官方 | 反向还原 | 偏移量 | 判定");
console.log("------------|--------------|----------|--------|------");

for (const p of POINTS) {
  const official = await officialGcj(p.lng, p.lat);
  if (!official) {
    console.log(`${p.name.padEnd(10)} | 官方转换没返回，跳过`);
    continue;
  }
  const mine = wgs84ToGcj02(p.lng, p.lat);
  const dFwd = haversineM(mine.lat, mine.lng, official.lat, official.lng);
  const back = gcj02ToWgs84(official.lng, official.lat);
  const dBack = haversineM(back.lat, back.lng, p.lat, p.lng);
  const offset = haversineM(p.lat, p.lng, official.lat, official.lng);
  const ok = dFwd < 5 && dBack < 5;
  console.log(
    `${p.name.padEnd(10)} | ${dFwd.toFixed(2).padStart(10)}m | ${dBack.toFixed(2).padStart(6)}m | ${offset.toFixed(0).padStart(5)}m | ${ok ? "✓" : "✗"}`,
  );
  ok ? pass++ : fail++;
}

// 境外不该有偏移
const jp = { lat: 34.9671, lng: 135.7727 }; // 伏见稻荷
const jpOut = wgs84ToGcj02(jp.lng, jp.lat);
const okOut = jpOut.lat === jp.lat && jpOut.lng === jp.lng;
console.log(`境外坐标原样返回 ${okOut ? "✓" : "✗"}`);
okOut ? pass++ : fail++;

// 往返自洽
const rt = wgs84ToGcj02(116.39123, 39.9075);
const back2 = gcj02ToWgs84(rt.lng, rt.lat);
const dRt = haversineM(back2.lat, back2.lng, 39.9075, 116.39123);
const okRt = dRt < 1;
console.log(`往返自洽（误差 ${dRt.toFixed(4)}m）${okRt ? "✓" : "✗"}`);
okRt ? pass++ : fail++;

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
