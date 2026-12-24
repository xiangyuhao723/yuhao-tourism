import type { MetadataRoute } from "next";
import { listTrips, tripPublicInfo } from "@/lib/server/albums";
import { listLocations, locationPublicInfo } from "@/lib/server/locations";
import { siteOrigin } from "@/lib/server/origin";

/**
 * 站点地图：首页、时间线、关于页，加上每个篇章与每个位置——
 * 这些正是分享链接指向的页面，收录了才搜得到。
 *
 * 只收录"有公开作品"的那些：一个位置可能只剩私密照片，
 * 那就不该出现在给搜索引擎的清单里（页面本身还是能访问的）。
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = await siteOrigin();
  const staticPages: MetadataRoute.Sitemap = [
    { url: `${origin}/`, changeFrequency: "weekly", priority: 1 },
    { url: `${origin}/timeline`, changeFrequency: "weekly", priority: 0.8 },
    { url: `${origin}/about`, changeFrequency: "monthly", priority: 0.5 },
  ];

  // lastmod 用"这一页里最新一张的时间"，不是"这次请求的时间"——
  // 全填当前时间等于没填：搜索引擎会当成站点在瞎报，抓取参考价值归零
  const trips = listTrips()
    .map((t) => ({ id: t.id, info: tripPublicInfo(t.id) }))
    .filter((x) => x.info.count > 0)
    .map((x) => ({
      url: `${origin}/t/${encodeURIComponent(x.id)}`,
      lastModified: x.info.lastAt ? new Date(x.info.lastAt) : undefined,
      changeFrequency: "monthly" as const,
      priority: 0.7,
    }));

  const places = listLocations()
    .map((l) => ({ id: l.id, info: locationPublicInfo(l.id) }))
    .filter((x) => (x.info?.count ?? 0) > 0)
    .map((x) => ({
      url: `${origin}/p/${encodeURIComponent(x.id)}`,
      lastModified: x.info?.lastAt ? new Date(x.info.lastAt) : undefined,
      changeFrequency: "monthly" as const,
      priority: 0.6,
    }));

  return [...staticPages, ...trips, ...places];
}
