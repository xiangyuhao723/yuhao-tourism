"use client";

import { useEffect, useMemo, useState } from "react";
import type { Location, Media, Section, Trip } from "./types";
import { isThemeId, type ThemeId } from "./themes";

export interface SiteData {
  locations: Location[];
  media: Media[];
  /** 篇章结构；照片靠自身的 tripId/sectionId 归进去（服务端算好的） */
  trips: Trip[];
  sections: Section[];
  /** 站长定的默认配色，null = 还没拿到数据（切换器先不标「站点默认」） */
  siteDefault: ThemeId | null;
  byLocation: Map<string, Media[]>;
  source: "api" | "mock";
  loading: boolean;
  /** 这次数据没拿到（网络断了、接口 500、返回的不是数组）。空数组是"真的没有内容"，不算错 */
  error: string | null;
  /** 重新拉一次（错误提示里那个「再试一次」用这个） */
  reload: () => void;
  /** 访客能看见的作品总数，可能大于 media.length（被 /api/map-data 的上限截过） */
  mediaTotal: number;
  /** 上面的总数确实被截断了，前台要说一句，别让人以为站点只有这些 */
  truncated: boolean;
}

/**
 * 全站数据。数据只来自后端数据库（/api/map-data）——
 * 库里没有内容就是没有内容，不再退回 mock 占位数据。
 */
export function useSiteData(): SiteData {
  const [locations, setLocations] = useState<Location[]>([]);
  const [media, setMedia] = useState<Media[]>([]);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [siteDefault, setSiteDefault] = useState<ThemeId | null>(null);
  const [source] = useState<"api" | "mock">("api");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mediaTotal, setMediaTotal] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let alive = true;
    setError(null);
    fetch("/api/map-data", { cache: "no-store" })
      .then((r) => {
        if (!r.ok) throw new Error(`接口返回 ${r.status}`);
        return r.json();
      })
      .then((d) => {
        if (!alive) return;
        if (!d || !Array.isArray(d.locations)) throw new Error("返回的数据不是预期结构");
        setLocations(d.locations);
        setMedia(d.media ?? []);
        setMediaTotal(typeof d.mediaTotal === "number" ? d.mediaTotal : (d.media ?? []).length);
        setTruncated(!!d.truncated);
        setTrips(Array.isArray(d.trips) ? d.trips : []);
        setSections(Array.isArray(d.sections) ? d.sections : []);
        setSiteDefault(isThemeId(d.defaultTheme) ? d.defaultTheme : null);
      })
      // 出错要说得出"没拿到"：静默把 loading 关掉的话，访客看到的是一张没有光点的
      // 空地图，跟"站长还没上传照片"长得一模一样，而且永远不会自己好
      .catch((err: Error) => {
        console.warn("[地图数据] 加载失败：", err.message);
        if (alive) setError(err.message || "未知错误");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [nonce]);

  const byLocation = useMemo(() => {
    const map = new Map<string, Media[]>();
    for (const m of media) {
      const list = map.get(m.locationId) ?? [];
      list.push(m);
      map.set(m.locationId, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.takenAt.localeCompare(b.takenAt));
    }
    return map;
  }, [media]);

  return {
    locations,
    media,
    trips,
    sections,
    siteDefault,
    byLocation,
    source,
    loading,
    error,
    reload: () => setNonce((n) => n + 1),
    mediaTotal,
    truncated,
  };
}
