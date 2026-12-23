import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { rm, stat } from "node:fs/promises";
import sharp from "sharp";
import { MEDIA_DIR } from "../db";
import type { DerivedFile } from "./storage";

const run = promisify(execFile);

export interface VideoMeta {
  lat: number | null;
  lng: number | null;
  takenAt: number | null;
  duration: number | null;
  width: number | null;
  height: number | null;
  tags: Record<string, string>;
}

/**
 * iPhone 视频没有 EXIF。坐标在 MP4/MOV 容器的 udta 里，
 * ffprobe 以 location 标签暴露，格式是 ISO-6709："±纬度±经度±海拔/"。
 */
function parseIso6709(value: string | undefined): { lat: number; lng: number } | null {
  if (!value) return null;
  const m = value.match(/^([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)/);
  if (!m) return null;
  const lat = parseFloat(m[1]);
  const lng = parseFloat(m[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (lat === 0 && lng === 0) return null;
  return { lat, lng };
}

export async function probeVideo(filePath: string): Promise<VideoMeta> {
  const { stdout } = await run("ffprobe", [
    "-v", "quiet",
    "-print_format", "json",
    "-show_format",
    "-show_streams",
    filePath,
  ]);
  const info = JSON.parse(stdout) as {
    format?: { tags?: Record<string, string>; duration?: string };
    streams?: { codec_type?: string; width?: number; height?: number }[];
  };
  const tags = info.format?.tags ?? {};
  const coord = parseIso6709(tags.location);

  // creation_time 是 UTC；找不到再退回 com.apple.quicktime.creationdate（本地时间，标记猜测）
  let takenAt: number | null = null;
  if (tags.creation_time) {
    const t = Date.parse(tags.creation_time);
    if (!Number.isNaN(t)) takenAt = t;
  }
  if (takenAt === null && tags["com.apple.quicktime.creationdate"]) {
    const t = Date.parse(tags["com.apple.quicktime.creationdate"]);
    if (!Number.isNaN(t)) takenAt = t;
  }

  const video = (info.streams ?? []).find((s) => s.codec_type === "video");
  const dur = parseFloat(info.format?.duration ?? tags.duration ?? "");

  return {
    lat: coord?.lat ?? null,
    lng: coord?.lng ?? null,
    takenAt,
    duration: Number.isFinite(dur) ? Math.round(dur) : null,
    width: video?.width ?? null,
    height: video?.height ?? null,
    tags,
  };
}

/**
 * 封面帧：默认取第 1 秒；太短就取开头。
 * 这台机器的 ffmpeg 没有 webp 编码器，先抽成 jpg 再交给 sharp 转 webp。
 */
export async function extractPoster(originalAbs: string, durationSec: number | null): Promise<string> {
  const dir = path.dirname(originalAbs);
  const out = path.join(dir, "poster.webp");
  const ss = durationSec && durationSec < 1 ? "0" : "1";
  const frame = path.join(dir, "poster.jpg");
  // -nostdin：不让 ffmpeg 读标准输入，避免被畸形文件注入按键指令
  await run("ffmpeg", [
    "-nostdin", "-y",
    "-ss", ss,
    "-i", originalAbs,
    "-frames:v", "1",
    frame,
  ]);
  await sharp(frame).resize({ width: 600, withoutEnlargement: true }).webp({ quality: 78 }).toFile(out);
  await rm(frame, { force: true });
  return out;
}

/**
 * 转 720p H.264 + faststart。
 * faststart 把 moov 移到文件头，浏览器能边下边播，不必整段下载。
 * iPhone 默认的 HEVC 在 Chrome/Firefox 播不了，必须转。
 */
export async function transcode720(originalAbs: string): Promise<string> {
  const dir = path.dirname(originalAbs);
  const out = path.join(dir, "video_720.mp4");
  await run(
    "ffmpeg",
    [
      "-nostdin", "-y",
      "-i", originalAbs,
      "-vf", "scale=-2:720",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "24",
      "-c:a", "aac", "-b:a", "128k",
      "-movflags", "+faststart",
      out,
    ],
    { maxBuffer: 16 * 1024 * 1024 },
  );
  return out;
}

export async function deriveFileInfo(
  abs: string,
  variant: string,
  format: string,
): Promise<DerivedFile> {
  const info = await stat(abs);
  return {
    variant,
    path: path.relative(MEDIA_DIR, abs),
    bytes: info.size,
    width: null,
    height: null,
    format,
  };
}
