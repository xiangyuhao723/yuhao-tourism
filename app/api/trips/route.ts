import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/server/auth";
import { createTrip, listSections, listTrips } from "@/lib/server/albums";

/** 篇章与景点的结构（只给名字和绑定关系，照片由前端自己按 tripId/sectionId 分组） */
export async function GET() {
  return NextResponse.json({ trips: listTrips(), sections: listSections() });
}

/** 新建篇章；景点走 /api/sections */
export async function POST(req: Request) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "未登录" }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as { title?: string; summary?: string };
  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (!title) return NextResponse.json({ error: "篇章要有名字" }, { status: 400 });
  const id = createTrip(title, typeof body.summary === "string" ? body.summary : "");
  return NextResponse.json({ ok: true, id, trips: listTrips(), sections: listSections() });
}
