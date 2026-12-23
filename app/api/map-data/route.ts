import { NextResponse } from "next/server";
import { listMedia, toMedia } from "@/lib/server/media";
import { locationsForMap } from "@/lib/server/locations";

/** 地图首页要的一切：位置（含照片数）+ 媒体列表。私密作品不出现在这里 */
export async function GET() {
  const locations = locationsForMap();
  const media = listMedia({ limit: 2000 })
    .filter((m) => m.visibility !== "private" && (m.status === "ready" || m.status === "pending"))
    .map(toMedia);
  return NextResponse.json({ locations, media, generatedAt: Date.now() });
}
