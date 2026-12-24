import { NextResponse } from "next/server";
import { DATA_DIR } from "@/lib/db";
import { isAdmin } from "@/lib/server/auth";
import { encryptFile, passphraseFromEnv, readBackupHealth, recordHealth } from "@/lib/server/backup";
import { describeTarget, syncBackups, syncTargetFromEnv } from "@/lib/server/sync";

/** 站外快照加密推送：有口令才加密，没口令就明文推（结果里会警告） */
function encryptHook() {
  const pass = passphraseFromEnv(process.env);
  return pass ? (src: string, dst: string) => encryptFile(src, dst, pass) : null;
}

/** GET 只报配置状态与上次同步结果（不碰网络）；POST 真正推一次 */
export async function GET() {
  if (!(await isAdmin())) return NextResponse.json({ error: "未登录" }, { status: 401 });
  const health = readBackupHealth(DATA_DIR);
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
      health,
    });
  } catch (err) {
    return NextResponse.json({ configured: false, error: (err as Error).message, health });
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
  const label = describeTarget(target);
  try {
    const res = await syncBackups(DATA_DIR, target, { encrypt: encryptHook() });
    // 记一笔，后台"上次异地推送是多久前"和部署检查都读这个
    recordHealth(
      DATA_DIR,
      res.ok
        ? {
            lastSyncAt: new Date().toISOString(),
            lastSyncTarget: label,
            lastSyncPushed: res.pushed.length,
            lastSyncRemote: res.remote.length,
            lastSyncError: undefined,
            lastSyncErrorAt: undefined,
          }
        : { lastSyncTarget: label, lastSyncError: res.message, lastSyncErrorAt: new Date().toISOString() },
    );
    return NextResponse.json(res);
  } catch (err) {
    const message = (err as Error).message;
    recordHealth(DATA_DIR, { lastSyncTarget: label, lastSyncError: message, lastSyncErrorAt: new Date().toISOString() });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
