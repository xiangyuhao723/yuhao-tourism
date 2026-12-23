// 分片上传的端到端自测。
//
// 只碰自己刚造的那个测试大文件，绝不改你已有的作品：
//   造一个 >60MB 的 PNG（老接口会直接拒收的尺寸）→ 走 init/part/complete
//   → 核对拼出来的字节和源文件一模一样 → 等它解析完进库 → 核对几处失败路径
//   → 删掉这个测试作品并核对临时目录已清空
//
// 用法（先确保 dev 服务器在跑）：
//   node scripts/test-chunk-upload.mjs
//   BASE_URL=http://localhost:3100 node scripts/test-chunk-upload.mjs
import crypto from "node:crypto";
import path from "node:path";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import sharp from "sharp";

try {
  process.loadEnvFile(path.join(process.cwd(), ".env.local"));
} catch {
  // 没有 .env.local 就走环境变量
}

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const DATA_DIR = process.env.DATA_DIR ?? path.join(process.cwd(), "data", "runtime");
const UPLOAD_DIR = path.join(DATA_DIR, "uploads");
const PASS = process.env.ADMIN_PASSWORD;
if (!PASS) {
  console.error("✗ .env.local 里没有 ADMIN_PASSWORD，无法登录测试");
  process.exit(1);
}

// 坐标选一个不可能和你现有位置重合的地方（南极中山站）
const TEST = { lat: -69.37, lng: 76.37, placeName: "分片上传自测（可删）" };
const TARGET_BYTES = 70 * 1024 * 1024;

let cookie = "";
let pass = 0;
let fail = 0;

function check(name, ok, extra = "") {
  if (ok) {
    console.log(`  ✓ ${name}`);
    pass++;
  } else {
    console.log(`  ✗ ${name}${extra ? ` — ${extra}` : ""}`);
    fail++;
  }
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

async function sendPart(uploadId, index, blob) {
  return api(`/api/upload/part?uploadId=${uploadId}&index=${index}`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: blob,
  });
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
  console.error("✗ 登录失败，测试没法做");
  process.exit(1);
}

const mediaBefore = (await api("/api/admin/status")).json?.media?.length ?? 0;

// ---------- 2. 造一个老接口一定拒收的大文件 ----------
console.log("\n造测试大文件（随机噪声 PNG，压缩率≈原始字节）…");
const H = 4096;
const W = Math.ceil(TARGET_BYTES / 3 / H);
const raw = Buffer.allocUnsafe(W * H * 3);
crypto.randomFillSync(raw);
const big = await sharp(raw, { raw: { width: W, height: H, channels: 3 } })
  .png({ compressionLevel: 0 })
  .toBuffer();
const sha = crypto.createHash("sha256").update(big).digest("hex");
console.log(`  ${big.length >= 1024 * 1024 ? "" : "（偏小，换尺寸）"}尺寸 ${(big.length / 1024 / 1024).toFixed(1)}MB · ${W}x${H} · sha256 ${sha.slice(0, 12)}…`);
check("测试文件确实超过老接口的 60MB 上限", big.length > 60 * 1024 * 1024, `实际 ${(big.length / 1024 / 1024).toFixed(1)}MB`);

// ---------- 3. init ----------
const init = await api("/api/upload/init", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ name: "chunk-selftest.png", size: big.length, ...TEST }),
});
const { uploadId, chunkBytes, parts } = init.json ?? {};
check("init 返回 200", init.status === 200, `${init.status}：${init.text?.slice(0, 160)}`);
check("分片参数合理", !!uploadId && chunkBytes === 8 * 1024 * 1024 && parts === Math.ceil(big.length / chunkBytes), JSON.stringify(init.json));
console.log(`  会话 ${uploadId}：${parts} 片 × ${chunkBytes / 1024 / 1024}MB`);

// ---------- 4. 一片一片发（倒序发，验证服务端按片号拼接） ----------
const order = Array.from({ length: parts }, (_, i) => i).reverse();
let sent = 0;
const t0 = Date.now();
for (const i of order) {
  const slice = big.subarray(i * chunkBytes, Math.min(big.length, (i + 1) * chunkBytes));
  const res = await sendPart(uploadId, i, slice);
  if (res.status !== 200) {
    check(`第 ${i + 1} 片上传成功`, false, `${res.status}：${res.text?.slice(0, 160)}`);
    break;
  }
  sent += slice.length;
  if ((i + 1) % 4 === 0 || i === 0) process.stdout.write(`  …已发 ${sent}/${big.length} 字节\n`);
}
check("全部片号都被接收", sent === big.length, `收到 ${sent}/${big.length}`);
check("分片落在 data/runtime/uploads 下", !!uploadId && existsSync(path.join(UPLOAD_DIR, uploadId)));

// 同一个片号重发一次（覆盖写），不应改变总大小
const again = await sendPart(uploadId, 0, big.subarray(0, chunkBytes));
check("同片号重发是覆盖而非追加", again.status === 200, `${again.status}`);

// ---------- 5. 失败路径 ----------
const tooBig = await sendPart(uploadId, 1, Buffer.alloc(chunkBytes + 1));
check("单片超过 8MB 被拒", tooBig.status === 400, `${tooBig.status}：${tooBig.text?.slice(0, 120)}`);
const badIndex = await sendPart(uploadId, parts + 5, Buffer.from("x"));
check("越界片号被拒", badIndex.status === 400, `${badIndex.status}`);
const noAuth = await fetch(`${BASE}/api/upload/part?uploadId=${uploadId}&index=0`, { method: "POST", body: Buffer.from("x") });
check("没登录不能塞分片", noAuth.status === 401, `${noAuth.status}`);
const noSuch = await api("/api/upload/complete", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ uploadId: "deadbeefdeadbeefdead" }),
});
check("乱填会话 id 会被拒", noSuch.status === 404, `${noSuch.status}`);

// ---------- 6. complete：拼回原文件 ----------
const done = await api("/api/upload/complete", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ uploadId }),
});
const mine = done.json?.accepted;
check("complete 返回 200", done.status === 200 && !!mine, `${done.status}：${done.text?.slice(0, 200)}`);
console.log(`  用 ${(Date.now() - t0) / 1000}s，作品 ${mine?.id}`);

const st = await api("/api/admin/status");
const row = (st.json?.media ?? []).find((m) => m.id === mine?.id);
check("库里多了一条记录", !!row, "status 接口没返回这条");
check("手动指定的坐标按 init 参数落库", !!row && Math.abs(row.lat - TEST.lat) < 1e-6 && Math.abs(row.lng - TEST.lng) < 1e-6, row ? `${row.lat},${row.lng}` : "无记录");

// 直接以只读方式看一眼库里记的 original 字节数
let recordedBytes = 0;
try {
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(path.join(DATA_DIR, "app.db"), { readOnly: true });
  const f = db
    .prepare("SELECT bytes FROM media_files WHERE media_id = ? AND variant = 'original'")
    .get(String(mine?.id));
  recordedBytes = Number(f?.bytes ?? 0);
  db.close();
} catch (err) {
  console.log(`      读库失败：${err.message}`);
}
check("media_files 记的 original 字节数与源文件一致", recordedBytes === big.length, `${recordedBytes} vs ${big.length}`);

const mediaRoot = path.join(DATA_DIR, "media");
const found = readdirSync(mediaRoot, { recursive: true, encoding: "utf8" }).find(
  (f) => String(f).includes(String(mine?.id)) && String(f).endsWith("original.png"),
);
const abs = found ? path.join(mediaRoot, String(found)) : null;
check("磁盘上找到了拼出来的 original.png", !!abs, "没有该路径");
const same = abs && crypto.createHash("sha256").update(readFileSync(abs)).digest("hex") === sha;
check("拼出来的文件与源文件逐字节相同（sha256 一致）", !!same, abs ? `见 ${abs}` : "无文件");
check("会话目录已清空", !existsSync(path.join(UPLOAD_DIR, String(uploadId))));

// ---------- 7. 能正常走完解析 ----------
const ready = await waitFor(async () => {
  const s = await api("/api/admin/status");
  const m = (s.json?.media ?? []).find((x) => x.id === mine?.id);
  return !!(m && m.status === "ready" && m.locationId);
}, 90000);
check("大文件也能解析完成并归到手动指定的位置", ready);

// ---------- 8. 收尾：删掉测试作品 ----------
const del = await api(`/api/media/${mine.id}`, { method: "DELETE" });
check("删掉了这个测试作品", del.status === 200, `${del.status}：${del.text?.slice(0, 160)}`);
const after = await api("/api/admin/status");
const untouched = (after.json?.media ?? []).filter((m) => m.id !== mine.id).length;
check(`你原有的 ${mediaBefore} 个作品一个没少（现在 ${untouched} 个）`, untouched === mediaBefore);
const leftover = existsSync(UPLOAD_DIR) ? readdirSync(UPLOAD_DIR) : [];
check("data/runtime/uploads 下没留垃圾", leftover.length === 0, leftover.join(", "));
if (leftover.length === 0) rmSync(UPLOAD_DIR, { recursive: true, force: true });

console.log("\n（删除会自动留一份回滚快照在 data/runtime/backups，可以自行删掉）");
console.log(`\n通过 ${pass} 项，失败 ${fail} 项。`);
process.exit(fail ? 1 : 0);
