import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { isAdmin } from "@/lib/server/auth";
import { enqueue, startWorker, tick } from "@/lib/server/jobs";
import { addMediaFile, insertMedia } from "@/lib/server/media";
import { MAX_UPLOAD_BYTES, hashHue, isImage, isVideo, saveOriginal } from "@/lib/server/storage";

/**
 * 上传：原始字节先落盘，再排队解析。
 * 任何一步失败都不会丢原文件。
 */
export async function POST(req: Request) {
  if (!(await isAdmin())) {
    return NextResponse.json({ error: "未登录" }, { status: 401 });
  }

  const form = await req.formData();
  const files = form.getAll("files").filter((f): f is File => f instanceof File);
  if (files.length === 0) {
    return NextResponse.json({ error: "没有文件" }, { status: 400 });
  }

  // 上传面板里手动指定的位置（F8：批量套用到这一批全部文件）
  const rawLat = form.get("lat");
  const rawLng = form.get("lng");
  const placeName = String(form.get("placeName") ?? "").trim() || undefined;
  // 必须显式判空：Number(null) === 0，会让没填坐标的批次被当成标在 (0,0)（几内亚湾）
  const hasManual = typeof rawLat === "string" && typeof rawLng === "string" && rawLat !== "" && rawLng !== "";
  let manualLat = NaN;
  let manualLng = NaN;
  if (hasManual) {
    manualLat = Number(rawLat);
    manualLng = Number(rawLng);
    if (!Number.isFinite(manualLat) || !Number.isFinite(manualLng) || Math.abs(manualLat) > 90 || Math.abs(manualLng) > 180) {
      return NextResponse.json({ error: "手动坐标不合法（纬度 ±90，经度 ±180）" }, { status: 400 });
    }
  }

  // 解析队列在这里跑起来（不依赖服务端启动时机）
  startWorker();

  const accepted: { id: string; name: string; status: string }[] = [];
  const rejected: { name: string; reason: string }[] = [];

  for (const file of files) {
    const kind = isImage(file.name) ? "photo" : isVideo(file.name) ? "video" : null;
    if (!kind) {
      rejected.push({ name: file.name, reason: "只接受图片或视频" });
      continue;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      rejected.push({ name: file.name, reason: `超过 ${Math.round(MAX_UPLOAD_BYTES / 1024 / 1024)}MB 上限（分片上传未做）` });
      continue;
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const id = `m_${randomUUID()}`;
    const relPath = await saveOriginal(buffer, id, file.name);

    insertMedia({
      id,
      kind,
      hue: hashHue(buffer),
      status: "pending",
      lat: hasManual ? manualLat : null,
      lng: hasManual ? manualLng : null,
      locationSource: hasManual ? "manual" : null,
    });
    addMediaFile({
      media_id: id,
      variant: "original",
      path: relPath,
      bytes: buffer.length,
      width: null,
      height: null,
      format: null,
    });
    enqueue("process_media", { mediaId: id, placeName });

    accepted.push({ id, name: file.name, status: "pending" });
  }

  // 立刻开始处理第一批，不等下一个轮询周期
  void tick();

  return NextResponse.json({ accepted, rejected });
}
