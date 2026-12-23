import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/server/auth";
import { deleteSection, getSection, listSections, listTrips, updateSection } from "@/lib/server/albums";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "未登录" }, { status: 401 });
  }
  const { id } = await ctx.params;
  if (!getSection(id)) return NextResponse.json({ error: "景点不存在" }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as { title?: string; locationId?: string | null };
  const result = updateSection(id, {
    title: body.title,
    locationId: body.locationId === undefined ? undefined : body.locationId || null,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 409 });
  return NextResponse.json({ ok: true, trips: listTrips(), sections: listSections() });
}

/** 删景点：归在这里的照片退回所属篇章，不跟着消失 */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "未登录" }, { status: 401 });
  }
  const { id } = await ctx.params;
  if (!getSection(id)) return NextResponse.json({ error: "景点不存在" }, { status: 404 });
  const result = deleteSection(id);
  return NextResponse.json({
    ok: true,
    ...result,
    trips: listTrips(),
    sections: listSections(),
    message: `已删除景点，${result.backToTrip} 张照片退回所属篇章`,
  });
}
