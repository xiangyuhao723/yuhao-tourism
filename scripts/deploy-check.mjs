#!/usr/bin/env node
/**
 * 上线自检：把"线上该有的样子"逐条打一遍，缺哪条一眼看见。
 *
 *   node scripts/deploy-check.mjs https://你的域名
 *
 * 只读请求，不改任何数据。退出码 0 = 全过，1 = 有硬伤。
 */
import { readFileSync } from "node:fs";

const base = (process.argv[2] || process.env.SITE_URL || "http://localhost:3000").replace(/\/+$/, "");
const strict = process.argv.includes("--strict");

/** 每条：名字、路径、期望状态码、额外检查 */
const checks = [
  { name: "首页", path: "/", expect: 200, body: /data-theme="/ },
  { name: "地图数据", path: "/api/map-data", expect: 200, json: (d) => Array.isArray(d.locations) && Array.isArray(d.media) },
  { name: "时间线", path: "/timeline", expect: 200 },
  { name: "后台登录页", path: "/admin", expect: 200 },
  { name: "后台接口未登录应拒", path: "/api/admin/status", expect: 401 },
  { name: "机器人规则", path: "/robots.txt", expect: 200, optional: true },
  { name: "站点地图", path: "/sitemap.xml", expect: 200, optional: true },
  { name: "瓦片同域反代", path: "/tiles/2/1/1.pbf", expect: 200, optional: true },
];

const HEADERS = [
  "strict-transport-security",
  "x-content-type-options",
  "referrer-policy",
  "x-frame-options",
];

let failed = 0;
let warned = 0;

function line(ok, label, extra = "") {
  console.log(`${ok ? "✔" : "✘"} ${label}${extra ? `  ${extra}` : ""}`);
}

for (const c of checks) {
  try {
    const res = await fetch(base + c.path, { redirect: "follow" });
    const text = await res.text();
    let ok = res.status === c.expect;
    let extra = `（HTTP ${res.status}，期望 ${c.expect}）`;
    if (ok && c.body && !c.body.test(text)) {
      ok = false;
      extra = "（内容不对）";
    }
    if (ok && c.json) {
      let d;
      try {
        d = JSON.parse(text);
      } catch {
        ok = false;
        extra = "（不是合法 JSON）";
      }
      if (ok && !c.json(d)) {
        ok = false;
        extra = "（字段不对）";
      }
    }
    if (!ok && c.optional) {
      warned++;
      line(false, `${c.name}（可选项）`, extra);
    } else if (!ok) {
      failed++;
      line(false, c.name, extra);
    } else {
      line(true, c.name);
    }
  } catch (err) {
    if (c.optional) {
      warned++;
      line(false, `${c.name}（可选项）`, `（${err.message}）`);
    } else {
      failed++;
      line(false, c.name, `（${err.message}）`);
    }
  }
}

// 安全响应头（至少要有一处反代或应用层给出来）
try {
  const res = await fetch(base + "/", { redirect: "follow" });
  const missing = HEADERS.filter((h) => !res.headers.get(h));
  if (missing.length) {
    warned++;
    line(false, "安全响应头", `（缺 ${missing.join("、")}）`);
  } else {
    line(true, "安全响应头");
  }
} catch {
  warned++;
  line(false, "安全响应头", "（首页取不到）");
}

// 生产环境不该出现的东西
if (!base.startsWith("https://")) {
  warned++;
  line(false, "HTTPS", "（上线必须是 https）");
} else {
  line(true, "HTTPS");
}

// 顺带把生产 env 的关键项核对一遍（只在仓库根目录跑得到）。
// 这段必须排在退出判定**之前**——有硬伤时恰恰最需要知道"SESSION_SECRET 是不是忘了填"。
try {
  const env = readFileSync(".env.production", "utf8");
  const value = (k) => new RegExp(`^${k}=(.*)$`, "m").exec(env)?.[1]?.trim() ?? "";
  const miss = [];
  if (!value("ADMIN_PASSWORD")) miss.push("ADMIN_PASSWORD 没填（后台进不去）");
  if (value("SESSION_SECRET").length < 16) miss.push("SESSION_SECRET 没填或短于 16 字符（生产环境后台会整体停用）");
  if (!value("AMAP_KEY")) miss.push("AMAP_KEY 没填（地名搜索会 503）");
  if (!value("SITE_URL")) miss.push("SITE_URL 没填（分享卡片与 sitemap 里的绝对地址靠它）");
  if (!value("SYNC_TARGET")) miss.push("SYNC_TARGET 没填（快照没有站外副本）");
  if (miss.length) {
    warned++;
    line(false, ".env.production", `（${miss.join("；")}）`);
  } else {
    line(true, ".env.production 关键项都填了");
  }
} catch {
  /* 不是在部署机上跑，跳过 */
}

// --strict：把"提醒"也算成不通过（正式验收时用；第一次上线建议用）
const hardFail = failed + (strict ? warned : 0);

console.log("");
if (hardFail) {
  console.log(`✘ ${failed} 项没通过${warned ? `，另有 ${warned} 项提醒${strict ? "（--strict：按不通过算）" : ""}` : ""}`);
  console.log("  备份链路本身的健康度另跑：node scripts/backup-health.mjs");
  process.exit(1);
}
console.log(`✔ 全部通过${warned ? `（${warned} 项提醒）` : ""}`);
