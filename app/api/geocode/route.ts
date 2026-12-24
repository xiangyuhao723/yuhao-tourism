import { NextResponse } from "next/server";
import { amapEnabled, searchPlaces } from "@/lib/server/amap";
import { clientIp, hit } from "@/lib/server/ratelimit";

/**
 * 地名搜索代理：前端不直接调高德（key 不能进浏览器），
 * 由服务端转发并把 GCJ-02 转成 WGS84。
 *
 * 这个接口是公开的，所以要限流：不然谁都能拿你的高德配额白嫖（配额=钱）。
 */
export async function GET(req: Request) {
  const limit = hit(`geocode:${clientIp(req)}`, 60, 60_000);
  if (!limit.ok) {
    return NextResponse.json(
      { error: "搜得太勤了，歇一分钟再试", hits: [] },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }

  const url = new URL(req.url);
  const q = url.searchParams.get("q")?.trim() ?? "";
  const city = url.searchParams.get("city")?.trim() || undefined;

  if (q.length < 2) return NextResponse.json({ error: "关键词太短" }, { status: 400 });
  if (q.length > 40) return NextResponse.json({ error: "关键词太长" }, { status: 400 });
  if (!amapEnabled()) {
    return NextResponse.json({ error: "服务端未配置 AMAP_KEY", hits: [] }, { status: 503 });
  }

  try {
    const hits = await searchPlaces(q, { city });
    return NextResponse.json({ hits });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message, hits: [] }, { status: 502 });
  }
}
