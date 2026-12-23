import exifr from "exifr";

export interface ParsedMeta {
  lat: number | null;
  lng: number | null;
  takenAt: number | null;
  /** 时间来自无时区的 DateTimeOriginal，未经时区校正 */
  tzGuessed: boolean;
  width: number | null;
  height: number | null;
  make: string | null;
  model: string | null;
  exif: Record<string, unknown>;
}

/**
 * EXIF 里的时间有两类：
 *  - DateTimeOriginal：拍摄地当时的墙上时间，不带时区。exifr 按服务器本地时区解读，
 *    所以服务器时区要和拍摄地一致才准；解读不出 GPS 时间时标记 tzGuessed。
 *  - GPSDateStamp / GPSTimeStamp：UTC，跨时区旅行时用它校正。
 */
function parseExifDate(value: string | Date | undefined | null): number | null {
  if (value === undefined || value === null) return null;
  // exifr 默认把日期字段转成 Date
  if (value instanceof Date) return value.getTime();

  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})/);
  if (iso) return Date.UTC(+iso[1], +iso[2] - 1, +iso[3], +iso[4], +iso[5], +iso[6]);

  const exif = value.match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (exif) return Date.UTC(+exif[1], +exif[2] - 1, +exif[3], +exif[4], +exif[5], +exif[6]);

  // 只有时刻（GPSTimeStamp 常见）
  const timeOnly = value.match(/^(\d{2}):(\d{2}):(\d{2})/);
  if (timeOnly) return Date.UTC(1970, 0, 1, +timeOnly[1], +timeOnly[2], +timeOnly[3]);

  return null;
}

function validCoord(lat: number | null, lng: number | null): boolean {
  if (lat === null || lng === null) return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && lat !== 0 && lng !== 0;
}

/** 度分秒数组 → 十进制度；ref 是 N/S/E/W */
function dmsToDeg(value: unknown, ref: unknown): number | null {
  if (!Array.isArray(value) || value.length < 2) return null;
  const [d, m, s] = value as number[];
  if (typeof d !== "number" || typeof m !== "number") return null;
  const deg = d + m / 60 + (typeof s === "number" ? s : 0) / 3600;
  const r = String(ref ?? "").toUpperCase();
  if (r.startsWith("S") || r.startsWith("W")) return -deg;
  return deg;
}

/**
 * 读照片的 EXIF：坐标、拍摄时间、机型、尺寸。
 * 照片里没有就返回 null，交给后台手动补位置，不猜。
 */
export async function parsePhotoMeta(filePath: string): Promise<ParsedMeta> {
  const empty: ParsedMeta = {
    lat: null,
    lng: null,
    takenAt: null,
    tzGuessed: false,
    width: null,
    height: null,
    make: null,
    model: null,
    exif: {},
  };

  let data: Record<string, unknown> | null = null;
  try {
    data = (await exifr.parse(filePath, [
      "latitude",
      "longitude",
      "GPSLatitude",
      "GPSLongitude",
      "GPSLatitudeRef",
      "GPSLongitudeRef",
      "GPSAltitude",
      "GPSDateStamp",
      "GPSTimeStamp",
      "DateTimeOriginal",
      "CreateDate",
      "Make",
      "Model",
      "ImageWidth",
      "ImageHeight",
      "ExifImageWidth",
      "ExifImageHeight",
      "Orientation",
      "FNumber",
      "ExposureTime",
      "ISOSpeedRatings",
      "FocalLength",
      "LensModel",
    ])) as Record<string, unknown> | null;
  } catch {
    return empty;
  }
  if (!data) return empty;

  // exifr 会额外给出已换算好的 latitude / longitude；没有就用度分秒数组自己算
  const lat =
    typeof data.latitude === "number"
      ? data.latitude
      : dmsToDeg(data.GPSLatitude, data.GPSLatitudeRef);
  const lng =
    typeof data.longitude === "number"
      ? data.longitude
      : dmsToDeg(data.GPSLongitude, data.GPSLongitudeRef);

  // 时间优先用 GPS 的 UTC 时间；没有就用 DateTimeOriginal（无时区，标记为猜测）
  let takenAt: number | null = null;
  let tzGuessed = false;
  const gpsDate = parseExifDate(data.GPSDateStamp as string | Date | undefined);
  const gpsTime = parseExifDate(data.GPSTimeStamp as string | Date | undefined);
  if (gpsDate !== null && gpsTime !== null) {
    // GPSDateStamp 只到日期，GPSTimeStamp 只到时刻，各自按 UTC 解析后合并
    const d = new Date(gpsDate);
    const t = new Date(gpsTime);
    takenAt = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), t.getUTCHours(), t.getUTCMinutes(), t.getUTCSeconds());
  } else {
    takenAt = parseExifDate(data.DateTimeOriginal as string | Date | undefined) ?? parseExifDate(data.CreateDate as string | Date | undefined);
    tzGuessed = takenAt !== null;
  }

  const width = (data.ExifImageWidth as number | undefined) ?? (data.ImageWidth as number | undefined) ?? null;
  const height = (data.ExifImageHeight as number | undefined) ?? (data.ImageHeight as number | undefined) ?? null;

  return {
    lat: validCoord(lat, lng) ? lat : null,
    lng: validCoord(lat, lng) ? lng : null,
    takenAt,
    tzGuessed,
    width,
    height,
    make: (data.Make as string | undefined) ?? null,
    model: (data.Model as string | undefined) ?? null,
    exif: data,
  };
}
