#!/usr/bin/env node
// 备份健康度检查：只回答一个问题——"真出事的时候，我手上有没有能还原的东西"。
//
//   node scripts/backup-health.mjs
//
// 退出码 0 = 正常，1 = 该看一眼（有告警），2 = 硬伤（压根没有快照 / 从没成功推过异地）。
// 设计成能在容器里跑、也能在部署脚本里跑，所以不碰 HTTP，只读本地文件与 .health.json。

import path from "node:path";
import { statSync } from "node:fs";
import { listBackups, readBackupHealth } from "../lib/server/backup.ts";
import { describeTarget, listRemote, syncTargetFromEnv } from "../lib/server/sync.ts";

try {
  process.loadEnvFile(path.join(process.cwd(), ".env.local"));
} catch {
  /* 没有就算了 */
}

const DATA_DIR = process.env.DATA_DIR ?? path.join(process.cwd(), "data", "runtime");
const LOCAL_MAX_HOURS = Number(process.env.BACKUP_HEALTH_LOCAL_HOURS) > 0 ? Number(process.env.BACKUP_HEALTH_LOCAL_HOURS) : 72;
const SYNC_MAX_HOURS = Number(process.env.BACKUP_HEALTH_SYNC_HOURS) > 0 ? Number(process.env.BACKUP_HEALTH_SYNC_HOURS) : 168;

function hoursSince(iso) {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? (Date.now() - t) / 3_600_000 : null;
}
const human = (h) => (h == null ? "从没" : h < 1 ? "不到 1 小时前" : h < 48 ? `${Math.round(h)} 小时前` : `${Math.round(h / 24)} 天前`);

const backups = listBackups(DATA_DIR);
const health = readBackupHealth(DATA_DIR);
let code = 0;
const say = (ok, label, extra = "") => {
  console.log(`${ok ? "✔" : "✘"} ${label}${extra ? `  ${extra}` : ""}`);
  if (!ok) code = Math.max(code, 1);
};

console.log(`数据目录：${DATA_DIR}`);

// 1) 本机快照存不存在
if (!backups.length) {
  console.log("✘ 本机一份快照都没有 —— 先跑 npm run backup");
  code = 2;
} else {
  const newest = backups[0];
  const h = hoursSince(newest.createdAt);
  const ok = h != null && h <= LOCAL_MAX_HOURS;
  say(ok, `本机最近快照 ${human(h)}`, `（${newest.name}，${(newest.bytes / 1024 / 1024).toFixed(1)}MB · ${newest.reason}）`);
  if (!ok) console.log(`  阈值 ${LOCAL_MAX_HOURS} 小时。定时容器没跑？看 docker compose logs backup`);
  const totalMB = backups.reduce((s, b) => s + b.bytes, 0) / 1024 / 1024;
  console.log(`  共 ${backups.length} 份 · 占磁盘 ${totalMB.toFixed(0)}MB`);
}

// 2) 快照能不能真解开（只读第一个包里的 manifest，不落地）
if (backups.length) {
  try {
    const { execFileSync } = await import("node:child_process");
    const raw = execFileSync("tar", ["-xzOf", backups[0].file, "manifest.json"], { maxBuffer: 8 * 1024 * 1024 });
    const m = JSON.parse(raw.toString("utf8"));
    say(true, `最近这份能解开并读出 manifest`, `（媒体 ${m.counts.media} / 位置 ${m.counts.locations} / 文件 ${m.counts.files}）`);
  } catch (err) {
    console.log(`✘ 最近这份快照读不出 manifest —— 包可能坏了：${err.message}`);
    code = 2;
  }
}

// 3) 异地：配了就必须真有副本在，且不能太陈旧
//    .health.json 是这轮才加的，所以"没有记录"不等于"没推过"——
//    直接去看目标端有什么：快照文件名里带着 UTC 时间戳，比"我记得推过"可靠。
let target = null;
try {
  target = syncTargetFromEnv(process.env);
} catch {
  target = null;
}

if (!target) {
  console.log("⚠ 未配置 SYNC_TARGET，站外没有副本（本机磁盘坏了就一起没了）");
  code = Math.max(code, 1);
} else {
  /** 从 backup-2026-12-23T01-51-55_xxxx 这种名字里还原出时间（UTC） */
  const nameTime = (name) => {
    const m = /backup-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})/.exec(name);
    return m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`) : NaN;
  };
  let remote = [];
  let remoteErr = null;
  try {
    remote = await listRemote(target);
  } catch (err) {
    remoteErr = err.message;
  }
  const newest = remote
    .map((r) => ({ name: r.name, t: nameTime(r.name) }))
    .filter((r) => Number.isFinite(r.t))
    .sort((a, b) => b.t - a.t)[0];

  console.log(`异地目标：${describeTarget(target)} · 端上 ${remote.length} 份`);
  if (remoteErr) {
    console.log(`✘ 读不到目标端：${remoteErr}`);
    code = Math.max(code, 1);
  } else if (!newest) {
    console.log("✘ 目标端一份快照都没有 —— 跑 npm run sync");
    code = 2;
  } else {
    const h = (Date.now() - newest.t) / 3_600_000;
    say(h <= SYNC_MAX_HOURS, `异地最新副本 ${human(h)}`, `（${newest.name}）`);
    if (h > SYNC_MAX_HOURS) console.log(`  阈值 ${SYNC_MAX_HOURS} 小时。定时容器没跑？看 docker compose logs backup`);
  }
  if (health.lastSyncError) {
    console.log(`  上次推送失败：${health.lastSyncError}（${human(hoursSince(health.lastSyncErrorAt))}）`);
  }
}

// 4) 口令文件在不在（缺了就只能推明文，或干脆推不动）
const passfile = process.env.BACKUP_PASSFILE?.trim();
if (passfile) {
  const exists = !!statSync(passfile, { throwIfNoEntry: false });
  say(exists, exists ? "已配置快照加密口令文件" : "口令文件读不到", passfile);
  if (!exists) code = Math.max(code, 1);
}

console.log(code === 0 ? "\n✔ 备份链路健康" : code === 2 ? "\n✘ 有硬伤，先别部署" : "\n⚠ 能用，但该看一眼");
process.exit(code);
