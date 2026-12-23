import { NextResponse } from "next/server";
import path from "node:path";
import { DATA_DIR } from "@/lib/db";
import { isAdmin } from "@/lib/server/auth";
import { deleteBackup, listBackups, restoreBackup } from "@/lib/server/backup";

/** POST {action:"verify"} → 只读校验某份备份，不落盘、不改动现有数据 */
export async function POST(req: Request, ctx: { params: Promise<{ name: string }> }) {
  if (!(await isAdmin())) return NextResponse.json({ error: "未登录" }, { status: 401 });
  const { name } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as { action?: string };

  // 只接受 backups 目录下的合法文件名，防路径穿越
  if (!/^backup-[\w:.\-]+\.tar\.gz$/.test(name)) {
    return NextResponse.json({ error: "非法备份名" }, { status: 400 });
  }
  const file = path.join(DATA_DIR, "backups", name);

  if (body.action === "verify") {
    const res = await restoreBackup(file, "", { verifyOnly: true });
    return NextResponse.json(res);
  }
  return NextResponse.json({ error: "未知操作" }, { status: 400 });
}

/**
 * 删掉这份快照文件。两段式确认在前端，这里管名字合法、路径不出 backups 目录，
 * 以及不许把仅剩的最后一份删掉（见 lib/server/backup.ts 的 deleteBackup）。
 * 只动快照文件，网站上的作品与数据库一概不碰。
 */
export async function DELETE(_req: Request, ctx: { params: Promise<{ name: string }> }) {
  if (!(await isAdmin())) return NextResponse.json({ error: "未登录" }, { status: 401 });
  const { name } = await ctx.params;
  const result = deleteBackup(DATA_DIR, name);
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: result.missing ? 404 : 400 });
  }
  return NextResponse.json({
    ok: true,
    freedBytes: result.bytes,
    backups: listBackups(DATA_DIR),
    message: `已删除 ${name}，腾出 ${(result.bytes / 1024 / 1024).toFixed(1)}MB`,
  });
}
