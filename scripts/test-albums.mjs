// 篇章功能的端到端自测。
//
// 测的是"归组是读的时候算的"这套规则本身：
//   没登录不能建 → 建篇章/景点 → 传一张带坐标的测试照片 →
//   景点绑位置后照片自动归入（库里不写指针）→ 手工归入能盖住自动 →
//   一个位置只能绑一个景点 → 删景点照片退回篇章 → 删篇章只断指针、照片一张不少 →
//   私密照片不进前台 → 最后把测试痕迹全部清掉
//
// 请务必在隔离的 DATA_DIR 上跑（别把测试照片传进你真实的库）：
//   DATA_DIR=/tmp/yh-album-data npx next dev /tmp/yh-album-app -p 3101 &
//   BASE_URL=http://localhost:3101 DATA_DIR=/tmp/yh-album-data node scripts/test-albums.mjs
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import sharp from "sharp";

try {
  process.loadEnvFile(path.join(process.cwd(), ".env.local"));
} catch {
  // 没有 .env.local 就走环境变量
}

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const DATA_DIR = process.env.DATA_DIR ?? path.join(process.cwd(), "data", "runtime");
const PASS = process.env.ADMIN_PASSWORD;
if (!PASS) {
  console.error("✗ 没有 ADMIN_PASSWORD，无法登录测试");
  process.exit(1);
}
// 南极中山站附近，不可能和你已有的位置撞上
const TEST = { lat: -68.12, lng: 78.95, placeName: "篇章自测地点（跑完即删）" };

let cookie = "";
let pass = 0;
let fail = 0;

function check(name, ok, extra = "") {
  console.log(ok ? `  ✓ ${name}` : `  ✗ ${name}${extra ? ` — ${extra}` : ""}`);
  if (ok) pass++;
  else fail++;
}

async function api(p, init = {}) {
  const res = await fetch(BASE + p, {
    ...init,
    headers: { ...(init.headers ?? {}), ...(cookie ? { cookie } : {}) },
    cache: "no-store",
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* 非 JSON 响应原样返回 */
  }
  return { status: res.status, json, text };
}

const db = () => new DatabaseSync(path.join(DATA_DIR, "app.db"));
const one = (sql, ...args) => db().prepare(sql).get(...args);

async function waitFor(fn, ms = 30000, step = 800) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, step));
  }
  return null;
}

/** 传一份小图（走分片那条链路，和后台面板一致），返回媒体 id */
async function uploadOne(buf, name, loc) {
  const init = await api("/api/upload/init", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, size: buf.length, lat: loc?.lat ?? null, lng: loc?.lng ?? null, placeName: loc?.name ?? null }),
  });
  if (!init.json?.uploadId) throw new Error(`init 失败：${init.text}`);
  const up = await api(`/api/upload/part?uploadId=${init.json.uploadId}&index=0`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: buf,
  });
  if (up.status >= 400) throw new Error(`分片失败：HTTP ${up.status}`);
  const done = await api("/api/upload/complete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ uploadId: init.json.uploadId }),
  });
  if (!done.json?.accepted) throw new Error(`complete 失败：${done.text}`);
  return done.json.accepted.id;
}

const status = async () => (await api("/api/admin/status")).json;
const rowOf = async (id) => (await status())?.media?.find((m) => m.id === id) ?? null;

// ---------- 0. 登录 ----------
const login = await fetch(`${BASE}/api/admin/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ password: PASS }),
});
cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
if (!cookie) {
  console.error("✗ 登录失败，测试做不了");
  process.exit(1);
}
console.log("登录 ✓");

const mediaBefore = one("SELECT COUNT(*) AS n FROM media").n;
console.log(`开跑：库里已有 ${mediaBefore} 个作品\n`);

// ---------- 1. 权限与参数 ----------
const anon = await fetch(`${BASE}/api/trips`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ title: "没登录也要建?" }),
});
check("没登录建篇章被拒（401）", anon.status === 401, `HTTP ${anon.status}`);
check("空篇章名被拒（400）", (await api("/api/trips", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "  " }) })).status === 400);

const tripA = (await api("/api/trips", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "自测篇 · 北京" }) })).json;
const tripB = (await api("/api/trips", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "自测篇 · 大阪" }) })).json;
check("建了两个篇章", !!tripA?.id && !!tripB?.id);

const secPalace = (await api("/api/sections", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ tripId: tripA.id, title: "故宫" }),
})).json;
const secJingshan = (await api("/api/sections", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ tripId: tripA.id, title: "景山" }),
})).json;
check("篇章下建了两个景点", !!secPalace?.id && !!secJingshan?.id);
check("给不存在的篇章建景点会被拒", (await api("/api/sections", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tripId: "trip_不存在", title: "x" }) })).status === 400);

// ---------- 2. 一张带坐标的测试照片 ----------
const W = 16;
const H = 16;
const raw = Buffer.alloc(W * H * 3);
for (let i = 0; i < raw.length; i++) raw[i] = (i * 7) % 256;
const png = await sharp(raw, { raw: { width: W, height: H, channels: 3 } }).png().toBuffer();
const mediaId = await uploadOne(png, "album-selftest.png", TEST);
const ready = await waitFor(async () => {
  const m = await rowOf(mediaId);
  return m?.status === "ready" && m.locationId ? m : null;
});
check("测试照片传上去并解析完成", !!ready, ready ? "" : "超时没等到 ready");
if (!ready) {
  console.log(`\n通过 ${pass} · 失败 ${fail}`);
  process.exit(1);
}
const locId = ready.locationId;
check("还没绑位置前不属于任何篇章", !ready.tripId && !ready.sectionId, JSON.stringify({ t: ready.tripId, s: ready.sectionId }));

// ---------- 3. 景点绑位置 → 自动归入 ----------
const bind = await api(`/api/sections/${secPalace.id}`, {
  method: "PATCH",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ locationId: locId }),
});
check("景点绑上位置", bind.status === 200, bind.text);
const auto = await rowOf(mediaId);
check("照片自动归进「故宫」", auto?.tripId === tripA.id && auto?.sectionId === secPalace.id, JSON.stringify({ t: auto?.tripId, s: auto?.sectionId }));
check("库里并没有写指针（证明是读的时候算的）", one("SELECT section_id AS s, trip_id AS t FROM media WHERE id = ?", mediaId).s === null);
const front = (await api("/api/map-data")).json;
check("前台数据也带着归属", front?.media?.find((m) => m.id === mediaId)?.tripId === tripA.id);
check("前台带着篇章结构", front?.trips?.some((t) => t.id === tripA.id) && front?.sections?.some((s) => s.id === secPalace.id));

// ---------- 4. 一个位置只能绑一个景点 ----------
const clash = await api("/api/sections", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ tripId: tripB.id, title: "撞车的", locationId: locId }),
});
check("同一位置被两个景点抢时拒掉（409）", clash.status === 409, `${clash.status} ${clash.text}`);
check("拒的时候说清了归在谁下面", typeof clash.json?.error === "string" && clash.json.error.includes("故宫"), clash.json?.error);

// ---------- 5. 手工归入覆盖自动 ----------
const manual = await api(`/api/media/${mediaId}`, {
  method: "PATCH",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ tripId: tripA.id, sectionId: secJingshan.id }),
});
check("手工归到「景山」回包带着新归属", manual.json?.sectionId === secJingshan.id, manual.text);
check("手工优先于自动（虽然这照片的位置还绑在故宫）", (await rowOf(mediaId))?.sectionId === secJingshan.id);
check("库里写了景点指针、篇章留空由景点推出", one("SELECT section_id AS s, trip_id AS t FROM media WHERE id = ?", mediaId).t === null);

const onlyTrip = await api(`/api/media/${mediaId}`, {
  method: "PATCH",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ tripId: tripB.id, sectionId: null }),
});
check("只归篇章也生效", onlyTrip.json?.tripId === tripB.id && !onlyTrip.json?.sectionId, onlyTrip.text);
check("归进别的篇章后不再属于北京篇", (await rowOf(mediaId))?.tripId === tripB.id);

// ---------- 6. 删景点：退回篇章，不删照片 ----------
const delSec = await api("/api/sections/sec_不存在", { method: "DELETE" });
check("乱 id 删景点报 404", delSec.status === 404, `${delSec.status}`);
await api(`/api/media/${mediaId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tripId: tripA.id, sectionId: secJingshan.id }) });
const secDel = await api(`/api/sections/${secJingshan.id}`, { method: "DELETE" });
check("删掉「景山」后照片退回篇章、没分景点", secDel.json?.backToTrip === 1 && (await rowOf(mediaId))?.tripId === tripA.id && !(await rowOf(mediaId))?.sectionId, secDel.text);
check("照片本身还在（删景点不删作品）", !!one("SELECT id FROM media WHERE id = ?", mediaId));

// ---------- 7. 私密照片不进前台 ----------
await api(`/api/media/${mediaId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ visibility: "private" }) });
check("设为私密后前台数据里没有它", !(await api("/api/map-data")).json?.media?.some((m) => m.id === mediaId));
check("后台仍然看得见", !!(await rowOf(mediaId)));
await api(`/api/media/${mediaId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ visibility: "public" }) });

// ---------- 8. 删篇章：断指针，照片一张不少 ----------
const delTrip = await api(`/api/trips/${tripA.id}`, { method: "DELETE" });
check("删篇章说清动了几个指针", delTrip.json?.detachedMedia >= 1 && delTrip.json?.removedSections === 1, delTrip.text);
const after = await rowOf(mediaId);
check("照片还在，只是不再属于任何篇章", !!after && !after.tripId && !after.sectionId, JSON.stringify({ t: after?.tripId, s: after?.sectionId }));
check("位置行也没被牵连", !!one("SELECT id FROM locations WHERE id = ?", locId));
check("库里 trips/sections 只剩另一个篇章", one("SELECT COUNT(*) AS n FROM trips").n === 1 && one("SELECT COUNT(*) AS n FROM sections").n === 0);

// ---------- 9. 收尾：把测试痕迹全部清掉 ----------
await api(`/api/trips/${tripB.id}`, { method: "DELETE" });
const del = await api(`/api/media/${mediaId}`, { method: "DELETE" });
check("删掉测试照片", del.status === 200, del.text);
check("作品数回到开跑前", one("SELECT COUNT(*) AS n FROM media").n === mediaBefore);
check("篇章/景点表清空", one("SELECT COUNT(*) AS n FROM trips").n === 0 && one("SELECT COUNT(*) AS n FROM sections").n === 0);

console.log(`\n通过 ${pass} · 失败 ${fail}`);
process.exit(fail ? 1 : 0);
