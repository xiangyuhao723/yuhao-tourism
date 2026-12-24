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
  const now = new Date();

  const staticPages: MetadataRoute.Sitemap = [
    { url: `${origin}/`, lastModified: now, changeFrequency: "weekly", priority: 1 },
    { url: `${origin}/timeline`, lastModified: now, changeFrequency: "weekly", priority: 0.8 },
    { url: `${origin}/about`, lastModified: now, changeFrequency: "monthly", priority: 0.5 },
  ];

  const trips = listTrips()
    .filter((t) => tripPublicInfo(t.id).count > 0)
    .map((t) => ({
      url: `${origin}/t/${encodeURIComponent(t.id)}`,
      lastModified: now,
      changeFrequency: "monthly" as const,
      priority: 0.7,
    }));

  const places = listLocations()
    .filter((l) => (locationPublicInfo(l.id)?.count ?? 0) > 0)
    .map((l) => ({
      url: `${origin}/p/${encodeURIComponent(l.id)}`,
      lastModified: now,
      changeFrequency: "monthly" as const,
      priority: 0.6,
    }));

  return [...staticPages, ...trips, ...places];
}
