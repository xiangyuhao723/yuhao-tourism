import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/server/auth";
import { getMedia, updateMedia } from "@/lib/server/media";
import { reassignLocation } from "@/lib/server/locations";

/** 改单个媒体的元数据；给了坐标就重新归位 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "未登录" }, { status: 401 });
  }
  const { id } = await ctx.params;
  const media = getMedia(id);
  if (!media) return NextResponse.json({ error: "媒体不存在" }, { status: 404 });

  const body = (await req.json().catch(() => ({}))) as {
    lat?: number;
    lng?: number;
    title?: string;
    caption?: string;
    visibility?: string;
    placeName?: string;
  };

  const patch: Record<string, unknown> = {};
  if (typeof body.title === "string") patch.title = body.title;
  if (typeof body.caption === "string") patch.caption = body.caption;
  // 只认这两个值：写错的 visibility 会让作品既不在前台也不在筛选里，等于隐身
  if (body.visibility === "public" || body.visibility === "private") patch.visibility = body.visibility;

  let locationId: string | undefined;
  if (typeof body.lat === "number" && typeof body.lng === "number") {
    patch.lat = body.lat;
    patch.lng = body.lng;
    patch.location_source = "manual";
  }
  updateMedia(id, patch);

  if (patch.lat !== undefined && patch.lng !== undefined) {
    // 用户是从地名搜索选的，那个名字就是他要的叫法，直接沿用，别再让高德重新命名
    locationId = await reassignLocation(id, body.lat!, body.lng!, { nameHint: body.placeName });
  }

  return NextResponse.json({ ok: true, locationId });
}
