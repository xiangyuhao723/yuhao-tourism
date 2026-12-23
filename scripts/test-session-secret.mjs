// 会话密钥规则的回归测试：生产环境不许用兜底值，开发环境照旧。
// 用法： node scripts/test-session-secret.mjs
import { sessionSecret, sessionSecretStatus } from "../lib/server/session.ts";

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

/** 断言某段代码抛错，且错误信息里含关键词 */
function expectThrow(fn, keyword) {
  let threw = false;
  try {
    fn();
  } catch (err) {
    threw = true;
    if (!String(err.message).includes(keyword)) {
      throw new Error(`报错信息里没有「${keyword}」：${err.message}`);
    }
  }
  if (!threw) throw new Error("本该报错，却成功了");
}

check("生产环境缺 SESSION_SECRET → 判定为不可用", () => {
  const s = sessionSecretStatus({ NODE_ENV: "production" });
  if (s.ok) throw new Error("应该判为不可用");
  if (!s.reason?.includes("SESSION_SECRET")) throw new Error(`理由没提到 SESSION_SECRET：${s.reason}`);
});

check("生产环境缺 SESSION_SECRET → 取密钥直接抛错（不会用兜底值）", () => {
  expectThrow(() => sessionSecret({ NODE_ENV: "production" }), "SESSION_SECRET");
});

check("生产环境 SESSION_SECRET 太短（8 字符）→ 不可用", () => {
  const s = sessionSecretStatus({ NODE_ENV: "production", SESSION_SECRET: "short-pass" });
  if (s.ok) throw new Error("应该判为不可用");
  if (!s.reason?.includes("太短")) throw new Error(`理由不对：${s.reason}`);
});

check("生产环境 SESSION_SECRET 长度够（32 字符）→ 可用", () => {
  const s = sessionSecretStatus({
    NODE_ENV: "production",
    SESSION_SECRET: "0123456789abcdef0123456789abcdef",
  });
  if (!s.ok) throw new Error(`应该可用：${s.reason}`);
});

check("生产环境取值时用的是配置值，不是兜底值", () => {
  const v = "0123456789abcdef0123456789abcdef";
  const got = sessionSecret({ NODE_ENV: "production", SESSION_SECRET: v });
  if (got !== v) throw new Error("取到的不是配置的值");
});

check("开发环境缺配置 → 可用（本地开发不受影响）", () => {
  const s = sessionSecretStatus({ NODE_ENV: "development" });
  if (!s.ok) throw new Error(`应该可用：${s.reason}`);
});

check("开发环境缺配置 → 用兜底值 dev-only-secret", () => {
  const got = sessionSecret({ NODE_ENV: "development" });
  if (got !== "dev-only-secret") throw new Error(`兜底值变了：${got}`);
});

check("开发环境配了短值也照用（不拦着本地）", () => {
  const got = sessionSecret({ NODE_ENV: "development", SESSION_SECRET: "abc" });
  if (got !== "abc") throw new Error("开发环境不该拦");
});

check("空格会被去掉（粘贴口令时的换行/空格不算错）", () => {
  const got = sessionSecret({ NODE_ENV: "production", SESSION_SECRET: "  0123456789abcdef0123456789abcdef  " });
  if (got !== "0123456789abcdef0123456789abcdef") throw new Error(`没去空白：${got}`);
});

console.log(`\n通过 ${pass} 项，失败 ${fail} 项。`);
process.exit(fail ? 1 : 0);
