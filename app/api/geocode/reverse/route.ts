import { NextResponse } from "next/server";
import { amapEnabled, reverseGeocode } from "@/lib/server/amap";
import { placeName } from "@/lib/server/locations";
import { clientIp, hit } from "@/lib/server/ratelimit";

/**
 * 坐标 → 地点名。
 * 入参是 WGS84（我们系统里存的坐标），服务端转成 GCJ-02 再问高德。
 * 名字用和新位置命名完全一样的层级（周边景点 → 逆地理编码 → 离线地名表），
 * 这样后台地图上点一下预览到的名字，就是存进去会看到的那个。
 */
export async function GET(req: Request) {
  // 公开接口，同样限流，别让人拿高德配额当免费服务用
  const limit = hit(`geocode-rev:${clientIp(req)}`, 60, 60_000);
  if (!limit.ok) {
    return NextResponse.json(
      { error: "请求太频繁，歇一会儿再试" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }

  const url = new URL(req.url);
  const lat = Number(url.searchParams.get("lat"));
  const lng = Number(url.searchParams.get("lng"));
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return NextResponse.json({ error: "缺少 lat/lng" }, { status: 400 });
  }

  try {
    const named = await placeName(lat, lng);
    const detail = amapEnabled() ? await reverseGeocode(lat, lng).catch(() => null) : null;
    return NextResponse.json({
      hit: {
        name: named.name,
        country: named.country,
        address: detail?.address ?? "",
        city: detail?.city ?? "",
        province: detail?.province ?? "",
      },
    });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 502 });
  }
}
