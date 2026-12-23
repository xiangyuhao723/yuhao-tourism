"use client";

import { useEffect, useMemo, useState } from "react";
import type { Location, Media } from "./types";

export interface SiteData {
  locations: Location[];
  media: Media[];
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

  return { locations, media, byLocation, source, loading };
}
