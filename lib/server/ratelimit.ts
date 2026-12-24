/**
 * 极简限流：按「用途 + IP」计数，进程内存里存，重启就清空。
 *
 * 单进程部署够用（VPS 上就一个 Node 进程）；以后要多实例就把这里换成 Redis。
 *
 * 取 IP：取 `x-forwarded-for` 的**最后**一段，再退到 `x-real-ip`。
 * 为什么不是第一段——Caddy 的 `reverse_proxy` 对客户端自带的 XFF 是**追加**真实对端地址，
 * 不是覆盖。取第一段等于相信攻击者自己填的头部，每请求换一个值就能把按 IP 的桶全绕开。
 * 前提是**应用只经反代暴露**（compose 里 web 只 expose 不 publish）；真要把 3000 直接对外，
 * 任何转发头都能伪造，这里的限流就只能防"同一个老实人连点"了。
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
  if (xff) {
    // 取**最后**一段：Caddy 对已有的 XFF 是追加而不是覆盖，第一段是客户端自己填的
    const last = xff.split(",").pop()?.trim();
    if (last) return last;
  }
  return req.headers.get("x-real-ip")?.trim() || "unknown";
}
