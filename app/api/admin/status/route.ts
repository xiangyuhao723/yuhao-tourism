import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/server/auth";
import { groupIndex, listSections, listTrips, resolveGroup } from "@/lib/server/albums";
import { jobStats } from "@/lib/server/jobs";
import { listMedia, toMedia } from "@/lib/server/media";
import { defaultTheme } from "@/lib/server/settings";
import { locationsForMap } from "@/lib/server/locations";
import { cacheStats } from "@/lib/server/tiles";

/** 后台状态：队列 + 媒体 + 位置 + 篇章（后台看全部，包括私密） */
export async function GET() {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "未登录" }, { status: 401 });
  }
  const idx = groupIndex();
  const media = listMedia({ limit: 500 }).map((m) => toMedia(m, resolveGroup(m, idx)));
  // 瓦片缓存占多少盘（读文件系统，目录有问题时别把整个状态接口带崩）
  let tiles: ReturnType<typeof cacheStats> | null = null;
  try {
    tiles = cacheStats();
  } catch {
    tiles = null;
  }
  return NextResponse.json({
    jobs: jobStats(),
    media,
    locations: locationsForMap({ includePrivate: true }),
    trips: listTrips(),
    sections: listSections(),
    defaultTheme: defaultTheme(),
    tiles,
    missingLocation: media.filter((m) => m.status === "ready" && !m.locationId).length,
  });
}
