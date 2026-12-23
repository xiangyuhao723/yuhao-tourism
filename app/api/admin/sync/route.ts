import { NextResponse } from "next/server";
import { DATA_DIR } from "@/lib/db";
import { isAdmin } from "@/lib/server/auth";
import { describeTarget, syncBackups, syncTargetFromEnv } from "@/lib/server/sync";

/** GET 只报配置状态（不碰网络）；POST 真正推一次 */
export async function GET() {
  if (!(await isAdmin())) return NextResponse.json({ error: "未登录" }, { status: 401 });
  try {
    const target = syncTargetFromEnv(process.env);
    const keep = Number(process.env.SYNC_KEEP);
    return NextResponse.json({
      configured: true,
      target: describeTarget(target),
      keep: Number.isFinite(keep) && keep > 0 ? Math.floor(keep) : 10,
    });
  } catch (err) {
    return NextResponse.json({ configured: false, error: (err as Error).message });
  }
}

export async function POST() {
  if (!(await isAdmin())) return NextResponse.json({ error: "未登录" }, { status: 401 });
  let target;
  try {
    target = syncTargetFromEnv(process.env);
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }
  try {
    const res = await syncBackups(DATA_DIR, target);
    return NextResponse.json(res);
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
