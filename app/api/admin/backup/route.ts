import { NextResponse } from "next/server";
import { DATA_DIR } from "@/lib/db";
import { isAdmin } from "@/lib/server/auth";
import { createBackup, listBackups } from "@/lib/server/backup";

/** GET 列出已有备份；POST 立即新建一份；删某一份走 /api/admin/backup/[name] */
export async function GET() {
  if (!(await isAdmin())) return NextResponse.json({ error: "未登录" }, { status: 401 });
  return NextResponse.json({ backups: listBackups(DATA_DIR) });
}

export async function POST(req: Request) {
  if (!(await isAdmin())) return NextResponse.json({ error: "未登录" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { reason?: string };
  try {
    const info = await createBackup(DATA_DIR, body.reason || "admin");
    return NextResponse.json({ ok: true, backup: info });
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
