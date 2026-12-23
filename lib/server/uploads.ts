import { randomUUID } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { DATA_DIR, MEDIA_DIR } from "../db";
import { mediaDir } from "./storage";

/**
 * 分片上传的会话管理。
 *
 * 为什么分片：一次 POST 几十上百 MB 容易被反向代理或开发服务器掐断，
 * 而且失败就得整份重传。切成 8MB 一片，单片失败只重跑那一片。
 *
 * 落盘位置：data/runtime/uploads/<id>/ 下 meta.json + 0.part / 1.part …
 * 全部到齐后按顺序拼进 mediaDir()，会话目录随即删除。
 * 半成品不会污染媒体库，没传完的由 sweepStale() 回收。
 */

/** 单片上限（前端也按这个切） */
export const CHUNK_BYTES = 8 * 1024 * 1024;
/** 单个文件的总上限，够放相机原片和高码率视频 */
export const MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024;
const STALE_MS = 24 * 60 * 60 * 1000;

export const UPLOAD_DIR = path.join(DATA_DIR, "uploads");

export interface UploadMeta {
  /** 会话 id，同时决定最终媒体 id（m_<id>） */
  id: string;
  name: string;
  kind: "photo" | "video";
  /** 客户端声明的总字节 */
  size: number;
  parts: number;
  lat: number | null;
  lng: number | null;
  placeName: string | null;
  createdAt: number;
}

const dirOf = (id: string) => path.join(UPLOAD_DIR, id);
const partPath = (id: string, index: number) => path.join(dirOf(id), `${index}.part`);
const metaPath = (id: string) => path.join(dirOf(id), "meta.json");

function partCount(size: number): number {
  return Math.max(1, Math.ceil(size / CHUNK_BYTES));
}

/** id 只允许我们自己生成的十六进制串，免得 ../ 拼进路径 */
function safeId(id: string): boolean {
  return /^[0-9a-f]{8,32}$/.test(id);
}

export async function createSession(input: Omit<UploadMeta, "id" | "parts" | "createdAt">): Promise<UploadMeta> {
  const meta: UploadMeta = {
    ...input,
    id: randomUUID().replace(/-/g, "").slice(0, 20),
    parts: partCount(input.size),
    createdAt: Date.now(),
  };
  await mkdir(dirOf(meta.id), { recursive: true });
  await writeFile(metaPath(meta.id), JSON.stringify(meta));
  return meta;
}

export async function readSession(id: string): Promise<UploadMeta | null> {
  if (!safeId(id)) return null;
  try {
    return JSON.parse(await readFile(metaPath(id), "utf8")) as UploadMeta;
  } catch {
    return null;
  }
}

/** 已收到的分片序号，升序 */
export async function receivedParts(id: string): Promise<number[]> {
  if (!safeId(id)) return [];
  try {
    return (await readdir(dirOf(id)))
      .filter((n) => /^\d+\.part$/.test(n))
      .map((n) => Number(n.slice(0, -".part".length)))
      .sort((a, b) => a - b);
  } catch {
    return [];
  }
}

export async function writePart(id: string, index: number, bytes: Buffer): Promise<void> {
  const meta = safeId(id) ? await readSession(id) : null;
  if (!meta) throw new Error("会话不存在或已过期");
  if (!Number.isInteger(index) || index < 0 || index >= meta.parts) throw new Error("分片序号不合法");
  if (bytes.length > CHUNK_BYTES) throw new Error(`单片超过 ${Math.round(CHUNK_BYTES / 1024 / 1024)}MB`);
  await writeFile(partPath(id, index), bytes);
}

/**
 * 按顺序把所有分片拼成 original 落进媒体目录。
 * 缺片或大小和声明不符就报错并保留会话，方便补传那几片。
 */
export async function assembleOriginal(
  meta: UploadMeta,
): Promise<{ mediaId: string; relPath: string; bytes: number }> {
  const got = await receivedParts(meta.id);
  if (got.length !== meta.parts) {
    const missing = Array.from({ length: meta.parts }, (_, i) => i).filter((i) => !got.includes(i));
    throw new Error(`还差 ${missing.length} 个分片（#${missing.slice(0, 5).join(", #")}）`);
  }

  const mediaId = `m_${meta.id}`;
  const dir = mediaDir(mediaId);
  await mkdir(dir, { recursive: true });
  const ext = path.extname(meta.name).toLowerCase() || (meta.kind === "video" ? ".mp4" : ".jpg");
  const full = path.join(dir, `original${ext}`);
  if (existsSync(full)) {
    // 上一次 complete 已经拼好了（比如前端超时又点了一次），别再写第二遍
    throw new Error("这个会话已经合并过了，刷新后台确认作品是否已在列表里");
  }

  try {
    // 按片号顺序把分片当作一个流喂给文件，避免自己管 drain 时机
    const chunks = (async function* () {
      for (let i = 0; i < meta.parts; i++) yield await readFile(partPath(meta.id, i));
    })();
    await pipeline(Readable.from(chunks), createWriteStream(full));

    const info = await stat(full);
    if (info.size !== meta.size) throw new Error(`拼出来 ${info.size} 字节，与声明的 ${meta.size} 不符`);
    await rm(dirOf(meta.id), { recursive: true, force: true });
    return { mediaId, relPath: path.relative(MEDIA_DIR, full), bytes: info.size };
  } catch (err) {
    await rm(full, { force: true });
    throw err;
  }
}

/** 清掉一天没传完的会话；每次新建会话时顺手跑一下 */
export async function sweepStale(): Promise<number> {
  let names: string[];
  try {
    names = await readdir(UPLOAD_DIR);
  } catch {
    return 0;
  }
  const cutoff = Date.now() - STALE_MS;
  let removed = 0;
  for (const n of names) {
    const meta = await readSession(n);
    if (!meta || meta.createdAt < cutoff) {
      await rm(path.join(UPLOAD_DIR, n), { recursive: true, force: true });
      removed++;
    }
  }
  return removed;
}
