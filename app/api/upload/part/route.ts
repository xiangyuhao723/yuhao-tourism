import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/server/auth";
import { receivedParts, writePart } from "@/lib/server/uploads";

/**
 * 分片上传第 2 步：收一片原始字节（body 就是文件的一段，不是 multipart）。
 * 同一片重传是覆盖写，所以网络抖一下、前端重发同一个片号是安全的。
 */
export async function POST(req: Request) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "未登录" }, { status: 401 });
  }

  const url = new URL(req.url);
  const uploadId = url.searchParams.get("uploadId") ?? "";
  const index = Number(url.searchParams.get("index"));
  if (!uploadId || !Number.isInteger(index)) {
    return NextResponse.json({ error: "缺 uploadId 或 index" }, { status: 400 });
  }

  const buf = Buffer.from(await req.arrayBuffer());
  try {
    await writePart(uploadId, index, buf);
  } catch (err) {
    return NextResponse.json({ error: (err as Error).message }, { status: 400 });
  }

  const received = await receivedParts(uploadId);
  return NextResponse.json({ ok: true, received: received.length });
}
