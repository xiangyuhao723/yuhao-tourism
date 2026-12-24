#!/usr/bin/env node
// 瓦片预热：把"你拍过的地方"那一片的矢量瓦片提前抓进服务端缓存。
//
//   node scripts/prewarm-tiles.mjs [BASE_URL] [--zooms=4-12] [--ring=10] [--max=400] [--keep-going]
//
// 为什么要预热：缓存是"谁先来谁付钱"的——第一次访问某个城市的人要等你回源
// （实测一个往返 0.6–3.4 秒），之后的人才毫秒级。你自己先跑一遍，
// 第一个访客拿到的就是热图。
//
// 走站点自己的 /tiles 接口，不直连上游：这样并发去重、磁盘缓存、容量淘汰
// 都是同一套逻辑，不会出现"预热写到了另一个目录"。所以需要一个在跑的实例。
// 容器里：docker compose exec web node scripts/prewarm-tiles.mjs http://127.0.0.1:3000
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { existsSync } from "node:fs";

try {
  process.loadEnvFile(path.join(process.cwd(), ".env.local"));
} catch {
  /* 没有就算了 */
}

const DATA_DIR = process.env.DATA_DIR ?? path.join(process.cwd(), "data", "runtime");
const argv = process.argv.slice(2);
const base = ((a) => (a.startsWith("--") ? "http://127.0.0.1:3000" : a))(argv[0] ?? "http://127.0.0.1:3000").replace(/\/+$/, "");

function flag(name, dflt) {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split("=")[1] : dflt;
}
const has = (name) => argv.includes(`--${name}`);

/** --zooms=4-12 → [4,5,...,12]；也接受 --zooms=6,8,12 */
function parseZooms(spec) {
  const out = [];
  for (const part of spec.split(",")) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part.trim());
    if (!m) continue;
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    for (let z = Math.min(a, b); z <= Math.max(a, b); z++) out.push(z);
  }
  return [...new Set(out)].filter((z) => z >= 0 && z <= 14).sort((a, b) => a - b);
}

const ZOOMS = parseZooms(flag("zooms", "6-12"));
const RING_FROM = Number(flag("ring", "10")); // 这个级别以上连旁边一圈一起取（图钉常常就在瓦片边缝上）
const MAX_TILES = Number(flag("max", "300")) || 300;
/** 字节预算：瓦片大小差很多（z6 一片可能比 z12 一片大十倍），只数片数不管用 */
const MAX_MB = Number(flag("max-mb", "120")) || 120;
const CONCURRENCY = Number(flag("concurrency", "4")) || 4;

if (!ZOOMS.length) {
  console.error("✗ --zooms 没解析出任何级别");
  process.exit(1);
}

const dbPath = path.join(DATA_DIR, "app.db");
if (!existsSync(dbPath)) {
  console.error(`✗ 找不到数据库：${dbPath}（DATA_DIR 对吗？）`);
  process.exit(1);
}

const db = new DatabaseSync(dbPath, { readOnly: true });
const spots = db
  .prepare("SELECT id, name, lat, lng FROM locations WHERE lat IS NOT NULL AND lng IS NOT NULL")
  .all();
db.close();

if (!spots.length) {
  console.log("（库里还没有带坐标的位置，没东西可预热）");
  process.exit(0);
}

/** 经纬度 → 瓦片号（标准 Web Mercator  XYZ） */
function tileOf(lat, lng, z) {
  const n = 2 ** z;
  const x = Math.floor(((lng + 180) / 360) * n);
  const rad = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
  return { x: Math.min(Math.max(x, 0), n - 1), y: Math.min(Math.max(y, 0), n - 1) };
}

// 去重：全球级别的瓦片大量重叠，不去重的话同一块图能取十几遍
const wanted = new Map(); // "z/x/y" → label
for (const z of ZOOMS) {
  for (const s of spots) {
    const { x, y } = tileOf(s.lat, s.lng, z);
    const span = z >= RING_FROM ? 1 : 0;
    for (let dx = -span; dx <= span; dx++) {
      for (let dy = -span; dy <= span; dy++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= 2 ** z || ny >= 2 ** z) continue;
        const key = `${z}/${nx}/${ny}`;
        if (!wanted.has(key)) wanted.set(key, s.name);
      }
    }
  }
}

const keys = [...wanted.keys()].sort((a, b) => Number(a.split("/")[0]) - Number(b.split("/")[0]));
const list = keys.slice(0, MAX_TILES);

console.log(`位置 ${spots.length} 个 · 缩放 ${ZOOMS.join(",")} · 需取 ${keys.length} 片${keys.length > MAX_TILES ? `（本次先取 ${MAX_TILES} 片）` : ""}`);
if (!list.length) process.exit(0);

let ok = 0;
let failed = 0;
let bytes = 0;
let done = 0;

async function one(key) {
  const url = `${base}/tiles/${key}.pbf`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    bytes += buf.byteLength;
    ok++;
  } catch (err) {
    failed++;
    if (failed <= 5) console.log(`  ✗ ${key} ${err.message}`);
  } finally {
    done++;
    if (done % 25 === 0 || done === list.length) {
      console.log(`  …${done}/${list.length} · 成功 ${ok} · 失败 ${failed} · 已缓存 ${(bytes / 1024 / 1024).toFixed(1)}MB`);
    }
  }
}

let stopped = false;
let cursor = 0;
async function worker() {
  while (cursor < list.length) {
    // 超预算就收手：宁可留几片没暖，也不要把缓存（和那块盘）灌满，
    // 更不要为了预热把访客已经暖好的部分挤掉
    if (bytes > MAX_MB * 1024 * 1024) {
      stopped = true;
      break;
    }
    const key = list[cursor++];
    await one(key);
  }
}
await Promise.all(Array.from({ length: Math.min(CONCURRENCY, list.length) }, worker));

const mb = (bytes / 1024 / 1024).toFixed(1);
// 一片都没成却打"✓"会误导人，单独说清楚
const head = ok === 0 && failed > 0 ? "✗ 一片都没取到" : `${failed && !has("keep-going") ? "⚠" : "✓"} 预热完成`;
console.log(`\n${head}：成功 ${ok} 片 / 失败 ${failed} 片，共 ${mb}MB`);
if (stopped) console.log(`  到字节预算 ${MAX_MB}MB 主动收手了，还剩 ${list.length - done} 片没取（--max-mb 可调）`);
if (keys.length > MAX_TILES) console.log(`  本次只取前 ${MAX_TILES} 片（--max 可调，剩下的多是重叠的高清片）`);
if (failed) {
  console.log("  有失败项。多半是实例没在跑或 BASE_URL 不对；确认一下：curl -sI " + `${base}/tiles/2/1/1.pbf`);
}
console.log(`  提示：缓存有上限（TILE_CACHE_MAX_MB），超了会自动淘汰最久没用的，这里不会把盘写爆。`);
process.exit(failed && !has("keep-going") ? 1 : 0);
