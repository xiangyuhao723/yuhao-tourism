import { existsSync, readdirSync, rmdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { getDb, MEDIA_DIR, now } from "../db";
import type { Group } from "./albums";
import type { Media } from "../types";

export interface MediaRow {
  id: string;
  kind: string;
  title: string | null;
  caption: string | null;
  taken_at: number | null;
  lat: number | null;
  lng: number | null;
  location_source: string | null;
  location_id: string | null;
  trip_id: string | null;
  section_id: string | null;
  sort_order: number;
  visibility: string;
  is_favorite: number;
  width: number | null;
  height: number | null;
  duration: number | null;
  taken_year: number | null;
  taken_month: number | null;
  exif_json: string | null;
  hue: number | null;
  status: string;
  error: string | null;
  created_at: number;
  updated_at: number;
}

export interface MediaFileRow {
  id: string;
  media_id: string;
  variant: string;
  path: string;
  bytes: number | null;
  width: number | null;
  height: number | null;
  format: string | null;
}

export function insertMedia(row: {
  id: string;
  kind: string;
  hue: number | null;
  status?: string;
  visibility?: string;
  /** 上传时就手动指定了位置（F8 批量标位置） */
  lat?: number | null;
  lng?: number | null;
  locationSource?: string | null;
}): void {
  const t = now();
  getDb()
    .prepare(
      `INSERT INTO media (id, kind, hue, status, visibility, lat, lng, location_source, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      row.id,
      row.kind,
      row.hue,
      row.status ?? "pending",
      row.visibility ?? "public",
      row.lat ?? null,
      row.lng ?? null,
      row.locationSource ?? null,
      t,
      t,
    );
}

export function updateMedia(id: string, patch: Record<string, unknown>): void {
  const keys = Object.keys(patch);
  if (keys.length === 0) return;
  const sets = keys.map((k) => `${k} = ?`).join(", ");
  const values = keys.map((k) => patch[k]);
  getDb()
    .prepare(`UPDATE media SET ${sets}, updated_at = ? WHERE id = ?`)
    .run(...(values as never[]), now(), id);
}

export function getMedia(id: string): MediaRow | undefined {
  return getDb().prepare("SELECT * FROM media WHERE id = ?").get(id) as MediaRow | undefined;
}

/**
 * 访客在前台该看见的条件：非私密，且已就绪或还在排队。
 * 失败/取消的不露出来——否则会出现"点得开但没有图"的位置。
 */
const VISIBLE = "visibility != 'private' AND status IN ('ready','pending')";

export interface MediaQuery {
  locationId?: string;
  missingLocation?: boolean;
  /**
   * 只取前台可见的。**必须筛在 SQL 里**：拿一批回来再 filter 的话，上限被私密和
   * 处理中的条目占掉，返回的条数看着够、实际少了一批公开作品。
   */
  visibleOnly?: boolean;
  limit?: number;
}

export function listMedia(opts: MediaQuery = {}): MediaRow[] {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (opts.locationId) {
    where.push("location_id = ?");
    params.push(opts.locationId);
  }
  if (opts.missingLocation) {
    where.push("lat IS NULL");
    where.push("visibility != 'private'");
  }
  if (opts.visibleOnly) where.push(VISIBLE);
  const sql =
    `SELECT * FROM media ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY taken_at DESC, created_at DESC LIMIT ?`;
  params.push(opts.limit ?? 500);
  return getDb().prepare(sql).all(...params) as unknown as MediaRow[];
}

/**
 * 访客能看见的作品数。
 *
 * 算"这站有多少张照片"必须用它，不能用 listMedia() 的返回长度——后者带 LIMIT，
 * 攒到上限之后数字会停住不动，页面却仍然说"共 N 个作品"。
 */
export function countVisibleMedia(): { total: number; photos: number; videos: number } {
  const row = getDb()
    .prepare(
      `SELECT COUNT(*) AS total, SUM(CASE WHEN kind = 'photo' THEN 1 ELSE 0 END) AS photos
         FROM media WHERE ${VISIBLE}`,
    )
    .get() as { total: number | null; photos: number | null } | undefined;
  const total = Number(row?.total ?? 0);
  const photos = Number(row?.photos ?? 0);
  return { total, photos, videos: total - photos };
}

export function addMediaFile(row: Omit<MediaFileRow, "id"> & { id?: string }): void {
  getDb()
    .prepare(
      `INSERT OR REPLACE INTO media_files (id, media_id, variant, path, bytes, width, height, format)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      row.id ?? `f_${row.media_id}_${row.variant}`,
      row.media_id,
      row.variant,
      row.path,
      row.bytes,
      row.width,
      row.height,
      row.format,
    );
}

export function listMediaFiles(mediaId: string): MediaFileRow[] {
  return getDb().prepare("SELECT * FROM media_files WHERE media_id = ?").all(mediaId) as unknown as MediaFileRow[];
}

export function fileVariant(mediaId: string, variant: string): MediaFileRow | undefined {
  return getDb()
    .prepare("SELECT * FROM media_files WHERE media_id = ? AND variant = ?")
    .get(mediaId, variant) as MediaFileRow | undefined;
}

export interface DeleteResult {
  id: string;
  locationId: string | null;
  removedFiles: number;
  filesBytes: number;
  cancelledJobs: number;
  locationEmptied: boolean;
}

/**
 * 彻底删除一个媒体：数据库行 + 磁盘上的原图与派生文件，并重算所属位置的计数与封面。
 *
 * 约定（与 docs/05 D8「原图永久保留」不冲突的前提是"删之前先备份"）：
 *  - 调用方（DELETE 接口）负责先打一份快照，这里只负责删干净；
 *  - 只删 media_files 里记录过、且解析后仍在 MEDIA_DIR 内的路径，绝不拼出目录之外；
 *  - 目录空了才删目录，里面还有别的东西就留着；
 *  - 位置被删空时保留位置行（万一日后重拍同一处），只是它不再出现在地图上；
 *  - 还在排队的处理任务一并取消，免得删完又被跑一遍。
 */
export function deleteMedia(id: string): DeleteResult | null {
  const db = getDb();
  const media = db.prepare("SELECT * FROM media WHERE id = ?").get(id) as MediaRow | undefined;
  if (!media) return null;
  const files = db.prepare("SELECT * FROM media_files WHERE media_id = ?").all(id) as unknown as MediaFileRow[];

  const cancelled = db
    .prepare("UPDATE jobs SET status = 'cancelled', updated_at = ? WHERE status = 'pending' AND payload LIKE ?")
    .run(now(), `%"mediaId":"${id}"%`);

  const root = path.resolve(MEDIA_DIR);
  const dirs = new Set<string>();
  let removedFiles = 0;
  let filesBytes = 0;
  for (const f of files) {
    const abs = path.resolve(root, f.path);
    if (!abs.startsWith(root + path.sep)) continue;
    dirs.add(path.dirname(abs));
    try {
      filesBytes += statSync(abs).size;
      rmSync(abs, { force: true });
      removedFiles++;
    } catch {
      // 文件本来就不在（重复删除/半途失败）不算错
    }
  }
  for (const dir of dirs) {
    try {
      if (existsSync(dir) && readdirSync(dir).length === 0) rmdirSync(dir);
    } catch {
      // 删不掉就算了，不影响数据一致性
    }
  }

  db.prepare("DELETE FROM media_files WHERE media_id = ?").run(id);
  db.prepare("DELETE FROM media WHERE id = ?").run(id);

  let locationEmptied = false;
  if (media.location_id) {
    const left = (db
      .prepare("SELECT COUNT(*) AS c FROM media WHERE location_id = ?")
      .get(media.location_id) as { c: number }).c;
    const cover = db
      .prepare(
        `SELECT m.id FROM media m
           JOIN media_files mf ON mf.media_id = m.id AND mf.variant IN ('thumb','poster','large')
          WHERE m.location_id = ? AND m.visibility != 'private' AND m.status IN ('ready','pending')
          ORDER BY (m.kind = 'video') ASC,
                   CASE mf.variant WHEN 'thumb' THEN 0 WHEN 'poster' THEN 1 ELSE 2 END ASC,
                   m.sort_order ASC, m.created_at ASC
          LIMIT 1`,
      )
      .get(media.location_id) as { id: string } | undefined;
    db.prepare("UPDATE locations SET media_count = ?, cover_media_id = ?, updated_at = ? WHERE id = ?").run(
      left,
      cover?.id ?? null,
      now(),
      media.location_id,
    );
    locationEmptied = left === 0;
  }

  return {
    id,
    locationId: media.location_id ?? null,
    removedFiles,
    filesBytes,
    cancelledJobs: Number(cancelled.changes),
    locationEmptied,
  };
}

/**
 * 给前端用的媒体对象，附带可用的预览图路径。
 * group 由 lib/server/albums.ts 的 resolveGroup 算好传进来（一次建索引、整批复用），
 * 不传就当没归入任何篇章。
 */
export function toMedia(row: MediaRow, group?: Group): Media & { thumbPath: string | null; status: string } {
  const thumb = fileVariant(row.id, "thumb");
  const large = fileVariant(row.id, "large");
  const poster = fileVariant(row.id, "poster");
  const video = fileVariant(row.id, "video_720");
  const original = fileVariant(row.id, "original");
  return {
    id: row.id,
    kind: row.kind as Media["kind"],
    locationId: row.location_id ?? "",
    title: row.title ?? "",
    caption: row.caption ?? "",
    lat: row.lat ?? 0,
    lng: row.lng ?? 0,
    takenAt: row.taken_at ? new Date(row.taken_at).toISOString() : "1970-01-01T00:00:00Z",
    duration: row.duration,
    hue: row.hue ?? 0,
    thumbPath: thumb?.path ?? large?.path ?? poster?.path ?? null,
    /** 全屏看图用的大图（长边 1600）；没有就退回缩略图 */
    largePath: large?.path ?? poster?.path ?? null,
    /** 原图字节数，用来在"查看原图"按钮上先告诉访客要下多大 */
    originalBytes: original?.bytes ?? null,
    posterPath: poster?.path ?? null,
    videoPath: video?.path ?? null,
    status: row.status,
    visibility: row.visibility === "private" ? "private" : "public",
    tripId: group?.tripId ?? null,
    sectionId: group?.sectionId ?? null,
  };
}
