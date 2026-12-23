import { getDb, now } from "../db";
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

export function listMedia(opts: { locationId?: string; missingLocation?: boolean; limit?: number } = {}): MediaRow[] {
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
  const sql =
    `SELECT * FROM media ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY taken_at DESC, created_at DESC LIMIT ?`;
  params.push(opts.limit ?? 500);
  return getDb().prepare(sql).all(...params) as unknown as MediaRow[];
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

/** 给前端用的媒体对象，附带可用的预览图路径 */
export function toMedia(row: MediaRow): Media & { thumbPath: string | null; status: string } {
  const thumb = fileVariant(row.id, "thumb");
  const large = fileVariant(row.id, "large");
  const poster = fileVariant(row.id, "poster");
  const video = fileVariant(row.id, "video_720");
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
    posterPath: poster?.path ?? null,
    videoPath: video?.path ?? null,
    status: row.status,
    visibility: row.visibility === "private" ? "private" : "public",
  };
}
