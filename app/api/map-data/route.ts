import { NextResponse } from "next/server";
import { groupIndex, listSections, listTrips, resolveGroup } from "@/lib/server/albums";
import { countVisibleMedia, listMedia, toMedia } from "@/lib/server/media";
import { defaultTheme } from "@/lib/server/settings";
import { locationsForMap } from "@/lib/server/locations";

/** 一条 media 序列化后约 300 字节，5000 条 ≈ 1.5MB JSON —— 手机上已经开始有分量了 */
const DEFAULT_MEDIA_CAP = 5000;

/** `MAP_DATA_LIMIT` 可覆盖；填了非正数就当没填 */
function mediaCap(): number {
  const n = Number(process.env.MAP_DATA_LIMIT);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : DEFAULT_MEDIA_CAP;
}

/**
 * 地图首页要的一切：位置（含照片数）+ 媒体列表 + 篇章结构。
 * 私密作品不出现在这里；篇章/景点只是结构，某篇里能看见几张由下面的 media 决定，
 * 所以私密照片所在的篇章会自动少掉那几张。
 *
 * 上限要**筛在 SQL 之后**才成立：以前是 `listMedia({limit:2000})` 再在 JS 里滤掉
 * 私密与失败的，于是上限被那些本来就不给访客看的东西占掉，攒多了会无声少一批公开作品。
 * 现在按"最近优先"取公开可见的前 cap 条，并且把总数一起发出去，
 * 让前台能说"这里只列了最近 N 个"，而不是假装总数就是 N。
 */
export async function GET() {
  const locations = locationsForMap();
  const idx = groupIndex();
  const cap = mediaCap();
  // 多取一条，只为知道"还有没有"，不必再跑一次 COUNT
  const rows = listMedia({ visibleOnly: true, limit: cap + 1 });
  const media = rows.slice(0, cap).map((m) => toMedia(m, resolveGroup(m, idx)));
  return NextResponse.json({
    locations,
    media,
    /** 访客能看见的作品总数（可能大于 media.length）。说"共 N 个作品"用它 */
    mediaTotal: countVisibleMedia().total,
    /** 真被上限截断了：前台要说明，别让人以为站点只有这些 */
    truncated: rows.length > cap,
    trips: listTrips(),
    sections: listSections(),
    // 站长定的默认配色，切换器要在上面标「站点默认」
    defaultTheme: defaultTheme(),
    generatedAt: Date.now(),
  });
}
