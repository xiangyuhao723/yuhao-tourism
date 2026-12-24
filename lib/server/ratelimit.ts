/**
 * 极简限流：按「用途 + IP」计数，进程内存里存，重启就清空。
 *
 * 单进程部署够用（VPS 上就一个 Node 进程）；以后要多实例就把这里换成 Redis。
 *
 * 取 IP：优先 x-forwarded-for 的第一段（反代 Caddy 会带），再退到 x-real-ip。
 * 前提是**应用只经反代暴露**——如果端口直接对外，XFF 可以伪造，限流就形同虚设。
 */

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();

/** 定时清掉过期的桶，免得进程跑久了内存慢慢涨 */
const timer = setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
}, 60_000);
timer.unref?.();

export interface LimitResult {
  ok: boolean;
  /** 还要等多少秒 */
  retryAfter: number;
}

/** 记一次，超了就返回 ok:false */
export function hit(key: string, limit: number, windowMs: number): LimitResult {
  const now = Date.now();
  const b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true, retryAfter: 0 };
  }
  b.count += 1;
  if (b.count > limit) {
    return { ok: false, retryAfter: Math.max(1, Math.ceil((b.resetAt - now) / 1000)) };
  }
  return { ok: true, retryAfter: 0 };
}

/** 清零（登录成功时用：别让正常用户被之前的失败次数锁住） */
export function reset(key: string) {
  buckets.delete(key);
}

/** 从请求里取客户端 IP */
export function clientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim() || "unknown";
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}
