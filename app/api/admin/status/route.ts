import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/server/auth";
import { jobStats } from "@/lib/server/jobs";
import { listMedia, toMedia } from "@/lib/server/media";
import { locationsForMap } from "@/lib/server/locations";

/** 后台状态：队列 + 媒体 + 位置 */
export async function GET() {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "未登录" }, { status: 401 });
  }
  const media = listMedia({ limit: 500 }).map(toMedia);
  return NextResponse.json({
    jobs: jobStats(),
    media,
    locations: locationsForMap({ includePrivate: true }),
    missingLocation: media.filter((m) => m.status === "ready" && !m.locationId).length,
  });
}
