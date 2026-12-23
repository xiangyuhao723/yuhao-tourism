// 备份/还原命令行。复用 lib/server/backup.ts，Node 24 直接执行 TS。
// 用法：
//   node scripts/backup.mjs create [--reason=pre-deploy]
//   node scripts/backup.mjs list
//   node scripts/backup.mjs verify <backup文件名>
//   node scripts/backup.mjs restore <backup文件名> --into <目录>   # 落盘还原（目标已有内容会被改名保留）
import path from "node:path";
import { existsSync } from "node:fs";
import {
  createBackup,
  listBackups,
  restoreBackup,
} from "../lib/server/backup.ts";

const DATA_DIR = process.env.DATA_DIR ?? path.join(process.cwd(), "data", "runtime");

const [, , cmd, ...rest] = process.argv;

/** 同时支持 --into=xxx 和 --into xxx 两种写法 */
function parseArgs(args, valueFlags) {
  const opts = {};
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith("--")) {
      positional.push(a);
      continue;
    }
    const [k, v] = a.slice(2).split("=");
    if (v !== undefined) opts[k] = v;
    else if (valueFlags.includes(k) && args[i + 1] && !args[i + 1].startsWith("--")) {
      opts[k] = args[++i];
    } else opts[k] = "true";
  }
  return { opts, positional };
}

const { opts, positional } = parseArgs(rest, ["into", "reason"]);

function resolveArchive(name) {
  if (!name) {
    const all = listBackups(DATA_DIR);
    if (!all.length) throw new Error("还没有任何备份");
    return all[0].file; // 默认最新
  }
  // 直接给路径：可以从异地副本、U 盘拷贝、外部下载的归档还原
  if (name.includes("/") && existsSync(name)) return path.resolve(name);
  const all = listBackups(DATA_DIR);
  const hit = all.find((b) => b.name === name || b.file === name);
  if (!hit) throw new Error(`找不到备份：${name}`);
  return hit.file;
}

if (cmd === "create") {
  const info = await createBackup(DATA_DIR, opts.reason ?? "manual");
  const mb = (info.bytes / 1024 / 1024).toFixed(1);
  console.log(
    `已备份 ${info.name} (${mb}MB)  媒体 ${info.counts.media} / 位置 ${info.counts.locations} / 文件 ${info.counts.files}`,
  );
} else if (cmd === "list") {
  const all = listBackups(DATA_DIR);
  if (!all.length) console.log("（还没有备份）");
  for (const b of all) {
    const mb = (b.bytes / 1024 / 1024).toFixed(1);
    console.log(`${b.name}  ${mb}MB  ${b.createdAt.slice(0, 19)}  ${b.reason}  媒体${b.counts.media}`);
  }
} else if (cmd === "verify") {
  const file = resolveArchive(positional[0]);
  const res = await restoreBackup(file, "", { verifyOnly: true });
  console.log(`${res.ok ? "✓ 完整" : "✗ 有问题"} — ${res.message}`);
  if (!res.ok) process.exit(1);
} else if (cmd === "restore") {
  const file = resolveArchive(positional[0]);
  const into = opts.into;
  if (!into) throw new Error("restore 需要 --into <目录>");
  const res = await restoreBackup(file, path.resolve(into));
  console.log(`${res.ok ? "✓" : "✗"} ${res.message}`);
  if (!res.ok) process.exit(1);
} else {
  console.log(
    "用法：\n  create [--reason=..]\n  list\n  verify [备份名]      （默认最新）\n  restore <备份名|路径> --into <目录>",
  );
  if (cmd) process.exit(1);
}
