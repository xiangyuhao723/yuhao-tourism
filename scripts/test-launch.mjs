// 上线加固这轮的回归测试：瓦片形状校验与缓存淘汰、分享 id 的编码兜底、限流窗口、客户端 IP 的取法。
// 用法： node scripts/test-launch.mjs
//
// 都是纯本地逻辑（不联网、不碰数据库），临时目录用完即删。
// 之所以专门写这个：这轮修的三个 bug（瓦片全 404、Worker 相对地址、中文 id 导致分享页 404）
// 全是"看起来在跑、实际整块功能没通"，只有断言能防止它再被改回去。
// 后来发现限流那条也是同一类：XFF 取了第一段，而 Caddy 是追加——伪造一个头就能绕开。
// 下面「客户端 IP 的取法」那一节就是钉住这件事的。
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, existsSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { cacheFileIn, tilePath, trimCache, listCachedFiles } from "../lib/server/tilecache.ts";
import { matchId } from "../lib/server/ids.ts";
import { clientIp, hit, reset } from "../lib/server/ratelimit.ts";

let pass = 0;
let fail = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    pass++;
  } catch (err) {
    console.log(`  ✗ ${name}\n      ${err.message}`);
    fail++;
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

console.log("瓦片路径形状校验");

check("正常的 z/x/y.pbf 通过", () => {
  const t = tilePath(["2", "1", "1.pbf"]);
  assert(t && t.z === 2 && t.x === 1 && t.y === 1, `解析结果 ${JSON.stringify(t)}`);
});

check("多位数 y 也通过（这曾经把全部瓦片判成非法）", () => {
  for (const y of ["0.pbf", "9.pbf", "16383.pbf", "100.pbf"]) {
    const t = tilePath(["14", "1", y]);
    assert(t, `z14 x1 ${y} 被拒了`);
  }
});

check("后缀不对的一律拒", () => {
  assert(!tilePath(["2", "1", "1"]), "缺 .pbf 应该拒");
  assert(!tilePath(["2", "1", "1.png"]), "png 应该拒");
  assert(!tilePath(["2", "1", "1.pbf.txt"]), "双后缀应该拒");
  assert(!tilePath(["2", "1", ".pbf"]), "没有数字的 .pbf 应该拒");
});

check("目录穿越与超范围的拒", () => {
  assert(!tilePath(["..", "..", "etc.pbf"]), ".. 应该拒");
  assert(!tilePath(["2", "1", "1.pbf", "extra"]), "段数不对应该拒");
  assert(!tilePath(["2", "4", "1.pbf"]), "z2 时 x 最大 3，4 应该拒");
  assert(!tilePath(["2", "1", "4.pbf"]), "z2 时 y 最大 3，4 应该拒");
  assert(!tilePath(["15", "1", "1.pbf"]), "超过最大缩放应该拒");
});

console.log("\n缓存容量上限与淘汰");

const dir = mkdtempSync(path.join(tmpdir(), "yh-tile-test-"));
try {
  /** 造一片缓存：下标 from..to-1，每个 size 字节，mtime 按下标递增（小的最旧） */
  const seed = (from, to, size) => {
    for (let i = from; i < to; i++) {
      const f = cacheFileIn(dir, 6, String(i), `${i}.pbf`);
      mkdirSync(path.dirname(f), { recursive: true });
      writeFileSync(f, Buffer.alloc(size, i));
      const t = new Date(Date.now() - (20 - i) * 60_000); // i 越大越新
      utimesSync(f, t, t);
    }
  };

  check("没超上限时一个都不删", () => {
    seed(0, 4, 1000);
    const r = trimCache(dir, 10_000);
    assert(r.deleted === 0, `删了 ${r.deleted} 个`);
    assert(listCachedFiles(dir).length === 4, "文件数变了");
  });

  check("超上限就淘汰最旧的，清到预算以内", () => {
    seed(4, 8, 1000); // 现在 8 个 × 1000 = 8000
    const r = trimCache(dir, 5000); // 预算 = 5000×0.9 = 4500
    assert(r.deleted >= 4, `只删了 ${r.deleted} 个，没清到预算内`);
    assert(r.bytes <= 4500, `还剩 ${r.bytes} 字节`);
    assert(!existsSync(cacheFileIn(dir, 6, "0", "0.pbf")), "最旧的那个应该被淘汰");
    assert(!existsSync(cacheFileIn(dir, 6, "3", "3.pbf")), "第四旧的也该被淘汰");
    assert(existsSync(cacheFileIn(dir, 6, "7", "7.pbf")), "最新的应该留着");
  });

  check("文件被清空后不留空目录", () => {
    // 0~3 号那一层现在应该整个没了
    assert(!existsSync(path.join(dir, "6", "0")), "空目录 6/0 没被清掉");
    assert(!existsSync(path.join(dir, "6", "3")), "空目录 6/3 没被清掉");
    const left = readdirSync(dir).flatMap((z) => readdirSync(path.join(dir, z)).map((x) => [z, x]));
    for (const [z, x] of left) {
      const n = readdirSync(path.join(dir, z, x)).length;
      assert(n > 0, `目录 ${z}/${x} 是空的，没清掉`);
    }
  });

  check("缓存目录不存在也不炸", () => {
    const r = trimCache(path.join(dir, "nope"), 1000);
    assert(r.deleted === 0 && r.bytes === 0, JSON.stringify(r));
  });
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log("\n分享 id 的编码兜底（page 拿到的是没解码的）");

check("原样能查到就用原样", () => {
  const r = matchId("abc", (id) => (id === "abc" ? { name: "甲" } : null));
  assert(r && r.id === "abc" && r.value.name === "甲", JSON.stringify(r));
});

check("传进来是编码过的也能查到", () => {
  const table = new Map([["loc_京都_伏见稻荷", { name: "京都" }]]);
  const r = matchId("loc_%E4%BA%AC%E9%83%BD_%E4%BC%8F%E8%A7%81%E7%A8%BB%E8%8D%B7", (id) => table.get(id) ?? null);
  assert(r, "编码过的 id 没兜住，分享页会 404");
  assert(r.id === "loc_京都_伏见稻荷", `返回的 id 没被解码：${r.id}`);
});

check("真查不到时返回 null（不能瞎认）", () => {
  const r = matchId("loc_%E4%B8%8D%E5%AD%98%E5%9C%A8", () => null);
  assert(r === null, "不该匹配到东西");
});

check("非法百分号编码不抛错", () => {
  const r = matchId("100%", (id) => (id === "100%" ? { ok: true } : null));
  assert(r && r.id === "100%", JSON.stringify(r));
});

console.log("\n限流窗口");

check("到上限后拒绝，并给出等待秒数", () => {
  const key = `test:${Date.now()}`;
  for (let i = 0; i < 5; i++) assert(hit(key, 5, 60_000).ok, `第 ${i + 1} 次应该放行`);
  const r = hit(key, 5, 60_000);
  assert(!r.ok, "第 6 次应该拒");
  assert(r.retryAfter >= 1 && r.retryAfter <= 60, `retryAfter 不合理：${r.retryAfter}`);
  reset(key);
  assert(hit(key, 5, 60_000).ok, "reset 之后应该重新放行");
});

check("不同 key 互不影响", () => {
  const a = `a:${Date.now()}`;
  const b = `b:${Date.now()}`;
  hit(a, 1, 60_000);
  assert(!hit(a, 1, 60_000).ok, "a 应该已经超了");
  assert(hit(b, 1, 60_000).ok, "b 不该被 a 拖累");
  reset(a);
  reset(b);
});

check("窗口内第二次被拒", () => {
  const key = `w:${Date.now()}`;
  hit(key, 1, 5_000);
  assert(!hit(key, 1, 5_000).ok, "窗口内第 2 次应该拒");
  reset(key);
});

/** 过期这条要真等，用 async 版本 */
async function acheck(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
    pass++;
  } catch (err) {
    console.log(`  ✗ ${name}\n      ${err.message}`);
    fail++;
  }
}

await acheck("窗口过期后重新放行", async () => {
  const key = `exp:${Date.now()}`;
  assert(hit(key, 1, 40).ok, "第 1 次应放行");
  assert(!hit(key, 1, 40).ok, "窗口内第 2 次应被拒");
  await new Promise((r) => setTimeout(r, 80));
  assert(hit(key, 1, 40).ok, "窗口过后仍被拒");
  reset(key);
});

console.log("\n客户端 IP 的取法（取错一段，所有按 IP 的限流都能被一个请求头绕开）");

const req = (headers) => new Request("http://x/", { headers });

check("XFF 取最后一段：那才是反代看到的真实对端", () => {
  // Caddy 对客户端自带的 XFF 是追加，不是覆盖 → 第一段是攻击者写的
  const ip = clientIp(req({ "x-forwarded-for": "1.2.3.4, 203.0.113.9" }));
  assert(ip === "203.0.113.9", `取到的是 ${ip}`);
});

check("每请求换一个伪造前缀，落到的是同一把桶", () => {
  // 这就是曾经真实存在的洞：伪造值在前，8 次/15 分钟的登录限流等于没有
  const a = clientIp(req({ "x-forwarded-for": "1.1.1.1, 203.0.113.9" }));
  const b = clientIp(req({ "x-forwarded-for": "2.2.2.2, 203.0.113.9" }));
  assert(a === b, `两个伪造前缀分到了不同的桶：${a} / ${b}`);
});

check("按同一 IP 计满就真拦得住", () => {
  const real = `spooftest:${Date.now()}`;
  for (let i = 0; i < 5; i++) {
    const ip = clientIp(req({ "x-forwarded-for": `${Math.random()}, ${real}` }));
    assert(hit(`login:${ip}`, 5, 60_000).ok, `第 ${i + 1} 次被误拦`);
  }
  const ip = clientIp(req({ "x-forwarded-for": `9.9.9.9, ${real}` }));
  assert(!hit(`login:${ip}`, 5, 60_000).ok, "第 6 次应该拒——换伪造值不该能续上");
  reset(`login:${real}`);
});

check("反代只写一段时也照用那一段", () => {
  const ip = clientIp(req({ "x-forwarded-for": "203.0.113.10" }));
  assert(ip === "203.0.113.10", ip);
});

check("没有 XFF 就退到 x-real-ip", () => {
  const ip = clientIp(req({ "x-real-ip": "198.51.100.7" }));
  assert(ip === "198.51.100.7", ip);
});

check("XFF 是空的 / 什么都没有 → unknown，不抛错", () => {
  assert(clientIp(req({ "x-forwarded-for": " " })) === "unknown", "空 XFF 应该落 unknown");
  assert(clientIp(req({ "x-forwarded-for": "1.2.3.4, " })) === "unknown", "尾随逗号应该落 unknown");
  assert(clientIp(req({})) === "unknown", "没头部应该落 unknown");
});

console.log(`\n通过 ${pass} · 失败 ${fail}`);
process.exit(fail ? 1 : 0);
