import { NextResponse } from "next/server";
import { adminCookieName, isAdmin } from "@/lib/server/auth";

export async function GET() {
  return NextResponse.json({ authed: await isAdmin() });
}

export async function POST() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(adminCookieName(), "", { httpOnly: true, path: "/", maxAge: 0 });
  return res;
}
