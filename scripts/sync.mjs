// 异地同步命令行。复用 lib/server/sync.ts，Node 24 直接执行 TS。
// 用法：
//   node scripts/sync.mjs check     查看当前配置的同步目标与依赖工具
//   node scripts/sync.mjs list      列出目标端已有的快照
//   node scripts/sync.mjs push      把本地已有快照推到目标端（只补传缺的，按 keep 清理旧的）
//   node scripts/sync.mjs auto      先新建一份快照，再推上去（适合挂定时任务）
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createBackup, encryptFile, passphraseFromEnv, recordHealth } from "../lib/server/backup.ts";
import {
  listRemote,
  syncBackups,
  syncTargetFromEnv,
  describeTarget,
} from "../lib/server/sync.ts";

// 项目根目录下的 .env.local 里可能放着 SYNC_* 配置，CLI 也要读
try {
  process.loadEnvFile(path.join(process.cwd(), ".env.local"));
} catch {
  // 没有 .env.local 就算了，全走环境变量
}

const DATA_DIR = process.env.DATA_DIR ?? path.join(process.cwd(), "data", "runtime");

function toolExists(cmd) {
  try {
    execFileSync("which", [cmd], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function resolveTarget() {
  try {
    return syncTargetFromEnv(process.env);
  } catch (err) {
    console.error(`✗ ${err.message}`);
    console.error(
      "  提示：在 .env.local 里加一行，例如\n" +
        '    SYNC_TARGET=dir\n' +
        "    SYNC_DIR=/Volumes/移动硬盘/yuhao-backups",
    );
    process.exit(1);
  }
}

/**
 * 有口令就加密推送：站外那份必须是密文，否则等于把全部原图和 GPS 摆在别人能读的地方。
 * 没配置口令也允许同步，但会在结果里明确警告。
 */
function encryptHook() {
  try {
    const pass = passphraseFromEnv(process.env);
    if (!pass) return null;
    return (src, dst) => encryptFile(src, dst, pass);
  } catch (err) {
    console.error(`✗ ${err.message}`);
    process.exit(1);
  }
}

const [, , cmd, ...rest] = process.argv;

/** 把这次同步的结果记进 backups/.health.json，供后台与部署检查判定"异地到底还在不在更新" */
function recordSyncResult(res) {
  recordHealth(
    DATA_DIR,
    res.ok
      ? {
          lastSyncAt: new Date().toISOString(),
          lastSyncTarget: res.target,
          lastSyncPushed: res.pushed.length,
          lastSyncRemote: res.remote.length,
          lastSyncError: undefined,
          lastSyncErrorAt: undefined,
        }
      : { lastSyncTarget: res.target, lastSyncError: res.message, lastSyncErrorAt: new Date().toISOString() },
  );
}

/** 同时支持 --keep=N 和 --keep N 两种写法 */
function getArg(name) {
  const eq = rest.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
  if (eq !== undefined) return eq;
  const i = rest.findIndex((a) => a === `--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
}

if (cmd === "check") {
  const target = resolveTarget();
  const keep = Number(process.env.SYNC_KEEP) > 0 ? Number(process.env.SYNC_KEEP) : 10;
  console.log(`目标：${describeTarget(target)}`);
  console.log(`保留：最近 ${keep} 份`);
  if (target.kind === "rsync") {
    console.log(`rsync：${toolExists("rsync") ? "✓ 已安装" : "✗ 未安装（brew install rsync）"}`);
    console.log(`ssh  ：${toolExists("ssh") ? "✓ 已安装" : "✗ 未安装"}`);
  }
  if (target.kind === "r2") {
    console.log(`aws  ：${toolExists("aws") ? "✓ 已安装" : "✗ 未安装（brew install awscli）"}`);
    console.log("R2 需要一套 R2 API Token 里的 Access Key ID / Secret Access Key，");
    console.log("并先 `aws s3 ls --endpoint-url <endpoint>` 确认桶可访问。");
  }
  console.log(`本地  ：${DATA_DIR}/backups`);
  let passInfo = "⚠️ 未配置 BACKUP_PASSFILE，站外快照是明文";
  try {
    if (passphraseFromEnv(process.env)) passInfo = "✓ 已配置口令文件，站外快照加密推送";
  } catch (err) {
    passInfo = `✗ ${err.message}`;
  }
  console.log(`加密  ：${passInfo}`);
} else if (cmd === "list") {
  const target = resolveTarget();
  const remote = await listRemote(target);
  if (!remote.length) console.log("（目标端还没有快照）");
  for (const r of remote) {
    console.log(`${r.name}  ${(r.bytes / 1024 / 1024).toFixed(1)}MB`);
  }
} else if (cmd === "push") {
  const target = resolveTarget();
  const res = await syncBackups(DATA_DIR, target, {
    keep: Number(getArg("keep")) || undefined,
    encrypt: encryptHook(),
  });
  recordSyncResult(res);
  console.log(`${res.ok ? "✓" : "✗"} ${res.message}`);
  for (const p of res.pushed) console.log(`  + ${p}`);
  for (const p of res.pruned) console.log(`  - ${p}（清理）`);
  if (!res.ok) process.exit(1);
} else if (cmd === "auto") {
  const target = resolveTarget();
  const info = await createBackup(DATA_DIR, "cron");
  console.log(`已备份 ${info.name} (${(info.bytes / 1024 / 1024).toFixed(1)}MB)`);
  const res = await syncBackups(DATA_DIR, target, { encrypt: encryptHook() });
  recordSyncResult(res);
  console.log(`${res.ok ? "✓" : "✗"} ${res.message}`);
  for (const p of res.pushed) console.log(`  + ${p}`);
  for (const p of res.pruned) console.log(`  - ${p}（清理）`);
  if (!res.ok) process.exit(1);
} else {
  console.log("用法：\n  check\n  list\n  push [--keep=N]\n  auto   （先备份再推送）");
  if (cmd) process.exit(1);
}
