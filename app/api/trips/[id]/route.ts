import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/server/auth";
import { deleteTrip, getTrip, listSections, listTrips, updateTrip } from "@/lib/server/albums";

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "未登录" }, { status: 401 });
  }
  const { id } = await ctx.params;
  if (!getTrip(id)) return NextResponse.json({ error: "篇章不存在" }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as { title?: string; summary?: string };
  updateTrip(id, { title: body.title, summary: body.summary });
  return NextResponse.json({ ok: true, trips: listTrips(), sections: listSections() });
}

/** 删篇章：连带删掉它的景点，但一张照片、一个文件都不会动（只是它们不再属于这篇） */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "未登录" }, { status: 401 });
  }
  const { id } = await ctx.params;
  if (!getTrip(id)) return NextResponse.json({ error: "篇章不存在" }, { status: 404 });
  const result = deleteTrip(id);
  return NextResponse.json({
    ok: true,
    ...result,
    trips: listTrips(),
    sections: listSections(),
    message: `已删除篇章（连带 ${result.removedSections} 个景点），${result.detachedMedia} 张照片只是不再归入，都还在`,
  });
}
