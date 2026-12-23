import { getDb, now } from "../db";
import { MEDIA_DIR } from "../db";
import { addMediaFile, fileVariant, getMedia, updateMedia } from "./media";
import { parsePhotoMeta } from "./exif";
import { makePhotoDerivatives } from "./storage";
import { deriveFileInfo, extractPoster, probeVideo, transcode720 } from "./video";
import { assignLocation } from "./locations";
import path from "node:path";

/**
 * 后台任务队列：数据库表当队列，不引入 Redis。
 * 一次只跑一个任务，避免打满 CPU。
 */

export interface JobRow {
  id: number;
  type: string;
  payload: string | null;
  status: string;
  attempts: number;
  error: string | null;
}

export function enqueue(type: string, payload: unknown): void {
  const t = now();
  getDb()
    .prepare("INSERT INTO jobs (type, payload, status, attempts, created_at, updated_at) VALUES (?, ?, 'pending', 0, ?, ?)")
    .run(type, JSON.stringify(payload), t, t);
}

function claim(): JobRow | undefined {
  const db = getDb();
  const job = db.prepare("SELECT * FROM jobs WHERE status = 'pending' ORDER BY id LIMIT 1").get() as JobRow | undefined;
  if (!job) return undefined;
  db.prepare("UPDATE jobs SET status = 'running', attempts = attempts + 1, updated_at = ? WHERE id = ?").run(now(), job.id);
  return job;
}

function finish(id: number, error?: string): void {
  const db = getDb();
  if (error) {
    db.prepare("UPDATE jobs SET status = 'failed', error = ?, updated_at = ? WHERE id = ?").run(error, now(), id);
  } else {
    db.prepare("UPDATE jobs SET status = 'done', updated_at = ? WHERE id = ?").run(now(), id);
  }
}

/** 处理一张媒体：解析 EXIF → 生成派生图 → 归位 */
async function processMedia(mediaId: string, placeName?: string): Promise<void> {
  const media = getMedia(mediaId);
  if (!media) throw new Error(`媒体不存在 ${mediaId}`);

  const original = fileVariant(mediaId, "original");
  if (!original) throw new Error(`缺少原文件 ${mediaId}`);
  const originalAbs = path.join(MEDIA_DIR, original.path);

  const meta = await parsePhotoMeta(originalAbs);

  const patch: Record<string, unknown> = {
    width: meta.width,
    height: meta.height,
    exif_json: JSON.stringify({ make: meta.make, model: meta.model, tzGuessed: meta.tzGuessed, ...meta.exif }),
  };
  if (meta.takenAt) {
    patch.taken_at = meta.takenAt;
    const d = new Date(meta.takenAt);
    patch.taken_year = d.getUTCFullYear();
    patch.taken_month = d.getUTCMonth() + 1;
  }
  // 上传时已经手动标过位置的，EXIF 不许覆盖（手动与自动平级，但手动是用户明示）
  const manual = media.location_source === "manual" && media.lat != null && media.lng != null;
  if (!manual && meta.lat !== null && meta.lng !== null) {
    patch.lat = meta.lat;
    patch.lng = meta.lng;
    patch.location_source = "exif";
  }
  updateMedia(mediaId, patch);

  const derived = await makePhotoDerivatives(originalAbs, mediaId);
  for (const f of derived.files) {
    addMediaFile({
      media_id: mediaId,
      variant: f.variant,
      path: f.path,
      bytes: f.bytes,
      width: f.width,
      height: f.height,
      format: f.format,
    });
  }

  // EXIF 里没有尺寸时，用图片本身的尺寸补上
  const afterMeta = getMedia(mediaId);
  if (afterMeta && (afterMeta.width === null || afterMeta.height === null)) {
    updateMedia(mediaId, { width: derived.width, height: derived.height });
  }

  const after = getMedia(mediaId);
  if (after?.lat !== null && after?.lat !== undefined && after?.lng !== null && after?.lng !== undefined) {
    await assignLocation(mediaId, after.lat, after.lng, { nameHint: placeName });
  }

  updateMedia(mediaId, { status: "ready", error: null });
}

/** 视频：ffprobe 元数据 → 封面帧 → 720p 转码 → 归位。原文件不动。 */
async function processVideo(mediaId: string, placeName?: string): Promise<void> {
  const media = getMedia(mediaId);
  const original = fileVariant(mediaId, "original");
  if (!original) throw new Error(`缺少原文件 ${mediaId}`);
  const originalAbs = path.join(MEDIA_DIR, original.path);

  const meta = await probeVideo(originalAbs);

  const patch: Record<string, unknown> = {
    width: meta.width,
    height: meta.height,
    duration: meta.duration,
    exif_json: JSON.stringify({ kind: "video", tags: meta.tags }),
  };
  if (meta.takenAt) {
    patch.taken_at = meta.takenAt;
    const d = new Date(meta.takenAt);
    patch.taken_year = d.getUTCFullYear();
    patch.taken_month = d.getUTCMonth() + 1;
  }
  const manual = media?.location_source === "manual" && media.lat != null && media.lng != null;
  if (!manual && meta.lat !== null && meta.lng !== null) {
    patch.lat = meta.lat;
    patch.lng = meta.lng;
    patch.location_source = "exif";
  }
  updateMedia(mediaId, patch);

  // 先出封面，牌堆里立刻有画面可看；转码慢慢来
  const poster = await extractPoster(originalAbs, meta.duration);
  const posterInfo = await deriveFileInfo(poster, "poster", "webp");
  addMediaFile({ media_id: mediaId, ...posterInfo });

  const clip = await transcode720(originalAbs);
  const clipInfo = await deriveFileInfo(clip, "video_720", "mp4");
  addMediaFile({ media_id: mediaId, ...clipInfo });

  const after = getMedia(mediaId);
  if (after?.lat != null && after?.lng != null) {
    await assignLocation(mediaId, after.lat, after.lng, { nameHint: placeName });
  }

  updateMedia(mediaId, { status: "ready", error: null });
}

let busy = false;
let timer: NodeJS.Timeout | null = null;

export function startWorker(intervalMs = 4000): void {
  if (timer) return;
  timer = setInterval(() => {
    void tick();
  }, intervalMs);
  timer.unref?.();
}

export async function tick(): Promise<void> {
  if (busy) return;
  busy = true;
  try {
    const job = claim();
    if (!job) return;
    try {
      if (job.type === "process_media") {
        const payload = JSON.parse(job.payload ?? "{}") as { mediaId: string; placeName?: string };
        const media = getMedia(payload.mediaId);
        if (media?.kind === "video") await processVideo(payload.mediaId, payload.placeName);
        else await processMedia(payload.mediaId, payload.placeName);
      }
      finish(job.id);
    } catch (err) {
      const message = (err as Error).message;
      finish(job.id, message);
      const payload = JSON.parse(job.payload ?? "{}") as { mediaId?: string };
      if (payload.mediaId) updateMedia(payload.mediaId, { status: "failed", error: message });
    }
  } finally {
    busy = false;
  }
}

export function jobStats(): { pending: number; running: number; failed: number; done: number } {
  const rows = getDb().prepare("SELECT status, COUNT(*) AS n FROM jobs GROUP BY status").all() as {
    status: string;
    n: number;
  }[];
  const out = { pending: 0, running: 0, failed: 0, done: 0 };
  for (const r of rows) {
    if (r.status === "pending") out.pending = r.n;
    if (r.status === "running") out.running = r.n;
    if (r.status === "failed") out.failed = r.n;
    if (r.status === "done") out.done = r.n;
  }
  return out;
}
