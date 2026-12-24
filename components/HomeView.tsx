"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import AlbumBrowser from "@/components/AlbumBrowser";
import PhotoStack from "@/components/PhotoStack";
import PhotoViewer from "@/components/PhotoViewer";
import SearchBox from "@/components/SearchBox";
import ThemeSwitcher from "@/components/ThemeSwitcher";
import { useSiteData } from "@/lib/store";
import type { Location, Media, SearchHit } from "@/lib/types";
import type { JumpTarget } from "@/components/MapCanvas";

const MapCanvas = dynamic(() => import("@/components/MapCanvas"), { ssr: false });

/**
 * 首页本体。地图首页、时间线之外的页面（/t/<篇章>、/p/<位置>）也用它，
 * 只是带着 initialTripId / initialLocationId 进来，一进来就打开对应的东西。
 */
export default function HomeView({
  initialTripId,
  initialLocationId,
}: {
  initialTripId?: string;
  initialLocationId?: string;
}) {
  const { locations, media, byLocation, trips, sections, siteDefault } = useSiteData();
  const [stack, setStack] = useState<{ loc: Location; media: Media[] } | null>(null);
  const [viewer, setViewer] = useState<{ media: Media[]; index: number } | null>(null);
  const [albumsOpen, setAlbumsOpen] = useState(Boolean(initialTripId));
  const [jump, setJump] = useState<JumpTarget | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [placeOpened, setPlaceOpened] = useState(false);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(t);
  }, [toast]);

  const openLocation = useCallback(
    (loc: Location) => {
      const list = byLocation.get(loc.id) ?? [];
      if (list.length === 0) {
        setToast("这里还没有照片");
        return;
      }
      if (list.length === 1) {
        setViewer({ media: list, index: 0 });
        return;
      }
      setStack({ loc, media: list });
    },
    [byLocation],
  );

  // 分享链接 /p/<位置>：等数据到齐再打开那个位置
  useEffect(() => {
    if (!initialLocationId || placeOpened) return;
    const loc = locations.find((l) => l.id === initialLocationId);
    if (!loc) return;
    setPlaceOpened(true);
    openLocation(loc);
  }, [initialLocationId, locations, placeOpened, openLocation]);

  const onPick = useCallback(
    (hit: SearchHit) => {
      setJump({ lat: hit.lat, lng: hit.lng, zoom: hit.locationId ? 9 : 11, nonce: Date.now() });
      if (hit.locationId) {
        const loc = locations.find((l) => l.id === hit.locationId);
        if (loc) openLocation(loc);
        return;
      }
      setToast(`${hit.label} · 这里还没有你的照片`);
    },
    [locations, openLocation],
  );

  return (
    <main className="home">
      <MapCanvas locations={locations} onSelectLocation={openLocation} jump={jump} />

      <div className="topbar">
        <div className="brand">
          <span className="brand-name">David's Tourism</span>
          <span className="brand-sub">地图上的照片</span>
        </div>
        <div className="topbar-actions">
          <button
            className="ghost-btn"
            onClick={() => setJump({ lat: 34, lng: 104, zoom: 1.6, nonce: Date.now() })}
          >
            回到全球
          </button>
          <button className="ghost-btn" onClick={() => setAlbumsOpen(true)}>
            篇章{trips.length ? ` · ${trips.length}` : ""}
          </button>
          <Link className="ghost-btn" href="/timeline">
            时间线
          </Link>
          <Link className="ghost-btn" href="/about">
            关于
          </Link>
          <Link className="ghost-btn" href="/admin">
            后台
          </Link>
          <ThemeSwitcher siteDefault={siteDefault ?? undefined} />
        </div>
      </div>

      <SearchBox locations={locations} onPick={onPick} />

      <div className="map-legend">
        <div>
          <span className="legend-dot" />
          光点越亮越大 = 那里拍得越多
        </div>
        <div>放大到城市级别，光点会散成一枚枚图钉</div>
      </div>

      {toast && <div className="toast">{toast}</div>}

      {stack && (
        <PhotoStack
          media={stack.media}
          name={stack.loc.name}
          locationId={stack.loc.id}
          onOpen={(index) => {
            setViewer({ media: stack.media, index });
            setStack(null);
          }}
          onClose={() => setStack(null)}
        />
      )}

      {albumsOpen && (
        <AlbumBrowser
          trips={trips}
          sections={sections}
          media={media}
          initialTripId={initialTripId}
          onClose={() => setAlbumsOpen(false)}
          onOpenMedia={(list, index) => setViewer({ media: list, index })}
        />
      )}

      {viewer && (
        <PhotoViewer
          media={viewer.media}
          index={viewer.index}
          onIndexChange={(index) => setViewer((v) => (v ? { ...v, index } : v))}
          onClose={() => setViewer(null)}
          albums={{ trips, sections }}
        />
      )}
    </main>
  );
}
