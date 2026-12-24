"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import AlbumBrowser from "@/components/AlbumBrowser";
import LocationList from "@/components/LocationList";
import PhotoStack from "@/components/PhotoStack";
import PhotoViewer from "@/components/PhotoViewer";
import SearchBox from "@/components/SearchBox";
import ThemeSwitcher from "@/components/ThemeSwitcher";
import { useSiteData } from "@/lib/store";
import { supportsWebGL } from "@/lib/webgl";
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
  const { locations, media, byLocation, trips, sections, siteDefault, error, reload } =
    useSiteData();
  const [stack, setStack] = useState<{ loc: Location; media: Media[] } | null>(null);
  const [viewer, setViewer] = useState<{ media: Media[]; index: number } | null>(null);
  const [albumsOpen, setAlbumsOpen] = useState(Boolean(initialTripId));
  const [jump, setJump] = useState<JumpTarget | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [placeOpened, setPlaceOpened] = useState(false);
  // null = 还没探（只在客户端能探，所以首帧先占位，别让地图在没 WebGL 的设备上构造失败）
  const [glOk, setGlOk] = useState<boolean | null>(null);

  useEffect(() => {
    setGlOk(supportsWebGL());
  }, []);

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
      {glOk === null ? (
        <div className="map-canvas" aria-hidden="true" />
      ) : glOk ? (
        <MapCanvas locations={locations} onSelectLocation={openLocation} jump={jump} />
      ) : (
        <LocationList locations={locations} onSelect={openLocation} />
      )}

      {/* 数据没拿到时得说清楚：不然访客看到的是一张没有光点的空地图，
          跟"站长还没上传照片"长得一模一样，而且它不会自己好 */}
      {error && (
        <div className="data-fail" role="alert">
          <b>没能加载到照片数据</b>
          <p>
            {error}。地图上是空的，但这多半只是一时没取到，不代表这里没有照片。
          </p>
          <div className="data-fail-actions">
            <button className="ghost-btn" onClick={reload}>
              再试一次
            </button>
            <Link className="ghost-btn" href="/timeline">
              按时间看
            </Link>
          </div>
        </div>
      )}

      <div className="topbar">
        <div className="brand">
          <span className="brand-name">David's Tourism</span>
          <span className="brand-sub">地图上的照片</span>
        </div>
        <div className="topbar-actions">
          {/* 列表模式下这两个都是空话：没有镜头可回，也没有光点可解释 */}
          {glOk !== false && (
            <button
              className="ghost-btn"
              onClick={() => setJump({ lat: 34, lng: 104, zoom: 1.6, nonce: Date.now() })}
            >
              回到全球
            </button>
          )}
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

      {glOk !== false && (
        <div className="map-legend">
          <div>
            <span className="legend-dot" />
            光点越亮越大 = 那里拍得越多
          </div>
          <div>放大到城市级别，光点会散成一枚枚图钉</div>
        </div>
      )}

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
