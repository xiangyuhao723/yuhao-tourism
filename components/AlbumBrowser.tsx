"use client";

import { useEffect, useMemo, useState } from "react";
import CopyLinkButton from "./CopyLinkButton";
import { MediaImage } from "./MediaImage";
import { formatDate } from "@/lib/data";
import type { Media, Section, Trip } from "@/lib/types";

/**
 * 篇章浏览器：先列篇章（北京篇），点进去按景点分组（故宫 / 景山），
 * 点任意一张进查看器——左右箭头就在这一篇的照片里走，读起来是一篇完整的东西。
 *
 * 只读前台数据，不自己发请求：分组依据是服务端算好的 media.tripId / media.sectionId，
 * 所以私密照片天然不会出现在这里。
 */
export default function AlbumBrowser({
  trips,
  sections,
  media,
  initialTripId,
  onClose,
  onOpenMedia,
}: {
  trips: Trip[];
  sections: Section[];
  media: Media[];
  /** 分享链接 /t/<篇章> 直接进到这一篇 */
  initialTripId?: string;
  onClose: () => void;
  onOpenMedia: (list: Media[], index: number) => void;
}) {
  const [tripId, setTripId] = useState<string | null>(initialTripId ?? null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // 先看篇章，再退出面板，别一次 Esc 就把整个面板关掉
      if (tripId) setTripId(null);
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tripId, onClose]);

  /** 每个篇章能看到哪些照片（按拍摄时间排） */
  const byTrip = useMemo(() => {
    const map = new Map<string, Media[]>();
    for (const m of media) {
      if (!m.tripId) continue;
      const list = map.get(m.tripId) ?? [];
      list.push(m);
      map.set(m.tripId, list);
    }
    for (const list of map.values()) list.sort((a, b) => a.takenAt.localeCompare(b.takenAt));
    return map;
  }, [media]);

  const open = trips.map((t) => ({ trip: t, items: byTrip.get(t.id) ?? [] })).filter((x) => x.items.length > 0);

  const current = tripId ? trips.find((t) => t.id === tripId) : null;
  const ordered = useMemo(() => (current ? groupTrip(current.id, byTrip.get(current.id) ?? [], sections) : []), [
    current,
    byTrip,
    sections,
  ]);

  return (
    <div className="album-browser" onPointerDown={(e) => e.stopPropagation()}>
      <div className="album-top">
        {current ? (
          <button className="ghost-btn" onClick={() => setTripId(null)}>
            ← 全部篇章
          </button>
        ) : (
          <span className="album-kicker">篇章</span>
        )}
        <button className="album-x" onClick={onClose} aria-label="关闭">
          ✕
        </button>
      </div>

      {!current && (
        <>
          <h2 className="album-h">把散着的照片，按一次次出行读</h2>
          {open.length === 0 && (
            <p className="muted">
              还没有篇章。站长在后台「篇章」那一节建篇章、建景点，照片归进来后这里就有东西了。
            </p>
          )}
          <ul className="album-cards">
            {open.map(({ trip, items }) => (
              <li key={trip.id} onClick={() => setTripId(trip.id)}>
                <MediaImage media={items[0]} showBadge={false} />
                <div className="album-card-meta">
                  <span className="album-card-title">{trip.title}</span>
                  {trip.summary && <span className="album-card-sub">{trip.summary}</span>}
                  <span className="muted">{span(items)}</span>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      {current && (
        <>
          <div className="album-detail-head">
            <h2 className="album-h">{current.title}</h2>
            <CopyLinkButton path={`/t/${current.id}`} />
          </div>
          {current.summary && <p className="album-sub">{current.summary}</p>}
          {ordered.length === 0 && <p className="muted">这一篇还没有能看的照片。</p>}
          {ordered.map((g) => (
            <section key={g.key} className="album-group">
              <h3>
                {g.title} <span className="muted">{g.items.length} 张</span>
              </h3>
              <div className="album-items">
                {g.items.map((m) => (
                  <button
                    key={m.id}
                    className="album-item"
                    onClick={() => {
                      const flat = ordered.flatMap((x) => x.items);
                      onOpenMedia(flat, flat.findIndex((x) => x.id === m.id));
                    }}
                  >
                    <MediaImage media={m} showBadge={false} />
                    {m.title && <span className="album-item-title">{m.title}</span>}
                  </button>
                ))}
              </div>
            </section>
          ))}
        </>
      )}
    </div>
  );
}

interface AlbumGroup {
  key: string;
  title: string;
  items: Media[];
}

/**
 * 一篇之内的顺序：景点按各自最早的照片日期排，没分景点的排在最后。
 * 这样"故宫→景山→其它"读起来跟着行程走，不用手调顺序。
 */
function groupTrip(tripId: string, items: Media[], sections: Section[]): AlbumGroup[] {
  const groups: AlbumGroup[] = sections
    .filter((s) => s.tripId === tripId)
    .map((s) => ({ key: s.id, title: s.title, items: items.filter((m) => m.sectionId === s.id) }))
    .filter((g) => g.items.length > 0);
  const loose = items.filter((m) => !m.sectionId);
  const firstOf = (g: AlbumGroup) => g.items[0]?.takenAt ?? "";
  const sorted = groups.sort((a, b) => firstOf(a).localeCompare(firstOf(b)));
  if (loose.length) sorted.push({ key: "loose", title: "未分景点", items: loose });
  return sorted;
}

/** 篇章的日期范围：同一年就只写一次年份 */
function span(items: Media[]): string {
  if (!items.length) return "";
  const first = formatDate(items[0].takenAt);
  const last = formatDate(items[items.length - 1].takenAt);
  const sameYear = first.slice(0, 4) === last.slice(0, 4);
  const right = sameYear ? last.slice(5) : last;
  const count = `${items.length} 张`;
  return first === last ? `${first} · ${count}` : `${first} – ${right} · ${count}`;
}
