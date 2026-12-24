import { readdirSync, rmSync, statSync, utimesSync } from "node:fs";
import path from "node:path";

/**
 * 瓦片磁盘缓存的纯文件部分：形状校验 + 占用统计 + LRU 淘汰。
 *
 * 单独一个文件（不 import 项目里任何东西）是为了能被 `scripts/test-*.mjs` 直接用 node 跑 ——
 * `lib/server/tiles.ts` 依赖数据目录（`lib/db`），node 裸跑解析不了目录导入。
 * 请求回源那部分留在 tiles.ts。
 */

/** 超出上限后清到只剩这个比例，免得每写一片都要清一次 */
export const TRIM_TO = 0.9;
/** 命中缓存时，文件至少隔这么久才刷一次访问时间，避免高频请求把磁盘写满垃圾 */
export const TOUCH_AFTER_MS = 12 * 60 * 60 * 1000;
/** 支持的缩放级别上限（与上游 OpenFreeMap 的 planet/latest 一致） */
export const MAX_ZOOM = 14;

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
  if (z < 0 || z > MAX_ZOOM) return null;
  const max = 2 ** z;
  if (x < 0 || x >= max || y < 0 || y >= max) return null;
  return { z, x, y };
}

/** 缓存里该放哪个文件：z/x/y.pbf 分目录存，一层塞几千个文件也不会挤 */
export function cacheFileIn(dir: string, z: number, x: number, y: number): string {
  return path.join(dir, String(z), String(x), `${y}.pbf`);
}

/** 收集缓存下所有 .pbf（目录只有 z/x 两层，一次递归就够） */
export function listCachedFiles(dir: string): { file: string; size: number; mtimeMs: number }[] {
  const out: { file: string; size: number; mtimeMs: number }[] = [];
  let zDirs: string[];
  try {
    zDirs = readdirSync(dir);
  } catch {
    return out;
  }
  for (const z of zDirs) {
    const zp = path.join(dir, z);
    let stat: ReturnType<typeof statSync>;
    try {
      stat = statSync(zp);
    } catch {
      continue;
    }
    if (!stat.isDirectory()) continue;
    for (const x of readdirSync(zp)) {
      const xp = path.join(zp, x);
      let names: string[];
      try {
        names = readdirSync(xp);
      } catch {
        continue;
      }
      for (const n of names) {
        if (!n.endsWith(".pbf")) continue;
        const f = path.join(xp, n);
        try {
          const st = statSync(f);
          out.push({ file: f, size: st.size, mtimeMs: st.mtimeMs });
        } catch {
          /* 刚被别人删了 */
        }
      }
    }
  }
  return out;
}

/** 正在清理的标记（同一进程里别叠着跑） */
let trimming = false;

/**
 * 按"最久没被用过"淘汰到 maxBytes 的 90%（LRU，访问时间靠命中时 touch 维持）。
 * 顺带把清空了的 x/ 与 z/ 目录删掉，免得留一堆空壳。
 */
export function trimCache(dir: string, maxBytes: number): { deleted: number; bytes: number } {
  if (trimming) return { deleted: 0, bytes: 0 };
  trimming = true;
  try {
    const files = listCachedFiles(dir);
    let total = files.reduce((s, f) => s + f.size, 0);
    if (total <= maxBytes) return { deleted: 0, bytes: total };

    const budget = maxBytes * TRIM_TO;
    files.sort((a, b) => a.mtimeMs - b.mtimeMs);
    let deleted = 0;
    for (const f of files) {
      if (total <= budget) break;
      try {
        rmSync(f.file, { force: true });
        total -= f.size;
        deleted++;
      } catch {
        /* 删不动（权限/正被读）就跳过，下一轮再说 */
      }
    }
    for (const z of readdirSync(dir)) {
      const zp = path.join(dir, z);
      let stat: ReturnType<typeof statSync>;
      try {
        stat = statSync(zp);
      } catch {
        continue;
      }
      if (!stat.isDirectory()) continue;
      for (const x of readdirSync(zp)) {
        const xp = path.join(zp, x);
        try {
          if (readdirSync(xp).length === 0) rmSync(xp, { recursive: true, force: true });
        } catch {
          /* 忽略 */
        }
      }
      try {
        if (readdirSync(zp).length === 0) rmSync(zp, { recursive: true, force: true });
      } catch {
        /* 忽略 */
      }
    }
    return { deleted, bytes: total };
  } finally {
    trimming = false;
  }
}

/** 缓存占用情况（后台要显示，好让人知道这块盘有多大） */
export function cacheUsage(dir: string, maxBytes: number): { dir: string; files: number; bytes: number; maxBytes: number } {
  const files = listCachedFiles(dir);
  return {
    dir,
    files: files.length,
    bytes: files.reduce((s, f) => s + f.size, 0),
    maxBytes,
  };
}

/** 命中缓存时把 mtime 推到"现在"，让淘汰顺序反映真实使用；隔太久才刷一次，避免高频写 */
export function touchIfStale(file: string, mtimeMs: number) {
  if (Date.now() - mtimeMs < TOUCH_AFTER_MS) return;
  try {
    const now = new Date();
    utimesSync(file, now, now);
  } catch {
    /* 刷不动就算了，最多这台机器的淘汰顺序不准 */
  }
}
