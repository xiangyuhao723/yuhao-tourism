import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID, createHash, createCipheriv, createDecipheriv, randomBytes, scrypt } from "node:crypto";
import type { ScryptOptions } from "node:crypto";
import { pipeline } from "node:stream/promises";
import {
  appendFileSync,
  closeSync,
  cpSync,
  createReadStream,
  createWriteStream,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const run = promisify(execFile);
/** scrypt 有多个重载，promisify 推不出签名，这里显式写死我们要的那一个 */
const deriveKey = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: ScryptOptions,
) => Promise<Buffer>;

/**
 * 备份：把数据库 + 媒体目录打成一个自描述的 tar.gz 快照。
 *
 * 关键点：
 *  - 数据库用 VACUUM INTO 生成一致性快照，不把正在写的 app.db 连同 -wal 一起拷进包里，
 *    否则可能打进去一个撕裂的库。
 *  - 归档内写 manifest.json，记录行数与校验信息，还原后据此核对而不是盲信 tar 成功。
 *  - 原始媒体只进不出：备份永远不改动 data 目录里的任何文件。
 */

export interface BackupManifest {
  version: number;
  id: string;
  createdAt: string;
  reason: string;
  counts: { media: number; locations: number; files: number };
  mediaBytes: number;
  dbSize: number;
  /** 少量媒体文件的 sha256，还原时抽样比对，证明字节没变 */
  fileDigests: { rel: string; sha256: string }[];
}

export interface BackupInfo {
  file: string;
  name: string;
  bytes: number;
  createdAt: string;
  reason: string;
  counts: BackupManifest["counts"];
}

function backupsDir(dataDir: string): string {
  return path.join(dataDir, "backups");
}

function sha256(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

/* ---------- 信封加密：快照要离开这台机器之前，先裹一层 ---------- */

/**
 * 信封格式（自描述，尾部带认证标签）：
 *   "YHBE1\n"(6) | salt(16) | iv(12) | 密文… | tag(16)
 *
 * 密钥由口令经 scrypt 派生；AES-256-GCM 自带完整性校验——口令不对或密文被改过一个字节，
 * 解密会直接报错，而不是"解出一堆垃圾还当成功"。
 * 本地快照保持明文（还原快、不依赖口令），只有推到机器之外的那份才加密。
 */
const ENVELOPE_MAGIC = Buffer.from("YHBE1\n");
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
const HEADER_LEN = ENVELOPE_MAGIC.length + SALT_LEN + IV_LEN;
/** N=2^15 让暴力猜口令很贵（单次约 0.3 秒）；maxmem 要放开，Node 默认 32MB 不够 */
const SCRYPT_OPTIONS: ScryptOptions = { N: 32768, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };

export const ENC_SUFFIX = ".enc";

export function isEncryptedFile(file: string): boolean {
  return file.endsWith(ENC_SUFFIX);
}

/**
 * 口令只从文件读（BACKUP_PASSFILE），不接受命令行参数或环境变量里的明文口令——
 * 那两种都会被 ps 和 shell 历史看到。
 */
export function passphraseFromEnv(env: NodeJS.ProcessEnv = process.env): string | null {
  const file = env.BACKUP_PASSFILE?.trim();
  if (!file) return null;
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    throw new Error(`读不到口令文件：${file}`);
  }
  const pass = raw.split(/\r?\n/)[0].trim();
  if (pass.length < 12) throw new Error(`口令太短（${pass.length} 字符），至少 12 个：${file}`);
  if (process.platform !== "win32") {
    const mode = statSync(file).mode & 0o777;
    if (mode & 0o077) {
      throw new Error(
        `口令文件权限太宽（${mode.toString(8)}），同机其它用户能读：${file}\n  请执行：chmod 600 ${file}`,
      );
    }
  }
  return pass;
}

async function keyFromPassphrase(pass: string, salt: Buffer): Promise<Buffer> {
  return deriveKey(pass, salt, 32, SCRYPT_OPTIONS);
}

/** 明文文件 → 信封文件（流式，几十 GB 的视频也不会撑爆内存） */
export async function encryptFile(src: string, dst: string, passphrase: string): Promise<void> {
  const salt = randomBytes(SALT_LEN);
  const iv = randomBytes(IV_LEN);
  const key = await keyFromPassphrase(passphrase, salt);
  const cipher = createCipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_LEN });
  // 头部先落盘：magic + salt + iv；密文追加在后面
  writeFileSync(dst, Buffer.concat([ENVELOPE_MAGIC, salt, iv]));
  await pipeline(createReadStream(src), cipher, createWriteStream(dst, { flags: "a" }));
  // GCM 的认证标签在数据流结束后才产生，追加在文件尾
  appendFileSync(dst, cipher.getAuthTag());
}

/** 信封文件 → 明文文件；口令错或文件被改过都会抛错 */
export async function decryptFile(src: string, dst: string, passphrase: string): Promise<void> {
  const size = statSync(src).size;
  if (size < HEADER_LEN + TAG_LEN) throw new Error(`文件太短，不像信封格式：${src}`);
  const fd = openSync(src, "r");
  const head = Buffer.alloc(HEADER_LEN);
  readSync(fd, head, 0, HEADER_LEN, 0);
  const tail = Buffer.alloc(TAG_LEN);
  readSync(fd, tail, 0, TAG_LEN, size - TAG_LEN);
  closeSync(fd);
  if (!head.subarray(0, ENVELOPE_MAGIC.length).equals(ENVELOPE_MAGIC)) {
    throw new Error(`不是信封文件（magic 不对）：${src}`);
  }
  const salt = head.subarray(ENVELOPE_MAGIC.length, ENVELOPE_MAGIC.length + SALT_LEN);
  const iv = head.subarray(ENVELOPE_MAGIC.length + SALT_LEN);
  const key = await keyFromPassphrase(passphrase, salt);
  const decipher = createDecipheriv("aes-256-gcm", key, iv, { authTagLength: TAG_LEN });
  decipher.setAuthTag(tail);
  try {
    // 跳过头部，读到标签前一个字节为止
    await pipeline(
      createReadStream(src, { start: HEADER_LEN, end: size - TAG_LEN - 1 }),
      decipher,
      createWriteStream(dst),
    );
  } catch (err) {
    rmSync(dst, { force: true });
    throw new Error(`解密失败：口令不对，或文件被改动过（${(err as Error).message}）`);
  }
}

/** 递归列出相对目录下所有文件 */
function walkFiles(root: string, rel = ""): string[] {
  const dir = path.join(root, rel);
  if (!statSync(dir, { throwIfNoEntry: false })) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const childRel = rel ? path.join(rel, name) : name;
    const childAbs = path.join(root, childRel);
    if (statSync(childAbs).isDirectory()) out.push(...walkFiles(root, childRel));
    else out.push(childRel);
  }
  return out;
}

/** 只挑最靠前的几张大图/缩略图做抽样，别对整库做哈希（媒体可能上百 GB） */
function sampleDigests(mediaRoot: string, files: string[]): { rel: string; sha256: string }[] {
  const interesting = files
    .filter((f) => !f.includes("original."))
    .sort((a, b) => a.localeCompare(b))
    .slice(0, 12);
  return interesting.map((rel) => ({ rel, sha256: sha256(path.join(mediaRoot, rel)) }));
}

export async function createBackup(dataDir: string, reason = "manual"): Promise<BackupInfo> {
  const dbPath = path.join(dataDir, "app.db");
  const mediaRoot = path.join(dataDir, "media");
  if (!statSync(dbPath, { throwIfNoEntry: false })) throw new Error(`数据库不存在：${dbPath}`);

  mkdirSync(backupsDir(dataDir), { recursive: true });
  const id = `${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}_${randomUUID().slice(0, 8)}`;
  const staging = mkdtempSync(path.join(os.tmpdir(), "yh-backup-"));

  try {
    // 1. 一致性快照数据库（含 WAL 已提交内容）
    const snapDb = path.join(staging, "app.db");
    const src = new DatabaseSync(dbPath);
    src.exec(`VACUUM INTO '${snapDb.replace(/'/g, "''")}'`);
    src.close();

    // 2. 复制媒体目录到暂存区（--exclude 交给系统 tar 不统一，直接拷进来最稳）
    const stagedMedia = path.join(staging, "media");
    if (statSync(mediaRoot, { throwIfNoEntry: false })) cpSync(mediaRoot, stagedMedia, { recursive: true });

    // 3. 生成 manifest（对快照统计，而非对活库）
    const ro = new DatabaseSync(snapDb, { readOnly: true });
    const count = (sql: string) => (ro.prepare(sql).get() as { c: number }).c;
    const mediaFiles = walkFiles(stagedMedia);
    const manifest: BackupManifest = {
      version: 1,
      id,
      createdAt: new Date().toISOString(),
      reason,
      counts: {
        media: count("SELECT COUNT(*) c FROM media"),
        locations: count("SELECT COUNT(*) c FROM locations"),
        files: count("SELECT COUNT(*) c FROM media_files"),
      },
      mediaBytes: mediaFiles.reduce((s, f) => s + statSync(path.join(stagedMedia, f)).size, 0),
      dbSize: statSync(snapDb).size,
      fileDigests: sampleDigests(stagedMedia, mediaFiles),
    };
    ro.close();
    writeFileSync(path.join(staging, "manifest.json"), JSON.stringify(manifest, null, 2));

    // 4. 打包（--exclude 挡掉任何意外的临时/锁文件；-C staging 让包内路径干净）
    // media 目录可能压根不存在（刚部署、还没传过照片），这时别把它列进去，
    // 否则 tar 会因为 "Cannot stat" 直接失败。
    const outName = `backup-${id}.tar.gz`;
    const outPath = path.join(backupsDir(dataDir), outName);
    const packParts = ["app.db", "manifest.json"];
    if (statSync(stagedMedia, { throwIfNoEntry: false })) packParts.splice(1, 0, "media");
    // 先写到 .part 再改名：tar 中途失败不会留下一个看着正常、其实损坏的快照
    const partPath = `${outPath}.part`;
    try {
      await run("tar", ["-czf", partPath, "-C", staging, ...packParts]);
      renameSync(partPath, outPath);
    } catch (err) {
      rmSync(partPath, { force: true });
      throw err;
    }

    const info = {
      file: outPath,
      name: outName,
      bytes: statSync(outPath).size,
      createdAt: manifest.createdAt,
      reason,
      counts: manifest.counts,
    };
    // 记一笔"本机快照成功过"，给后台健康度与部署检查用
    recordHealth(dataDir, { lastLocalAt: info.createdAt, lastLocalName: info.name, lastLocalBytes: info.bytes, lastLocalReason: reason });
    return info;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

/**
 * 备份健康度：一份 `backups/.health.json`，记"最后一次成功备份/最后一次成功推异地"是什么时候。
 *
 * 为什么要单独记：**备份没跑和备份跑坏了，外观完全一样**——日志没人看，
 * 等到要还原时才发现最近一份是三个月前的，代价最大。所以把这件事变成一个能显示、
 * 能被脚本判定的事实，而不是靠人记得去翻容器日志。
 *
 * 本机那份即使这个文件丢了也能从目录里重算（listBackups 就是真相），
 * 但"异地最后一次成功推送"只有推的那一刻知道，必须记下来。
 */
export interface BackupHealth {
  lastLocalAt?: string;
  lastLocalName?: string;
  lastLocalBytes?: number;
  lastLocalReason?: string;
  lastSyncAt?: string;
  lastSyncTarget?: string;
  lastSyncPushed?: number;
  lastSyncRemote?: number;
  lastSyncSkipped?: number;
  lastSyncError?: string;
  lastSyncErrorAt?: string;
}

function healthFile(dataDir: string): string {
  return path.join(backupsDir(dataDir), ".health.json");
}

export function readBackupHealth(dataDir: string): BackupHealth {
  try {
    const raw = readFileSync(healthFile(dataDir), "utf8");
    const parsed = JSON.parse(raw) as BackupHealth;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

/** 合并写：只覆盖传进来的字段。写失败不影响备份本身（备份文件已经落盘了） */
export function recordHealth(dataDir: string, patch: BackupHealth): BackupHealth {
  const next = { ...readBackupHealth(dataDir), ...patch };
  try {
    mkdirSync(backupsDir(dataDir), { recursive: true });
    writeFileSync(healthFile(dataDir), JSON.stringify(next, null, 2));
  } catch {
    /* 记不上就算了，下次成功时会再记 */
  }
  return next;
}

/** 距离上次成功多久（毫秒）；从没成功过返回 null */
export function hoursSince(iso?: string): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return (Date.now() - t) / 3_600_000;
}

export function listBackups(dataDir: string): BackupInfo[] {
  const dir = backupsDir(dataDir);
  if (!statSync(dir, { throwIfNoEntry: false })) return [];
  const out: BackupInfo[] = [];
  for (const name of readdirSync(dir)) {
    if (!/^backup-.*\.tar\.gz$/.test(name)) continue;
    const file = path.join(dir, name);
    let info: BackupInfo = {
      file,
      name,
      bytes: statSync(file).size,
      createdAt: "",
      reason: "?",
      counts: { media: 0, locations: 0, files: 0 },
    };
    try {
      const json = execFileSync("tar", ["-xzf", file, "-O", "manifest.json"], {
        maxBuffer: 8 * 1024 * 1024,
        encoding: "utf8",
      });
      const m = JSON.parse(json) as BackupManifest;
      info = { file, name, bytes: info.bytes, createdAt: m.createdAt, reason: m.reason, counts: m.counts };
    } catch {
      // manifest 读不到也照样列出文件，元数据显示未知
    }
    out.push(info);
  }
  return out.sort((a, b) => b.name.localeCompare(a.name));
}

/**
 * 删一份快照。
 *
 * 快照是唯一能回滚的东西，所以这里比删作品还收紧：
 *  - 名字必须是 listBackups 认得的那种（`backup-….tar.gz`），带斜杠或 `..` 直接拒；
 *  - 解析出来的路径必须仍落在 data/runtime/backups 里面；
 *  - **只剩最后一份时拒绝** —— 清磁盘不该把唯一的回滚点一起清没，先做一次新备份再删旧的。
 */
export type DeleteBackupResult =
  | { ok: true; bytes: number }
  | { ok: false; missing: boolean; error: string };

export function deleteBackup(dataDir: string, name: string): DeleteBackupResult {
  const dir = path.resolve(backupsDir(dataDir));
  if (!/^backup-[A-Za-z0-9._-]+\.tar\.gz$/.test(name) || name.includes("..")) {
    return { ok: false, missing: false, error: "快照名不合法" };
  }
  const file = path.resolve(dir, name);
  if (!file.startsWith(dir + path.sep)) return { ok: false, missing: false, error: "快照名不合法" };
  const info = statSync(file, { throwIfNoEntry: false });
  if (!info?.isFile()) return { ok: false, missing: true, error: "找不到这个快照" };
  const others = readdirSync(dir).filter((n) => n !== name && /^backup-.*\.tar\.gz$/.test(n));
  if (others.length === 0) {
    return { ok: false, missing: false, error: "这是仅剩的最后一份快照：先点「立即备份」再删，别把唯一的回滚点清掉" };
  }
  rmSync(file);
  return { ok: true, bytes: info.size };
}

export interface RestoreResult {
  ok: boolean;
  targetDir: string;
  counts: BackupManifest["counts"];
  checkedFiles: number;
  message: string;
}

/**
 * 还原到一个目标目录（默认 data 目录）。
 * 安全策略：若目标目录已存在，先原样改名成 .bak-<时间>，绝不删除。
 */
export async function restoreBackup(
  archive: string,
  targetDir: string,
  opts: { verifyOnly?: boolean; passphrase?: string | null } = {},
): Promise<RestoreResult> {
  const work = mkdtempSync(path.join(os.tmpdir(), "yh-restore-"));
  try {
    // 加密快照（.enc）先就地解密再解包，明文快照走原路径
    let tarPath = archive;
    if (isEncryptedFile(archive)) {
      if (!opts.passphrase) {
        throw new Error("这是加密快照，需要口令：设置 BACKUP_PASSFILE 或用 --passfile <文件> 指定");
      }
      tarPath = path.join(work, "snapshot.tar.gz");
      await decryptFile(archive, tarPath, opts.passphrase);
    }
    await run("tar", ["-xzf", tarPath, "-C", work]);
    const snapDb = path.join(work, "app.db");
    const stagedMedia = path.join(work, "media");
    const manifest = JSON.parse(readFileSync(path.join(work, "manifest.json"), "utf8")) as BackupManifest;

    // 完整性校验：行数一致 + 抽样文件哈希一致
    const ro = new DatabaseSync(snapDb, { readOnly: true });
    const count = (sql: string) => (ro.prepare(sql).get() as { c: number }).c;
    const counts = {
      media: count("SELECT COUNT(*) c FROM media"),
      locations: count("SELECT COUNT(*) c FROM locations"),
      files: count("SELECT COUNT(*) c FROM media_files"),
    };
    ro.close();

    const mismatch: string[] = [];
    if (counts.media !== manifest.counts.media) mismatch.push(`media ${counts.media}≠${manifest.counts.media}`);
    if (counts.locations !== manifest.counts.locations) mismatch.push(`locations 差异`);
    if (counts.files !== manifest.counts.files) mismatch.push(`files ${counts.files}≠${manifest.counts.files}`);

    let checkedFiles = 0;
    for (const { rel, sha256: want } of manifest.fileDigests) {
      const abs = path.join(stagedMedia, rel);
      if (!statSync(abs, { throwIfNoEntry: false })) {
        mismatch.push(`缺文件 ${rel}`);
        continue;
      }
      if (sha256(abs) !== want) mismatch.push(`哈希不符 ${rel}`);
      checkedFiles++;
    }

    if (mismatch.length) {
      return {
        ok: false,
        targetDir,
        counts,
        checkedFiles,
        message: `校验未通过：${mismatch.join("；")}`,
      };
    }

    if (opts.verifyOnly) {
      return {
        ok: true,
        targetDir: "(仅校验，未落盘)",
        counts,
        checkedFiles,
        message: `快照完整：${counts.media} 媒体 / ${counts.locations} 位置 / ${counts.files} 文件，抽样核对 ${checkedFiles} 个媒体字节一致`,
      };
    }

    // 落盘：目标已有内容先改名保留，再放入快照
    mkdirSync(path.dirname(targetDir), { recursive: true });
    if (statSync(targetDir, { throwIfNoEntry: false })) {
      const bak = `${targetDir}.replaced-${Date.now()}`;
      renameSync(targetDir, bak);
    }
    mkdirSync(targetDir, { recursive: true });
    cpSync(snapDb, path.join(targetDir, "app.db"));
    cpSync(stagedMedia, path.join(targetDir, "media"), { recursive: true });

    return {
      ok: true,
      targetDir,
      counts,
      checkedFiles,
      message: `已还原到 ${targetDir}（原有内容已保留为 .replaced-* ）`,
    };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}
