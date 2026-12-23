import { NextResponse } from "next/server";
import { DATA_DIR } from "@/lib/db";
import { isAdmin } from "@/lib/server/auth";
import { encryptFile, passphraseFromEnv } from "@/lib/server/backup";
import { describeTarget, syncBackups, syncTargetFromEnv } from "@/lib/server/sync";

/** 站外快照加密推送：有口令才加密，没口令就明文推（结果里会警告） */
function encryptHook() {
  const pass = passphraseFromEnv(process.env);
  return pass ? (src: string, dst: string) => encryptFile(src, dst, pass) : null;
}

/** GET 只报配置状态（不碰网络）；POST 真正推一次 */
export async function GET() {
  if (!(await isAdmin())) return NextResponse.json({ error: "未登录" }, { status: 401 });
  try {
    const target = syncTargetFromEnv(process.env);
    const keep = Number(process.env.SYNC_KEEP);
    let encrypted = false;
    let encryptError: string | null = null;
    try {
      encrypted = !!passphraseFromEnv(process.env);
    } catch (err) {
      encryptError = (err as Error).message;
    }
    return NextResponse.json({
      configured: true,
      target: describeTarget(target),
      keep: Number.isFinite(keep) && keep > 0 ? Math.floor(keep) : 10,
      encrypted,
      encryptError,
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
    const res = await syncBackups(DATA_DIR, target, { encrypt: encryptHook() });
    return NextResponse.json(res);
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 500 });
  }
}
