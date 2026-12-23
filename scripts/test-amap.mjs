// 端到端验一遍高德接入。
// 走运行中的 dev server（默认 http://localhost:3100）而不是直接 import 模块——
// lib/server 下的模块用了 "../db" 目录导入，Next 能解析、裸 Node 不能，
// 而 HTTP 接口本来就是真实的调用路径，测它更有意义。
//
// 坐标转换的基准取自高德原始接口（独立来源），不用本地算法自己跟自己比。
// 用法： node scripts/test-amap.mjs [baseURL]
import { DatabaseSync } from "node:sqlite";
import path from "node:path";

const BASE = process.argv[2] ?? "http://localhost:3100";
for (const f of [".env.local", ".env.development.local"]) {
  try {
    process.loadEnvFile(path.join(process.cwd(), f));
  } catch {}
}
const KEY = process.env.AMAP_KEY;

let pass = 0;
let fail = 0;
const check = (label, ok, detail) => {
  console.log(`${ok ? "✓" : "✗"} ${label}${detail ? " — " + detail : ""}`);
  ok ? pass++ : fail++;
};

async function get(urlPath) {
  const res = await fetch(`${BASE}${urlPath}`);
  return { status: res.status, body: await res.json().catch(() => null) };
}

/** 直接问高德，拿未经转换的原始 GCJ-02 */
async function amapRaw(keywords) {
  const url = new URL("https://restapi.amap.com/v3/place/text");
  url.searchParams.set("key", KEY);
  url.searchParams.set("keywords", keywords);
  url.searchParams.set("offset", "10");
  url.searchParams.set("page", "1");
  url.searchParams.set("extensions", "base");
  const res = await fetch(url);
  const json = await res.json();
  return (json.pois ?? []).map((p) => {
    const [lng, lat] = String(p.location).split(",").map(Number);
    return { id: p.id, name: p.name, lat, lng };
  });
}

function kmBetween(aLat, aLng, bLat, bLng) {
  const R = 6371000;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLng = ((bLng - aLng) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((aLat * Math.PI) / 180) * Math.cos((bLat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

check("服务端有 AMAP_KEY", !!KEY, KEY ? "已配置" : "未配置");

// 1. 地名搜索：有候选
const q = await get(`/api/geocode?q=${encodeURIComponent("西湖")}`);
const hits = q.body?.hits ?? [];
check("地名搜索接口通", q.status === 200 && hits.length > 0, `${hits.length} 个候选：${hits.slice(0, 3).map((h) => h.name).join(" / ")}`);

// 2. 坐标系：同一个 POI，我们返回的坐标应比高德原始坐标偏 300–700 米（境内偏移量），
//    说明确实从 GCJ-02 转成了 WGS84，而不是原样透传
const raw = await amapRaw("西湖");
const pairs = hits
  .map((h) => ({ mine: h, orig: raw.find((r) => r.id === h.id) }))
  .filter((x) => x.orig)
  .slice(0, 5);
if (!pairs.length) {
  check("坐标系转换", false, "没能按 POI id 对上原始结果");
} else {
  let ok = true;
  const detail = [];
  for (const { mine, orig } of pairs) {
    const d = kmBetween(mine.lat, mine.lng, orig.lat, orig.lng);
    if (d < 250 || d > 800) ok = false;
    detail.push(`${mine.name}:${d.toFixed(0)}m`);
  }
  check("搜索结果已从 GCJ-02 转成 WGS84", ok, detail.join("  "));
}

// 3. 逆地理编码给出景点名（不是空、不是数组）
const r1 = await get(`/api/geocode/reverse?lat=30.2489&lng=120.1394`);
check("逆地理编码出西湖", !!r1.body?.hit?.name?.includes("西湖"), `name="${r1.body?.hit?.name}"`);
const r2 = await get(`/api/geocode/reverse?lat=39.9075&lng=116.39123`);
const n2 = r2.body?.hit?.name;
check("逆地理编码出天安门", typeof n2 === "string" && n2.includes("天安门"), `name="${n2}" / country="${r2.body?.hit?.country}"`);

// 4. 境外坐标不该炸
const r3 = await get(`/api/geocode/reverse?lat=34.9671&lng=135.7727`);
check("境外坐标不报错", r3.status === 200, r3.body?.hit ? `name="${r3.body.hit.name}" country="${r3.body.hit.country}"` : `无结果（${r3.status}）`);

// 5. 新位置命名：要干净的单个景点名，不要地址拼接串；境外退回离线地名表
const naming = [];
for (const kw of ["鼓浪屿", "西湖", "天安门", "外滩"]) {
  const s = await get(`/api/geocode?q=${encodeURIComponent(kw)}`);
  const h = s.body?.hits?.[0];
  if (!h) continue;
  const r = await get(`/api/geocode/reverse?lat=${h.lat}&lng=${h.lng}`);
  naming.push({ kw, name: r.body?.hit?.name ?? "" });
}
// 拼接串的特征：长度远超景点名，或者含"街道/区/省"等行政词
const badName = naming.find((n) => /街道|省|市$|区鼓|风景聆/.test(n.name) || n.name.length > 14);
check(
  "命名是干净景点名",
  !badName && naming.length >= 3,
  naming.map((n) => `${n.kw}→「${n.name}」`).join("  "),
);

const jp = await get(`/api/geocode/reverse?lat=34.9671&lng=135.7727`);
check(
  "境外用离线地名表命名（不采信高德的当地语种名）",
  jp.body?.hit?.name === "伏见稻荷" && jp.body?.hit?.country === "日本",
  `name="${jp.body?.hit?.name}" country="${jp.body?.hit?.country}"`,
);

// 6. 缓存：同一条查询第二次不再新增缓存行（含"查不到"的负结果）
const dbPath = process.env.DATA_DIR
  ? path.join(process.env.DATA_DIR, "app.db")
  : path.join(process.cwd(), "data", "runtime", "app.db");
const db = new DatabaseSync(dbPath, { readOnly: true });
const rows = () => db.prepare("SELECT COUNT(*) c FROM geocode_cache").get().c;
const before = rows();
await get(`/api/geocode?q=${encodeURIComponent("西湖")}`);
await get(`/api/geocode/reverse?lat=30.2489&lng=120.1394`);
await get(`/api/geocode/reverse?lat=34.9671&lng=135.7727`);
const after = rows();
check("重复查询命中缓存", after === before, `geocode_cache ${before} → ${after} 行`);
db.close();

console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
