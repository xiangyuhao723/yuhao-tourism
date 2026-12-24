"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import PhotoViewer from "@/components/PhotoViewer";
import ThemeSwitcher from "@/components/ThemeSwitcher";
import { MediaImage } from "@/components/MediaImage";
import { formatDate } from "@/lib/data";
import { useSiteData } from "@/lib/store";
import type { Media } from "@/lib/types";

export default function TimelinePage() {
  const { media, locations, siteDefault } = useSiteData();
  const [viewer, setViewer] = useState<{ media: Media[]; index: number } | null>(null);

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
          <p>共 {media.length} 个作品，按拍摄时间排列</p>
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

      {months.map(([key, list]) => (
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
