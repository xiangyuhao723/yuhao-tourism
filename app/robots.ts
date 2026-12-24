import type { MetadataRoute } from "next";
import { siteOrigin } from "@/lib/server/origin";

/**
 * robots.txt：让搜索引擎收录内容页，但别去爬后台和接口。
 */
export default async function robots(): Promise<MetadataRoute.Robots> {
  const origin = await siteOrigin();
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/admin/", "/api/"],
      },
    ],
    sitemap: `${origin}/sitemap.xml`,
  };
}
