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

  useEffect(() => {
    let alive = true;
    fetch("/api/map-data", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive || !d || !Array.isArray(d.locations)) return;
        setLocations(d.locations);
        setMedia(d.media ?? []);
        setTrips(Array.isArray(d.trips) ? d.trips : []);
        setSections(Array.isArray(d.sections) ? d.sections : []);
        setSiteDefault(isThemeId(d.defaultTheme) ? d.defaultTheme : null);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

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

  return { locations, media, trips, sections, siteDefault, byLocation, source, loading };
}
