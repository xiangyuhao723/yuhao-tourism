import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

/**
 * 后台鉴权：只有你能上传和管理。
 * 口令来自环境变量 ADMIN_PASSWORD，会话用 HMAC 签名的 HttpOnly cookie。
 */

const COOKIE = "yh_admin";

function secret(): string {
  return process.env.SESSION_SECRET ?? "dev-only-secret";
}

export function signToken(): string {
  return createHmac("sha256", secret()).update("admin").digest("hex");
}

export function tokenMatches(token: string | undefined): boolean {
  if (!token) return false;
  const expected = Buffer.from(signToken());
  const given = Buffer.from(token);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export async function isAdmin(): Promise<boolean> {
  const store = await cookies();
  return tokenMatches(store.get(COOKIE)?.value);
}

export function adminCookieName(): string {
  return COOKIE;
}

export function passwordMatches(input: string): boolean {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected) return false;
  const a = Buffer.from(input);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
