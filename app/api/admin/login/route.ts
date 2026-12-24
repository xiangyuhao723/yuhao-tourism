import { NextResponse } from "next/server";
import { adminCookieName, passwordMatches, sessionSecretStatus, signToken } from "@/lib/server/auth";
import { clientIp, hit, reset } from "@/lib/server/ratelimit";

/** 同一 IP 15 分钟里错 8 次就锁住（撞库成本从"无限"变成"很贵"） */
const MAX_FAILS = 8;
const FAIL_WINDOW_MS = 15 * 60 * 1000;

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { password?: string };
  if (!process.env.ADMIN_PASSWORD) {
    return NextResponse.json({ error: "服务端未配置 ADMIN_PASSWORD" }, { status: 503 });
  }
  // 生产环境缺会话密钥时，后台整体停用（公开页面不受影响）
  const secret = sessionSecretStatus();
  if (!secret.ok) {
    return NextResponse.json({ error: secret.reason ?? "服务端未配置 SESSION_SECRET" }, { status: 503 });
  }

  const ip = clientIp(req);
  const limit = hit(`login:${ip}`, MAX_FAILS, FAIL_WINDOW_MS);
  if (!limit.ok) {
    return NextResponse.json(
      { error: `密码错太多次，${Math.ceil(limit.retryAfter / 60)} 分钟后再试` },
      { status: 429, headers: { "Retry-After": String(limit.retryAfter) } },
    );
  }

  if (!passwordMatches(body.password ?? "")) {
    return NextResponse.json({ error: "口令不对" }, { status: 401 });
  }
  // 登录成功就清零：正常用户不该被自己之前打错的次数锁住
  reset(`login:${ip}`);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(adminCookieName(), signToken(), {
    httpOnly: true,
    sameSite: "lax",
    // 生产走 HTTPS，就带上 Secure；本机 http://127.0.0.1:3100 调试时不带
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  return res;
}
