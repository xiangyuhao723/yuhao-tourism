import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/server/auth";
import { groupIndex, listSections, listTrips, resolveGroup } from "@/lib/server/albums";
import { jobStats } from "@/lib/server/jobs";
import { listMedia, toMedia } from "@/lib/server/media";
import { defaultTheme } from "@/lib/server/settings";
import { locationsForMap } from "@/lib/server/locations";

/** 后台状态：队列 + 媒体 + 位置 + 篇章（后台看全部，包括私密） */
export async function GET() {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "未登录" }, { status: 401 });
  }
  const idx = groupIndex();
  const media = listMedia({ limit: 500 }).map((m) => toMedia(m, resolveGroup(m, idx)));
  return NextResponse.json({
    jobs: jobStats(),
    media,
    locations: locationsForMap({ includePrivate: true }),
    trips: listTrips(),
    sections: listSections(),
    defaultTheme: defaultTheme(),
    missingLocation: media.filter((m) => m.status === "ready" && !m.locationId).length,
  });
}
