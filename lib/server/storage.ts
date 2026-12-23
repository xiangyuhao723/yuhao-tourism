import { mkdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { MEDIA_DIR } from "../db";

export const IMAGE_EXT = new Set([".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif", ".tif", ".tiff"]);
export const VIDEO_EXT = new Set([".mp4", ".mov", ".m4v"]);

export const MAX_UPLOAD_BYTES = 60 * 1024 * 1024;

export function isImage(name: string): boolean {
  return IMAGE_EXT.has(path.extname(name).toLowerCase());
}

export function isVideo(name: string): boolean {
  return VIDEO_EXT.has(path.extname(name).toLowerCase());
}

/** 媒体目录：年 / 月 / 媒体 id */
export function mediaDir(id: string, at: Date = new Date()): string {
  const y = String(at.getUTCFullYear());
  const m = String(at.getUTCMonth() + 1).padStart(2, "0");
  return path.join(MEDIA_DIR, y, m, id);
}

export async function saveOriginal(buffer: Buffer, id: string, filename: string): Promise<string> {
  const dir = mediaDir(id);
  await mkdir(dir, { recursive: true });
  const ext = path.extname(filename).toLowerCase() || ".jpg";
  const full = path.join(dir, `original${ext}`);
  await writeFile(full, buffer);
  return path.relative(MEDIA_DIR, full);
}

export interface DerivedFile {
  variant: string;
  path: string;
  bytes: number;
  width: number | null;
  height: number | null;
  format: string;
}

/**
 * 生成网页用的派生文件：原图永不改写，派生版都可再生。
 * 1600px 大图 + 600px 缩略图，都转 WebP。
 */
export async function makePhotoDerivatives(
  originalAbs: string,
  id: string,
): Promise<{ files: DerivedFile[]; width: number | null; height: number | null }> {
  const dir = path.dirname(originalAbs);
  const out: DerivedFile[] = [];

  const write = async (variant: string, file: string, width: number | null, height: number | null, format: string) => {
    const full = path.join(dir, file);
    const info = await stat(full);
    out.push({
      variant,
      path: path.relative(MEDIA_DIR, full),
      bytes: info.size,
      width,
      height,
      format,
    });
  };

  const meta = await sharp(originalAbs, { failOn: "none" }).metadata();
  const base = sharp(originalAbs, { failOn: "none" }).rotate();

  // metadata() 给的是**未旋转**的存储尺寸，而 .rotate() 会按 EXIF Orientation 转正。
  // orientation 5–8（手机竖拍的常见取值）宽高是互换的，不换算就会把竖屏照片记成横屏尺寸。
  const swapped = (meta.orientation ?? 1) >= 5;
  const dispWidth = meta.width ? (swapped ? meta.height ?? meta.width : meta.width) : null;
  const dispHeight = meta.height ? (swapped ? meta.width ?? meta.height : meta.height) : null;

  const ratio = dispWidth && dispHeight ? dispHeight / dispWidth : null;
  const scaled = (target: number) => {
    const w = Math.min(target, dispWidth ?? target);
    return { width: w, height: ratio ? Math.round(w * ratio) : null };
  };

  const large = scaled(1600);
  await base
    .clone()
    .resize({ width: 1600, withoutEnlargement: true })
    .webp({ quality: 82 })
    .toFile(path.join(dir, "large.webp"));
  await write("large", "large.webp", large.width, large.height, "webp");

  const thumb = scaled(600);
  await base
    .clone()
    .resize({ width: 600, withoutEnlargement: true })
    .webp({ quality: 78 })
    .toFile(path.join(dir, "thumb.webp"));
  await write("thumb", "thumb.webp", thumb.width, thumb.height, "webp");

  return { files: out, width: dispWidth ?? null, height: dispHeight ?? null };
}

/** 内容指纹，用于去重与占位图配色 */
export function hashHue(buffer: Buffer): number {
  let h = 2166136261;
  for (let i = 0; i < buffer.length; i += 997) {
    h ^= buffer[i];
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % 360;
}
