import { NextResponse } from "next/server";
import { groupIndex, listSections, listTrips, resolveGroup } from "@/lib/server/albums";
import { listMedia, toMedia } from "@/lib/server/media";
import { defaultTheme } from "@/lib/server/settings";
import { locationsForMap } from "@/lib/server/locations";

/**
 * 地图首页要的一切：位置（含照片数）+ 媒体列表 + 篇章结构。
 * 私密作品不出现在这里；篇章/景点只是结构，某篇里能看见几张由下面的 media 决定，
 * 所以私密照片所在的篇章会自动少掉那几张。
 */
export async function GET() {
  const locations = locationsForMap();
  const idx = groupIndex();
  const media = listMedia({ limit: 2000 })
    .filter((m) => m.visibility !== "private" && (m.status === "ready" || m.status === "pending"))
    .map((m) => toMedia(m, resolveGroup(m, idx)));
  return NextResponse.json({
    locations,
    media,
    trips: listTrips(),
    sections: listSections(),
    // 站长定的默认配色，切换器要在上面标「站点默认」
    defaultTheme: defaultTheme(),
    generatedAt: Date.now(),
  });
}
