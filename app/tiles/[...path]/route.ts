import { NextResponse } from "next/server";
import { fetchTile, tilePath } from "@/lib/server/tiles";

/**
 * 同域瓦片：/tiles/{z}/{x}/{y}.pbf → 上游 openfreemap，落磁盘缓存再吐出去。
 * 形状不对（带 ..、超范围、别的后缀）一律 404。
 */
export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path: parts } = await ctx.params;
  const t = tilePath(parts ?? []);
  if (!t) return new Response("not found", { status: 404 });

  const tile = await fetchTile(t.z, t.x, t.y);
  if (!tile) return new Response("upstream failed", { status: 502 });

  const etag = tile.etag;
  const ifNone = req.headers.get("if-none-match");
  const headers: Record<string, string> = {
    "Content-Type": "application/vnd.mapbox-vector-tile",
    // 瓦片内容不变，缓存久一点没关系（要换底图时把缓存目录清掉）
    "Cache-Control": "public, max-age=604800, immutable",
    ETag: etag,
  };
  if (ifNone === etag) {
    return new Response(null, { status: 304, headers });
  }
  return new NextResponse(new Uint8Array(tile.body), { status: 200, headers });
}
