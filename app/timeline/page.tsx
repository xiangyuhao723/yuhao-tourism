"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import PhotoViewer from "@/components/PhotoViewer";
import ThemeSwitcher from "@/components/ThemeSwitcher";
import { MediaImage } from "@/components/MediaImage";
import { formatDate } from "@/lib/data";
import { useSiteData } from "@/lib/store";
import type { Media } from "@/lib/types";

/** 首屏只铺几个月的缩略图，滚到底再补：一次挂几百个 DOM 节点在手机上会明显卡住 */
const INITIAL_MONTHS = 4;
const STEP_MONTHS = 4;

export default function TimelinePage() {
  const { media, mediaTotal, truncated, locations, siteDefault, error, reload } = useSiteData();
  const [viewer, setViewer] = useState<{ media: Media[]; index: number } | null>(null);
  const [shown, setShown] = useState(INITIAL_MONTHS);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const nameOf = useMemo(() => new Map(locations.map((l) => [l.id, l.name])), [locations]);

  const months = useMemo(() => {
    const groups = new Map<string, Media[]>();
    for (const m of media) {
      const key = m.takenAt.slice(0, 7);
      const list = groups.get(key) ?? [];
      list.push(m);
      groups.set(key, list);
    }
    return [...groups.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [media]);

  // 哨兵进视野就再多铺几个月（observer 会重挂，因为 shown 变了要重新盯新的底部位置）
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShown((n) => n + STEP_MONTHS);
        }
      },
      { rootMargin: "600px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [shown, months.length]);

  const openItem = (m: Media) => {
    const list = media
      .filter((x) => x.locationId === m.locationId)
      .sort((a, b) => a.takenAt.localeCompare(b.takenAt));
    setViewer({ media: list, index: Math.max(list.findIndex((x) => x.id === m.id), 0) });
  };

  return (
    <main className="timeline">
      <div className="timeline-head">
        <div>
          <h1>时间线</h1>
          <p>共 {mediaTotal || media.length} 个作品，按拍摄时间排列</p>
        </div>
        <div className="topbar-actions">
          <Link className="ghost-btn" href="/">
            回到地图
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

      {error && media.length === 0 && (
        <div className="timeline-fail" role="alert">
          <b>没能加载到作品数据</b>
          <p className="muted">
            {error}。上面那个"共 0 个作品"是这一次没取到，不是这里真的没有。
          </p>
          <div className="route-error-actions">
            <button className="ghost-btn" onClick={reload}>
              再试一次
            </button>
            <Link className="ghost-btn" href="/">
              回到地图
            </Link>
          </div>
        </div>
      )}

      {months.slice(0, shown).map(([key, list]) => (
        <section key={key}>
          <h2 className="timeline-month">
            {key.slice(0, 4)} 年 {Number(key.slice(5, 7))} 月 · {list.length} 个
          </h2>
          <div className="timeline-grid">
            {list.map((m) => (
              <button key={m.id} className="timeline-item" onClick={() => openItem(m)}>
                <MediaImage media={m} />
                <div className="timeline-cap">
                  <b>{m.title || "未命名"}</b>
                  <span>
                    {nameOf.get(m.locationId) ?? "未定位"} · {formatDate(m.takenAt)}
                  </span>
                </div>
              </button>
            ))}
          </div>
        </section>
      ))}

      {/* 一次铺几百个缩略图，手机上会卡住几百毫秒。先出前几个月，滚到接近底部再补 */}
      {months.length > shown && (
        <div ref={sentinelRef} className="timeline-more">
          往下滚继续加载 · 还有 {months.length - shown} 个月
        </div>
      )}

      {/* 被 /api/map-data 的上限截断过就得说明：不然"共 N 个作品"是个假数 */}
      {truncated && (
        <div className="timeline-more">
          这里列出了最近 {media.length} 个作品 · 更早的 {Math.max(0, mediaTotal - media.length)} 个暂未列出
        </div>
      )}

      {viewer && (
        <PhotoViewer
          media={viewer.media}
          index={viewer.index}
          onIndexChange={(index) => setViewer((v) => (v ? { ...v, index } : v))}
          onClose={() => setViewer(null)}
        />
      )}
    </main>
  );
}
