import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DATA_DIR } from "../db";
import { cacheFileIn, listCachedFiles, tilePath, touchIfStale, trimCache } from "./tilecache";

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
 * **有容量上限**（`TILE_CACHE_MAX_MB`，默认 256MB）：只增不减的话，访客一多就把磁盘吃光，
 * 而那台机器上还放着照片。淘汰逻辑（LRU）在 lib/server/tilecache.ts。
 */

export const TILE_CACHE_DIR = process.env.TILE_CACHE_DIR ?? path.join(DATA_DIR, "tiles");

/** 缓存总量上限。填非法值（0、负数、非数字）时退回 256MB，别退成"无限制" */
export const TILE_CACHE_MAX_BYTES = (() => {
  const mb = Number(process.env.TILE_CACHE_MAX_MB);
  return (Number.isFinite(mb) && mb > 0 ? mb : 256) * 1024 * 1024;
})();

/** 每写这么多次盘才检查一轮容量（磁盘统计不便宜，别每个请求都算） */
const TRIM_EVERY_WRITES = 32;

/** 上游瓦片源（只由服务端访问） */
export const TILE_UPSTREAM = "https://tiles.openfreemap.org/planet/latest";

// 纯文件那部分挪到 tilecache.ts 了（那边能被 node 脚本直接 import 做测试），这里转出去
export { tilePath, trimCache };
export function cacheStats(dir = TILE_CACHE_DIR) {
  const files = listCachedFiles(dir);
  return {
    dir,
    files: files.length,
    bytes: files.reduce((s, f) => s + f.size, 0),
    maxBytes: TILE_CACHE_MAX_BYTES,
  };
}

/** 同一个瓦片并发来时只回源一次 */
const inflight = new Map<string, Promise<Buffer | null>>();
let writesSinceTrim = 0;

export async function fetchTile(z: number, x: number, y: number): Promise<{ body: Buffer; etag: string } | null> {
  const file = cacheFileIn(TILE_CACHE_DIR, z, x, y);
  try {
    const info = statSync(file);
    touchIfStale(file, info.mtimeMs);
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
        // 攒够一批再清理，且放到响应之后跑，别拖慢这一次请求
        if (++writesSinceTrim >= TRIM_EVERY_WRITES) {
          writesSinceTrim = 0;
          setImmediate(() => trimCache(TILE_CACHE_DIR, TILE_CACHE_MAX_BYTES));
        }
      } catch {
        /* 写不进去（只读盘？磁盘满？）不影响这次请求 */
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
