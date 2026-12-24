import { headers } from "next/headers";

/**
 * 站点对外的地址（绝对 URL）。分享卡片、robots、sitemap 都用它。
 *
 * 优先环境变量 SITE_URL；没有就从请求头推（反代会带 x-forwarded-*）。
 * 上线时把 SITE_URL 填成真实域名，分享出去的链接才是对的那个。
 */
export async function siteOrigin(): Promise<string> {
  const env = process.env.SITE_URL?.trim();
  if (env) return env.replace(/\/+$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const local = host.startsWith("localhost") || host.startsWith("127.");
  const proto = h.get("x-forwarded-proto") ?? (local ? "http" : "https");
  return `${proto}://${host}`;
}
