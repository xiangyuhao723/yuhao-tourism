import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { MEDIA_DIR } from "@/lib/db";

const MIME: Record<string, string> = {
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".heic": "image/heic",
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
};

/**
 * 提供派生文件（缩略图、大图、封面帧、转码视频）。原始文件不对外开放。
 * 支持 Range 请求：浏览器视频拖进度条依赖 206 分段响应。
 */
export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path: parts } = await ctx.params;
  const rel = parts.join("/");
  const abs = path.resolve(MEDIA_DIR, rel);

  // 防目录穿越
  if (!abs.startsWith(path.resolve(MEDIA_DIR) + path.sep)) {
    return new Response("forbidden", { status: 403 });
  }
  if (rel.includes("original.")) {
    return new Response("forbidden", { status: 403 });
  }

  let info;
  try {
    info = await stat(abs);
  } catch {
    return new Response("not found", { status: 404 });
  }

  const type = MIME[path.extname(abs).toLowerCase()] ?? "application/octet-stream";
  const range = req.headers.get("range");
  const m = range?.match(/^bytes=(\d*)-(\d*)$/);

  // 别让搜索引擎把原图索引走（文件名里有媒体 id，猜不到但抓得到）
  const noIndex = { "X-Robots-Tag": "noindex, nofollow" };

  if (m) {
    const start = m[1] ? parseInt(m[1], 10) : 0;
    const end = m[2] ? Math.min(parseInt(m[2], 10), info.size - 1) : info.size - 1;
    if (start >= info.size || start > end) {
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${info.size}` },
      });
    }
    const stream = Readable.toWeb(createReadStream(abs, { start, end })) as ReadableStream;
    return new Response(stream, {
      status: 206,
      headers: {
        "Content-Type": type,
        "Content-Length": String(end - start + 1),
        "Content-Range": `bytes ${start}-${end}/${info.size}`,
        "Accept-Ranges": "bytes",
        "Cache-Control": "public, max-age=31536000, immutable",
        ...noIndex,
      },
    });
  }

  const full = Readable.toWeb(createReadStream(abs)) as ReadableStream;
  return new Response(full, {
    headers: {
      "Content-Type": type,
      "Content-Length": String(info.size),
      "Accept-Ranges": "bytes",
      "Cache-Control": "public, max-age=31536000, immutable",
      ...noIndex,
    },
  });
}
