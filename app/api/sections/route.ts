import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/server/auth";
import { bindingConflict, createSection, getTrip, listSections, listTrips } from "@/lib/server/albums";

/** 在某个篇章下新建景点，可选同时绑一个已拍位置（落在该位置的照片会自动归入） */
export async function POST(req: Request) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "未登录" }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as {
    tripId?: string;
    title?: string;
    locationId?: string | null;
  };
  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (!title) return NextResponse.json({ error: "景点要有名字" }, { status: 400 });
  if (!body.tripId || !getTrip(body.tripId)) {
    return NextResponse.json({ error: "先选一个篇章" }, { status: 400 });
  }
  const locationId = typeof body.locationId === "string" && body.locationId ? body.locationId : null;
  const clash = bindingConflict(locationId);
  if (clash) {
    return NextResponse.json({ error: `这个位置已经归在「${clash}」下面了，换个位置或先去那边取消绑定` }, { status: 409 });
  }
  const id = createSection(body.tripId, title, locationId);
  return NextResponse.json({ ok: true, id, trips: listTrips(), sections: listSections() });
}
