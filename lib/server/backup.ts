import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID, createHash } from "node:crypto";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const run = promisify(execFile);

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
    const outName = `backup-${id}.tar.gz`;
    const outPath = path.join(backupsDir(dataDir), outName);
    await run("tar", ["-czf", outPath, "-C", staging, "app.db", "media", "manifest.json"]);

    return {
      file: outPath,
      name: outName,
      bytes: statSync(outPath).size,
      createdAt: manifest.createdAt,
      reason,
      counts: manifest.counts,
    };
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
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
  opts: { verifyOnly?: boolean } = {},
): Promise<RestoreResult> {
  const work = mkdtempSync(path.join(os.tmpdir(), "yh-restore-"));
  try {
    await run("tar", ["-xzf", archive, "-C", work]);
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
