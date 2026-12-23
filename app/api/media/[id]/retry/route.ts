import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/server/auth";
import { enqueue, startWorker, tick } from "@/lib/server/jobs";
import { getMedia, updateMedia } from "@/lib/server/media";

/** 重跑处理：原文件还在盘上，失败的任务可以再来一次 */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "未登录" }, { status: 401 });
  }
  const { id } = await ctx.params;
  const media = getMedia(id);
  if (!media) return NextResponse.json({ error: "媒体不存在" }, { status: 404 });

  updateMedia(id, { status: "pending", error: null });
  enqueue("process_media", { mediaId: id });
  startWorker();
  void tick();
  return NextResponse.json({ ok: true });
}
