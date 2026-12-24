import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DATA_DIR } from "../db";

/**
 * 底图瓦片的同域反代 + 磁盘缓存。
 *
 * 为什么不让浏览器直接去 openfreemap：
 *   1. 装了广告拦截的访客会丢掉**全部精细层**（EasyPrivacy 规则里就有 openfreemap）；
 *   2. 国内访问瓦片源慢（实测一个往返 0.6–3.4 秒，握手占大头），
 *      同一屏要十几个瓦片，不缓存就是每次去新地方都等 1–3 秒；
 *   3. 瓦片请求与站点同协议同域，访客的 IP 不会直接交给第三方。
 *
 * 缓存目录：TILE_CACHE_DIR（默认在数据目录下的 tiles/），跟照片、数据库同一个卷。
 */

export const TILE_CACHE_DIR = process.env.TILE_CACHE_DIR ?? path.join(DATA_DIR, "tiles");

/** 上游瓦片源（只由服务端访问） */
export const TILE_UPSTREAM = "https://tiles.openfreemap.org/planet/latest";

/** 只接受 {z}/{x}/{y}.pbf 这种形状，别的（尤其带 .. 的）一律拒绝 */
export function tilePath(parts: string[]): { z: number; x: number; y: number } | null {
  if (parts.length !== 3) return null;
  const [zs, xs, ys] = parts;
  if (!/^\d{1,2}$/.test(zs) || !/^\d{1,7}$/.test(xs)) return null;
  if (!ys.endsWith(".pbf")) return null;
  // 先去掉后缀再验数字，否则 "12.pbf" 会因为带点被判非法
  const yn = ys.slice(0, -4);
  if (!/^\d{1,7}$/.test(yn)) return null;
  const z = Number(zs);
  const x = Number(xs);
  const y = Number(yn);
  // 缩放级别 0–14，x/y 必须在该级别的范围内
  if (z < 0 || z > 14) return null;
  const max = 2 ** z;
  if (x < 0 || x >= max || y < 0 || y >= max) return null;
  return { z, x, y };
}

function cacheFile(z: number, x: number, y: number): string {
  // z/x/y 分目录存，目录层数浅、文件数多也不会挤在一层
  return path.join(TILE_CACHE_DIR, String(z), String(x), `${y}.pbf`);
}

/** 同一个瓦片并发来时只回源一次 */
const inflight = new Map<string, Promise<Buffer | null>>();

export async function fetchTile(z: number, x: number, y: number): Promise<{ body: Buffer; etag: string } | null> {
  const file = cacheFile(z, x, y);
  try {
    const info = statSync(file);
    return { body: readFileSync(file), etag: `"${info.size}-${Math.round(info.mtimeMs)}"` };
  } catch {
    /* 缓存里没有，往上游要 */
  }

  const key = `${z}/${x}/${y}`;
  const pending = inflight.get(key);
  if (pending) {
    const body = await pending;
    return body ? { body, etag: etagOf(body) } : null;
  }

  const job = (async () => {
    try {
      const res = await fetch(`${TILE_UPSTREAM}/${z}/${x}/${y}.pbf`, {
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) return null;
      const body = Buffer.from(await res.arrayBuffer());
      try {
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, body);
      } catch {
        /* 写不进去（只读盘？）不影响这次请求 */
      }
      return body;
    } catch {
      return null;
    } finally {
      inflight.delete(key);
    }
  })();

  inflight.set(key, job);
  const body = await job;
  return body ? { body, etag: etagOf(body) } : null;
}

function etagOf(body: Buffer): string {
  return `"${body.length.toString(16)}-${body.subarray(0, 16).toString("hex")}"`;
}
