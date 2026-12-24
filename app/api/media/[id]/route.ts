import { NextResponse } from "next/server";
import { DATA_DIR } from "@/lib/db";
import { assignAlbum, groupIndex, resolveGroup, type Group } from "@/lib/server/albums";
import { isAdmin } from "@/lib/server/auth";
import { createBackup, listBackups } from "@/lib/server/backup";
import { deleteMedia, getMedia, updateMedia } from "@/lib/server/media";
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
    tripId?: string | null;
    sectionId?: string | null;
  };

  const patch: Record<string, unknown> = {};
  // 长度要有上限：这是公开页会整段渲染的文本，不能由着请求塞几十万字进来
  if (typeof body.title === "string") patch.title = body.title.trim().slice(0, 200);
  if (typeof body.caption === "string") patch.caption = body.caption.trim().slice(0, 4000);
  // 只认这两个值：写错的 visibility 会让作品既不在前台也不在筛选里，等于隐身
  if (body.visibility === "public" || body.visibility === "private") patch.visibility = body.visibility;

  let locationId: string | undefined;
  if (typeof body.lat === "number" && typeof body.lng === "number") {
    patch.lat = body.lat;
    patch.lng = body.lng;
    patch.location_source = "manual";
  }
  updateMedia(id, patch);

  // 归入篇章只在请求带了这两个键时才动：改标题/感想不该顺手把照片挪出篇章
  let album: Group | null = null;
  if (body.tripId !== undefined || body.sectionId !== undefined) {
    const result = assignAlbum(id, body.tripId ?? null, body.sectionId ?? null);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  }

  if (patch.lat !== undefined && patch.lng !== undefined) {
    // 用户是从地名搜索选的，那个名字就是他要的叫法，直接沿用，别再让高德重新命名
    locationId = await reassignLocation(id, body.lat!, body.lng!, { nameHint: body.placeName });
  }

  // 归组是读的时候算的（手工优先，其次按位置自动归入），改完位置结果可能就变了，
  // 所以把最新的归属回给前端，编辑浮层不用重新拉一遍全站数据
  const fresh = getMedia(id);
  if (fresh) album = resolveGroup(fresh, groupIndex());

  return NextResponse.json({ ok: true, locationId, tripId: album?.tripId ?? null, sectionId: album?.sectionId ?? null });
}

/** 距上次快照不超过这个时间、且那份快照晚于本作品上传时，才复用它——不然连删十张就打十份快照 */
const REUSE_BACKUP_WITHIN_MS = 10 * 60 * 1000;

/**
 * 删除一个媒体：先确保有一份能回滚的快照，再删数据库行与磁盘文件。
 * 删掉的原始文件在下一次快照里就不存在了，所以"删前自动备份"是这条接口的安全网。
 */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "未登录" }, { status: 401 });
  }
  const { id } = await ctx.params;
  const media = getMedia(id);
  if (!media) return NextResponse.json({ error: "媒体不存在" }, { status: 404 });

  let backup = "";
  try {
    const newest = listBackups(DATA_DIR)[0];
    const snapMs = newest ? Date.parse(newest.createdAt) : 0;
    // 复用有两个条件：够近，**而且必须晚于这个作品传上来的时间**——
    // 一份早于本次上传的快照里根本没有这个文件，拿它当"回滚点"是假的。
    const reusable = !!newest && Date.now() - snapMs < REUSE_BACKUP_WITHIN_MS && snapMs >= (media.created_at ?? 0);
    if (reusable) {
      backup = newest!.name;
    } else {
      const info = await createBackup(DATA_DIR, "pre-delete");
      backup = info.name;
    }
  } catch (err) {
    // 备份没成就不能删：宁可拒绝操作，也不要留下无法回滚的删除
    return NextResponse.json(
      { error: `删除已取消：先打快照失败了（${(err as Error).message}）` },
      { status: 500 },
    );
  }

  const result = deleteMedia(id);
  if (!result) return NextResponse.json({ error: "删除失败：记录已不存在" }, { status: 404 });

  return NextResponse.json({
    ok: true,
    backup,
    removedFiles: result.removedFiles,
    freedBytes: result.filesBytes,
    cancelledJobs: result.cancelledJobs,
    locationEmptied: result.locationEmptied,
    message: `已删除（清理 ${result.removedFiles} 个文件），回滚快照：${backup}`,
  });
}
