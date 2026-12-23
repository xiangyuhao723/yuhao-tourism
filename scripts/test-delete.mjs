// 删除功能的端到端自测。
//
// 它只会删除**自己刚上传的那张测试图**，绝不碰你已有的作品：
//   上传 → 等处理完成 → 删除 → 核对"记录/文件/位置计数都清了" → 核对删前自动快照里
//   还留着这张 → 从那份快照还原到临时目录验证可回滚 → 清理临时目录
//
// 用法（先确保 dev 服务器在跑）：
//   node scripts/test-delete.mjs
//   BASE_URL=http://localhost:3100 node scripts/test-delete.mjs
import path from "node:path";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, rmSync } from "node:fs";
import sharp from "sharp";

try {
  process.loadEnvFile(path.join(process.cwd(), ".env.local"));
} catch {
  // 没有 .env.local 就走环境变量
}

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const DATA_DIR = process.env.DATA_DIR ?? path.join(process.cwd(), "data", "runtime");
const BACKUP_DIR = path.join(DATA_DIR, "backups");
const PASS = process.env.ADMIN_PASSWORD;
if (!PASS) {
  console.error("✗ .env.local 里没有 ADMIN_PASSWORD，无法登录测试");
  process.exit(1);
}

// 测试图放在一个不可能和你现有位置重合的坐标（苏黎世）
const TEST = { lat: 47.31, lng: 8.55, placeName: "自测临时地点（可删）" };

let cookie = "";
let pass = 0;
let fail = 0;
const createdIds = [];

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

function check(name, ok, extra = "") {
  if (ok) {
    console.log(`  ✓ ${name}`);
    pass++;
  } else {
    console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ""}`);
    fail++;
  }
}

async function waitFor(predicate, ms, step = 700) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await predicate()) return true;
    await new Promise((r) => setTimeout(r, step));
  }
  return false;
}

// ---------- 1. 登录 ----------
const login = await fetch(`${BASE}/api/admin/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ password: PASS }),
});
cookie = (login.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
console.log("登录", login.status, cookie ? "✓ 拿到会话 cookie" : "✗ 没拿到 cookie");
if (login.status !== 200 || !cookie) {
  console.error("✗ 登录失败，后面的测试没法做（口令不对？先手动登录一次看看）");
  process.exit(1);
}

// ---------- 2. 记录初始状态 ----------
const before = await api("/api/admin/status");
const mediaBefore = before.json?.media?.length ?? 0;
const mapBefore = await api("/api/map-data");
const locBefore = mapBefore.json?.locations?.length ?? 0;

// ---------- 3. 上传一张测试图 ----------
const jpeg = await sharp({
  create: { width: 80, height: 60, channels: 3, background: { r: 40, g: 90, b: 160 } },
}).jpeg({ quality: 80 }).toBuffer();

const form = new FormData();
form.append("files", new File([jpeg], "delete-selftest.jpg", { type: "image/jpeg" }));
form.append("lat", String(TEST.lat));
form.append("lng", String(TEST.lng));
form.append("placeName", TEST.placeName);
const up = await fetch(`${BASE}/api/upload`, { method: "POST", body: form, headers: { cookie } });
const upBody = await up.json().catch(() => ({}));
const mine = (upBody.accepted ?? [])[0];
if (!mine) {
  console.error(`✗ 上传被拒：${JSON.stringify(upBody.rejected ?? upBody)}`);
  process.exit(1);
}
createdIds.push(mine.id);
console.log(`\n已上传测试作品 ${mine.id}\n`);

// ---------- 4. 等它处理完并归位 ----------
const ready = await waitFor(async () => {
  const s = await api("/api/admin/status");
  const m = (s.json?.media ?? []).find((x) => x.id === mine.id);
  return !!(m && m.status === "ready" && m.locationId);
}, 40000);
check("上传后被解析并归到某个位置", ready);
const afterAdd = await api("/api/map-data");
const myLocation = (afterAdd.json?.locations ?? []).find(
  (l) => Math.abs(l.lat - TEST.lat) < 0.01 && Math.abs(l.lng - TEST.lng) < 0.01,
);
check("新位置出现在地图上", !!myLocation, "按坐标没找到");
const myDir = readdirSync(path.join(DATA_DIR, "media"), { recursive: true, encoding: "utf8" }).find(
  (f) => String(f).includes(mine.id),
);
check("磁盘上有这个作品的文件", !!myDir, "找不到含该 id 的路径");

// ---------- 5. 删除（服务端应先自动打快照） ----------
const backupsBefore = existsSync(BACKUP_DIR)
  ? new Set(readdirSync(BACKUP_DIR).filter((f) => f.endsWith(".tar.gz")))
  : new Set();
const del = await api(`/api/media/${mine.id}`, { method: "DELETE" });
check("删除接口返回 200", del.status === 200, `实际 ${del.status}：${del.text?.slice(0, 160)}`);
const backupName = del.json?.backup ?? "";
check("响应里带回了回滚快照名", !!backupName, JSON.stringify(del.json));
check("报告清理了至少一个文件", (del.json?.removedFiles ?? 0) >= 1, `removedFiles=${del.json?.removedFiles}`);
check("位置被判定删空", del.json?.locationEmptied === true, `locationEmptied=${del.json?.locationEmptied}`);

// ---------- 6. 核对删干净了 ----------
const st2 = await api("/api/admin/status");
const goneFromDb = !(st2.json?.media ?? []).some((m) => m.id === mine.id);
check("数据库里已经没有这条记录", goneFromDb);
const map2 = await api("/api/map-data");
const goneFromMap = !(map2.json?.locations ?? []).some((l) => l.id === myLocation?.id);
check("地图上这个位置不再出现", goneFromMap);
const stillOnDisk = readdirSync(path.join(DATA_DIR, "media"), { recursive: true, encoding: "utf8" }).some((f) =>
  String(f).includes(mine.id),
);
check("磁盘上这个作品的文件已清掉", !stillOnDisk, "还有残留文件");
const untouched = (st2.json?.media ?? []).filter((m) => !createdIds.includes(m.id)).length;
check(
  `你原有的 ${mediaBefore} 个作品一个没少（现在 ${untouched} 个）`,
  untouched === mediaBefore,
  `期望 ${mediaBefore}，实际 ${untouched}`,
);

// ---------- 7. 删前那份快照能不能救回来 ----------
const snapPath = path.join(BACKUP_DIR, backupName);
check("那份快照文件真实存在", existsSync(snapPath), snapPath);
let containsMine = false;
try {
  const listing = execFileSync("tar", ["-tzf", snapPath], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  containsMine = listing.includes(mine.id);
} catch (err) {
  console.log(`      读快照失败：${err.message}`);
}
check("快照里还留着被删的作品（证明可回滚）", containsMine);

const restoreDir = path.join(DATA_DIR, ".delete-selftest-restore");
rmSync(restoreDir, { recursive: true, force: true });
try {
  const { restoreBackup } = await import("../lib/server/backup.ts");
  const res = await restoreBackup(snapPath, restoreDir);
  check("从那份快照能完整还原", res.ok, res.message);
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(path.join(restoreDir, "app.db"), { readOnly: true });
  const back = db.prepare("SELECT COUNT(*) AS c FROM media WHERE id = ?").get(mine.id);
  check("还原出来的库里能找到被删的那条", Number(back.c) === 1, `找到 ${back.c} 条`);
  db.close();
} catch (err) {
  check("从那份快照能完整还原", false, err.message);
} finally {
  rmSync(restoreDir, { recursive: true, force: true });
}

// ---------- 8. 收尾 ----------
const backupsAfter = existsSync(BACKUP_DIR)
  ? readdirSync(BACKUP_DIR).filter((f) => f.endsWith(".tar.gz")).length
  : 0;
const finalMap = await api("/api/map-data");
console.log(
  `\n收尾核对：位置 ${locBefore} → ${finalMap.json?.locations?.length ?? "?"}；` +
    `本地快照 ${backupsBefore.size} → ${backupsAfter} 份；临时还原目录已清理 ${!existsSync(restoreDir)}`,
);
console.log(`\n通过 ${pass} 项，失败 ${fail} 项。`);
if (fail) console.log("（失败项都在上面；你的既有作品是否受影响见上一条核对）");
process.exit(fail ? 1 : 0);
