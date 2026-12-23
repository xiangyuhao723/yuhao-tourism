import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { copyFileSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";

const run = promisify(execFile);

/**
 * 异地同步：把本地快照推到机器之外的地方。
 *
 * 三种目标：
 *  - dir    本地目录（移动硬盘 / NAS 挂载点）。纯 Node 实现。
 *  - rsync  rsync 目的地，形如 /path 或 user@host:/path（走 SSH）。
 *  - r2     Cloudflare R2，用官方 aws 命令行客户端走 S3 协议，
 *           不自己实现 SigV4 签名（手写密码学没有第二个实现对照，不值得）。
 *
 * 语义：目标端就是「最新 keep 份快照」的镜像——
 *   只推本地最新 keep 份里目标还没有的，目标端多出来的旧快照删掉。
 * 本地快照永远不因为同步而被删。
 */

export const DEFAULT_KEEP = 10;

export type SyncTarget =
  | { kind: "dir"; dir: string }
  | { kind: "rsync"; dest: string }
  | { kind: "r2"; bucket: string; endpoint: string; prefix: string; profile?: string };

export interface RemoteEntry {
  name: string;
  bytes: number;
}

/** 本地快照（同步只需要文件名和路径，不需要 manifest 里的统计） */
export interface LocalBackup {
  name: string;
  file: string;
  bytes: number;
}

export interface SyncResult {
  ok: boolean;
  target: string;
  pushed: string[];
  pruned: string[];
  remote: RemoteEntry[];
  message: string;
}

/** 备份文件名固定形如 backup-2026-12-23T01-57-39_d1875f7d.tar.gz（站外那份可能多一个 .enc） */
const BACKUP_NAME = /^backup-[\w:.-]+\.tar\.gz(\.enc)?$/;
/** 本地明文快照（加密前的源文件） */
const PLAIN_NAME = /^backup-[\w:.-]+\.tar\.gz$/;

/** rsync 目的地：本地绝对路径，或 user@host:/绝对路径 */
const RSYNC_DEST = /^(?:[A-Za-z0-9._-]+@[A-Za-z0-9._-]+:)?\/[A-Za-z0-9._/-]*$/;

export function syncTargetFromEnv(env: NodeJS.ProcessEnv = process.env): SyncTarget {
  const kind = (env.SYNC_TARGET ?? "").trim();
  if (kind === "dir") {
    const dir = env.SYNC_DIR?.trim();
    if (!dir) throw new Error("SYNC_TARGET=dir 时必须设置 SYNC_DIR（目标目录）");
    return { kind: "dir", dir: path.resolve(dir) };
  }
  if (kind === "rsync") {
    const dest = env.SYNC_RSYNC_DEST?.trim();
    if (!dest) throw new Error("SYNC_TARGET=rsync 时必须设置 SYNC_RSYNC_DEST（形如 user@host:/绝对路径）");
    if (!RSYNC_DEST.test(dest)) throw new Error(`SYNC_RSYNC_DEST 格式不对：${dest}`);
    return { kind: "rsync", dest };
  }
  if (kind === "r2") {
    const bucket = env.SYNC_R2_BUCKET?.trim();
    const endpoint = env.SYNC_R2_ENDPOINT?.trim();
    if (!bucket) throw new Error("SYNC_TARGET=r2 时必须设置 SYNC_R2_BUCKET");
    if (!endpoint) {
      throw new Error(
        "SYNC_TARGET=r2 时必须设置 SYNC_R2_ENDPOINT（形如 https://<account>.r2.cloudflarestorage.com）",
      );
    }
    const profile = env.SYNC_R2_PROFILE?.trim();
    return {
      kind: "r2",
      bucket,
      endpoint: endpoint.replace(/\/+$/, ""),
      prefix: (env.SYNC_R2_PREFIX?.trim() || "backups").replace(/^\/+|\/+$/g, ""),
      profile: profile || undefined,
    };
  }
  throw new Error("未配置异地同步：设置 SYNC_TARGET=dir | rsync | r2");
}

export function describeTarget(t: SyncTarget): string {
  if (t.kind === "dir") return `目录 ${t.dir}`;
  if (t.kind === "rsync") return `rsync ${t.dest}`;
  return `R2 ${t.bucket}/${t.prefix}`;
}

function keepFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.SYNC_KEEP);
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : DEFAULT_KEEP;
}

/* ---------- 各目标的读写原语 ---------- */

async function listDir(dir: string): Promise<RemoteEntry[]> {
  if (!statSync(dir, { throwIfNoEntry: false })) return [];
  return readdirSync(dir)
    .filter((n) => BACKUP_NAME.test(n))
    .map((n) => ({ name: n, bytes: statSync(path.join(dir, n)).size }));
}

/** 拆出 rsync 目的地里的 [host, dir]；host 为空表示本地路径 */
function splitRsyncDest(dest: string): { host: string; dir: string } {
  const m = dest.match(/^(?:([A-Za-z0-9._-]+@[A-Za-z0-9._-]+):)?(\/.*)$/);
  if (!m) throw new Error(`rsync 目的地解析失败：${dest}`);
  return { host: m[1] ?? "", dir: m[2] };
}

async function listRsync(dest: string): Promise<RemoteEntry[]> {
  const { host, dir } = splitRsyncDest(dest);
  if (!host) return listDir(dir);
  const { stdout } = await run("ssh", ["-o", "BatchMode=yes", host, `ls -1 ${dir}`]);
  return stdout
    .split("\n")
    .map((s) => s.trim())
    .filter((n) => BACKUP_NAME.test(n))
    .map((n) => ({ name: n, bytes: 0 }));
}

async function listR2(t: Extract<SyncTarget, { kind: "r2" }>): Promise<RemoteEntry[]> {
  const args = ["s3", "ls", `s3://${t.bucket}/${t.prefix}`, "--endpoint-url", t.endpoint];
  if (t.profile) args.push("--profile", t.profile);
  const { stdout } = await run("aws", args);
  return stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split(/\s+/);
      return { name: parts[parts.length - 1], bytes: Number(parts[1] ?? 0) };
    })
    .filter((e) => BACKUP_NAME.test(e.name));
}

export async function listRemote(t: SyncTarget): Promise<RemoteEntry[]> {
  if (t.kind === "dir") return listDir(t.dir);
  if (t.kind === "rsync") return listRsync(t.dest);
  return listR2(t);
}

/** 要推的一份：source 是本地明文快照，name 是目标端上的文件名（加密时多一个 .enc） */
export interface PendingUpload {
  source: string;
  name: string;
}

/** 加密钩子：把本地明文快照写成目标端上的密文信封 */
export type EncryptFn = (src: string, dst: string) => Promise<void>;

async function pushDir(
  t: Extract<SyncTarget, { kind: "dir" }>,
  desired: PendingUpload[],
  encrypt: EncryptFn | null,
): Promise<string[]> {
  mkdirSync(t.dir, { recursive: true });
  const have = new Set((await listDir(t.dir)).map((e) => e.name));
  const pushed: string[] = [];
  for (const b of desired) {
    if (have.has(b.name)) continue;
    const dst = path.join(t.dir, b.name);
    if (encrypt) await encrypt(b.source, dst);
    else copyFileSync(b.source, dst);
    pushed.push(b.name);
  }
  return pushed;
}

async function pushRsync(
  t: Extract<SyncTarget, { kind: "rsync" }>,
  desired: PendingUpload[],
  encrypt: EncryptFn | null,
  stageDir: string,
): Promise<string[]> {
  if (!desired.length) return [];
  const before = new Set((await listRsync(t.dest)).map((e) => e.name));
  // 只传这 keep 份，不传整个目录；-a 不加 -z：tar.gz 已压缩，再压一遍纯浪费 CPU
  const files: string[] = [];
  for (const b of desired) {
    if (before.has(b.name)) continue;
    if (encrypt) {
      const staged = path.join(stageDir, b.name);
      await encrypt(b.source, staged);
      files.push(staged);
    } else {
      files.push(b.source);
    }
  }
  if (files.length) await run("rsync", ["-a", ...files, t.dest]);
  const after = await listRsync(t.dest);
  return after.filter((e) => !before.has(e.name)).map((e) => e.name);
}

async function pushR2(
  t: Extract<SyncTarget, { kind: "r2" }>,
  desired: PendingUpload[],
  encrypt: EncryptFn | null,
  stageDir: string,
): Promise<string[]> {
  if (!desired.length) return [];
  const before = new Set((await listR2(t)).map((e) => e.name));
  for (const b of desired) {
    if (before.has(b.name)) continue;
    let localFile = b.source;
    if (encrypt) {
      localFile = path.join(stageDir, b.name);
      await encrypt(b.source, localFile);
    }
    const args = ["s3", "cp", localFile, `s3://${t.bucket}/${t.prefix}/${b.name}`, "--endpoint-url", t.endpoint];
    if (t.profile) args.push("--profile", t.profile);
    await run("aws", args);
  }
  return desired.filter((b) => !before.has(b.name)).map((b) => b.name);
}

async function pruneDir(t: Extract<SyncTarget, { kind: "dir" }>, keepNames: Set<string>): Promise<string[]> {
  const removed: string[] = [];
  for (const e of await listDir(t.dir)) {
    if (keepNames.has(e.name)) continue;
    rmSync(path.join(t.dir, e.name), { force: true });
    removed.push(e.name);
  }
  return removed;
}

async function pruneRsync(t: Extract<SyncTarget, { kind: "rsync" }>, keepNames: Set<string>): Promise<string[]> {
  const { host, dir } = splitRsyncDest(t.dest);
  const removed: string[] = [];
  for (const e of await listRsync(t.dest)) {
    if (keepNames.has(e.name)) continue;
    if (host) await run("ssh", ["-o", "BatchMode=yes", host, `rm -f ${dir}/${e.name}`]);
    else rmSync(path.join(dir, e.name), { force: true });
    removed.push(e.name);
  }
  return removed;
}

async function pruneR2(t: Extract<SyncTarget, { kind: "r2" }>, keepNames: Set<string>): Promise<string[]> {
  const removed: string[] = [];
  for (const e of await listR2(t)) {
    if (keepNames.has(e.name)) continue;
    const args = ["s3", "rm", `s3://${t.bucket}/${t.prefix}/${e.name}`, "--endpoint-url", t.endpoint];
    if (t.profile) args.push("--profile", t.profile);
    await run("aws", args);
    removed.push(e.name);
  }
  return removed;
}

/* ---------- 对外主流程 ---------- */

/** 本地已有的快照（只按文件名规则认，不解 manifest——同步不关心内容统计） */
export function localBackups(dataDir: string): LocalBackup[] {
  const dir = path.join(dataDir, "backups");
  if (!statSync(dir, { throwIfNoEntry: false })) return [];
  return readdirSync(dir)
    .filter((n) => PLAIN_NAME.test(n))
    .map((n) => {
      const file = path.join(dir, n);
      return { name: n, file, bytes: statSync(file).size };
    })
    // 文件名里带 ISO 时间戳，字典序 == 时间序，倒序即最新在前
    .sort((a, b) => b.name.localeCompare(a.name));
}

export async function syncBackups(
  dataDir: string,
  target: SyncTarget,
  opts: { keep?: number; encrypt?: EncryptFn | null } = {},
): Promise<SyncResult> {
  const keep = opts.keep ?? keepFromEnv();
  const encrypt = opts.encrypt ?? null;
  const local = localBackups(dataDir);
  const label = describeTarget(target);

  if (!local.length) {
    return {
      ok: false, target: label, pushed: [], pruned: [], remote: [],
      message: "本地还没有备份，先执行一次 create 再同步",
    };
  }

  const desired: PendingUpload[] = local.slice(0, keep).map((b) => ({
    source: b.file,
    name: encrypt ? `${b.name}.enc` : b.name,
  }));
  const keepNames = new Set(desired.map((b) => b.name));

  // rsync / r2 得有一个本地文件才能推：密文先落到暂存目录，推完即删
  const stageDir = path.join(dataDir, "backups", ".enc");
  if (encrypt && target.kind !== "dir") mkdirSync(stageDir, { recursive: true });

  let pushed: string[] = [];
  let pruned: string[] = [];

  try {
    if (target.kind === "dir") {
      pushed = await pushDir(target, desired, encrypt);
      pruned = await pruneDir(target, keepNames);
    } else if (target.kind === "rsync") {
      pushed = await pushRsync(target, desired, encrypt, stageDir);
      pruned = await pruneRsync(target, keepNames);
    } else {
      pushed = await pushR2(target, desired, encrypt, stageDir);
      pruned = await pruneR2(target, keepNames);
    }
  } finally {
    rmSync(stageDir, { recursive: true, force: true });
  }

  const remote = await listRemote(target);
  const bytes = remote.reduce((s, e) => s + e.bytes, 0);
  const mb = (bytes / 1024 / 1024).toFixed(1);
  let message = pushed.length
    ? `已推送 ${pushed.length} 份快照到 ${label}，现共 ${remote.length} 份（${mb}MB）`
    : `目标端已是最新，${label} 上共 ${remote.length} 份快照（${mb}MB）`;
  if (pruned.length) message += `，清理旧快照 ${pruned.length} 份`;
  message += encrypt
    ? "（站外那份是加密信封，需要口令才能还原）"
    : "（⚠️ 未配置 BACKUP_PASSFILE，站外快照是明文）";

  return { ok: true, target: label, pushed, pruned, remote, message };
}
