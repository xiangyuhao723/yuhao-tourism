import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/server/auth";
import { mediaKind, validCoords } from "@/lib/server/ingest";
import { CHUNK_BYTES, createSession, MAX_TOTAL_BYTES, sweepStale } from "@/lib/server/uploads";

/**
 * 分片上传第 1 步：开一个会话，告诉前端要切几片。
 * 位置（F8 批量标位）在这里一起记下，后面拼完直接用。
 */
export async function POST(req: Request) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "未登录" }, { status: 401 });
  }

  const body = (await req.json().catch(() => null)) as {
    name?: string;
    size?: number;
    lat?: number | null;
    lng?: number | null;
    placeName?: string | null;
  } | null;

  const name = String(body?.name ?? "").trim();
  const size = Number(body?.size);
  if (!name) return NextResponse.json({ error: "缺文件名" }, { status: 400 });
  const kind = mediaKind(name);
  if (!kind) return NextResponse.json({ error: "只接受图片或视频" }, { status: 400 });
  if (!Number.isInteger(size) || size <= 0) return NextResponse.json({ error: "文件大小不合法" }, { status: 400 });
  if (size > MAX_TOTAL_BYTES) {
    return NextResponse.json({ error: `超过 ${Math.round(MAX_TOTAL_BYTES / 1024 / 1024 / 1024)}GB 上限` }, { status: 400 });
  }

  let lat: number | null = null;
  let lng: number | null = null;
  if (body?.lat != null && body?.lng != null) {
    lat = Number(body.lat);
    lng = Number(body.lng);
    // 空字符串经 Number() 会变 0，等于把照片丢到几内亚湾，必须显式拒绝
    if (!validCoords(lat, lng)) {
      return NextResponse.json({ error: "手动坐标不合法（纬度 ±90，经度 ±180）" }, { status: 400 });
    }
  }

  void sweepStale();
  const meta = await createSession({
    name,
    kind,
    size,
    lat,
    lng,
    placeName: String(body?.placeName ?? "").trim() || null,
  });

  return NextResponse.json({ uploadId: meta.id, chunkBytes: CHUNK_BYTES, parts: meta.parts });
}
