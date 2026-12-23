import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/server/auth";
import { startWorker, tick } from "@/lib/server/jobs";
import { registerOriginal } from "@/lib/server/ingest";
import { assembleOriginal, readSession } from "@/lib/server/uploads";

/**
 * 分片上传第 3 步：把所有分片拼成 original，登记进库并排解析。
 * 拼不上（缺片、大小不符）就保留会话不删，前端补传那几片再调一次。
 */
export async function POST(req: Request) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "未登录" }, { status: 401 });
  }

  const body = (await req.json().catch(() => null)) as { uploadId?: string } | null;
  const uploadId = String(body?.uploadId ?? "");
  const meta = await readSession(uploadId);
  if (!meta) {
    return NextResponse.json({ error: "会话不存在或已过期，重新选文件上传" }, { status: 404 });
  }

  startWorker();

  let out: { mediaId: string; relPath: string; bytes: number };
  try {
    out = await assembleOriginal(meta);
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }

  await registerOriginal({
    id: out.mediaId,
    kind: meta.kind,
    relPath: out.relPath,
    bytes: out.bytes,
    lat: meta.lat,
    lng: meta.lng,
    placeName: meta.placeName,
  });
  // 立刻开始处理第一批，不等下一个轮询周期
  void tick();

  return NextResponse.json({
    accepted: { id: out.mediaId, name: meta.name, status: "pending", bytes: out.bytes },
  });
}
