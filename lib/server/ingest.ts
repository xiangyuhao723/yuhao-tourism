import { open } from "node:fs/promises";
import path from "node:path";
import { MEDIA_DIR } from "../db";
import { enqueue } from "./jobs";
import { addMediaFile, insertMedia } from "./media";
import { IMAGE_EXT, VIDEO_EXT, hashHue } from "./storage";

/**
 * 原文件已经落盘之后的公共动作：登记进库 + 排解析队列。
 * 整份上传（/api/upload）和分片上传（/api/upload/complete）都走这里，
 * 免得两条路径的字段写歪一边。
 */

export function mediaKind(name: string): "photo" | "video" | null {
  const ext = path.extname(name).toLowerCase();
  if (IMAGE_EXT.has(ext)) return "photo";
  if (VIDEO_EXT.has(ext)) return "video";
  return null;
}

/** 坐标合法性（纬度 ±90，经度 ±180），空值由调用方先挡掉 */
export function validCoords(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

/** 占位色用的内容指纹：大文件只取头部 1MB，不整份读进内存 */
export async function hueFromFile(absPath: string): Promise<number> {
  const handle = await open(absPath, "r");
  try {
    const size = (await handle.stat()).size;
    const len = Math.min(size, 1024 * 1024);
    const buf = Buffer.allocUnsafe(len);
    await handle.read(buf, 0, len, 0);
    return hashHue(buf);
  } finally {
    await handle.close();
  }
}

export function originalAbsPath(relPath: string): string {
  return path.join(MEDIA_DIR, relPath);
}

export async function registerOriginal(opts: {
  id: string;
  kind: "photo" | "video";
  /** 相对 MEDIA_DIR 的 original 路径 */
  relPath: string;
  bytes: number;
  /** 手动指定的位置（F8），没有就走 EXIF */
  lat?: number | null;
  lng?: number | null;
  placeName?: string | null;
  /** 已有指纹就直接给，省一次读盘 */
  hue?: number;
}): Promise<void> {
  const hue = opts.hue ?? (await hueFromFile(originalAbsPath(opts.relPath)));
  insertMedia({
    id: opts.id,
    kind: opts.kind,
    hue,
    status: "pending",
    lat: opts.lat ?? null,
    lng: opts.lng ?? null,
    locationSource: opts.lat != null && opts.lng != null ? "manual" : null,
  });
  addMediaFile({
    media_id: opts.id,
    variant: "original",
    path: opts.relPath,
    bytes: opts.bytes,
    width: null,
    height: null,
    format: null,
  });
  enqueue("process_media", { mediaId: opts.id, placeName: opts.placeName ?? undefined });
}
