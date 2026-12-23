import { NextResponse } from "next/server";
import { adminCookieName, passwordMatches, signToken } from "@/lib/server/auth";

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { password?: string };
  if (!process.env.ADMIN_PASSWORD) {
    return NextResponse.json({ error: "服务端未配置 ADMIN_PASSWORD" }, { status: 503 });
  }
  if (!passwordMatches(body.password ?? "")) {
    return NextResponse.json({ error: "口令不对" }, { status: 401 });
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(adminCookieName(), signToken(), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  return res;
}
