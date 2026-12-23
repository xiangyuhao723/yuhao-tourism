import { NextResponse } from "next/server";
import path from "node:path";
import { DATA_DIR } from "@/lib/db";
import { isAdmin } from "@/lib/server/auth";
import { restoreBackup } from "@/lib/server/backup";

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
