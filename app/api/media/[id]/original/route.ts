import path from "node:path";
import sharp from "sharp";
import { MEDIA_DIR } from "@/lib/db";
import { isAdmin } from "@/lib/server/auth";
import { fileVariant, getMedia } from "@/lib/server/media";

/**
 * 查看原图：把 original 按原始尺寸重编码成 WebP 返回。
 *
 * 为什么不直接把原文件发出去：原图带着完整 EXIF —— 精确 GPS、拍摄时间、
 * 相机型号、原始文件名，甚至镜头参数。公开网站上把这些发出去等于把行踪交出去。
 * sharp 重编码时默认不复制任何元数据，所以这条接口给出去的是**只有像素**的全尺寸图。
 *
 * 原文件本身不改写、不删除；派生图随时可再生成。
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const media = getMedia(id);

  // 私密作品不进公开查看器，这里再挡一道（拿到 id 也访问不了）
  if (!media || media.kind !== "photo" || media.status !== "ready") {
    return new Response("not found", { status: 404 });
  }
  if (media.visibility === "private" && !(await isAdmin())) {
    return new Response("not found", { status: 404 });
  }

  const original = fileVariant(id, "original");
  if (!original) return new Response("not found", { status: 404 });
  const abs = path.resolve(MEDIA_DIR, original.path);
  if (!abs.startsWith(path.resolve(MEDIA_DIR) + path.sep)) {
    return new Response("forbidden", { status: 403 });
  }

  try {
    const buf = await sharp(abs, { failOn: "none" })
      .rotate() // 按 EXIF 转正，转正后就不需要再带 orientation 元数据
      .webp({ quality: 90, effort: 4 })
      .toBuffer();
    return new Response(buf, {
      headers: {
        "Content-Type": "image/webp",
        "Content-Length": String(buf.length),
        // 原图内容不会再变，允许浏览器和 CDN 长缓存
        "Cache-Control": "public, max-age=604800, immutable",
        "X-Robots-Tag": "noindex",
      },
    });
  } catch (err) {
    return new Response(`原图输出失败：${(err as Error).message}`.slice(0, 200), { status: 500 });
  }
}
