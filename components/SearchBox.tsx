"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { searchPlaces } from "@/lib/data";
import type { Location, SearchHit } from "@/lib/types";

/** 离线候选（自己拍过的位置 + 内置地名表） */
interface AmapHit {
  name: string;
  address: string;
  city: string;
  province: string;
  lat: number;
  lng: number;
}

/** 两点相距多少公里（用来去掉重复候选） */
function kmBetween(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLng = ((bLng - aLng) * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((aLat * Math.PI) / 180) * Math.cos((bLat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export default function SearchBox({
  locations,
  onPick,
}: {
  locations: Location[];
  onPick: (hit: SearchHit) => void;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [remote, setRemote] = useState<SearchHit[]>([]);

  // 高德在线结果（服务端代理，key 不出浏览器）；输入停 300ms 再问。
  // 只采用最后一次请求的结果——打字快时旧响应晚到会把新结果盖掉（表现为"返回不对的地名"）
  const seq = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  useEffect(() => {
    const text = q.trim();
    abortRef.current?.abort();
    if (text.length < 2) {
      setRemote([]);
      return;
    }
    const mine = ++seq.current;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/geocode?q=${encodeURIComponent(text)}`, { signal: ctrl.signal });
        const d = (res.ok ? await res.json() : null) as { hits?: AmapHit[] } | null;
        if (seq.current !== mine) return;
        const ranked = (d?.hits ?? []).sort(
          (a, b) =>
            Number(a.name.toLowerCase() !== text.toLowerCase()) -
            Number(b.name.toLowerCase() !== text.toLowerCase()),
        );
        setRemote(
          ranked.map((h) => {
            // 直辖市会省市同名（北京市·北京市），去掉重复的
            const parts = [h.province, h.city, h.address].filter(Boolean);
            const uniq = parts.filter((p, i) => parts.indexOf(p) === i);
            return {
              kind: "place" as const,
              label: h.name,
              sublabel: uniq.join(" · "),
              lat: h.lat,
              lng: h.lng,
            };
          }),
        );
      } catch (err) {
        if (seq.current === mine && (err as Error).name !== "AbortError") setRemote([]);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [q]);

  const hits = useMemo(() => {
    const offline = searchPlaces(q, locations);
    // 自己拍过的位置永远排最前
    const own = offline.filter((h) => h.kind === "location");
    const fallback = offline.filter((h) => h.kind === "place");
    // 高德结果优先，位置太近的离线候选丢掉（避免同一条出现两次）
    const rest = fallback.filter(
      (h) => !remote.some((r) => kmBetween(r.lat, r.lng, h.lat, h.lng) < 2),
    );
    return [...own, ...remote, ...rest].slice(0, 12);
  }, [q, locations, remote]);

  return (
    <div className="search">
      <input
        className="search-input"
        value={q}
        placeholder="搜索一个地点，地图跳过去"
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => window.setTimeout(() => setOpen(false), 160)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && hits[0]) {
            onPick(hits[0]);
            setOpen(false);
          }
        }}
      />
      {open && hits.length > 0 && (
        <ul className="search-results">
          {hits.map((h, i) => (
            <li key={`${h.kind}-${h.label}-${i}`}>
              <button
                onMouseDown={(e) => {
                  e.preventDefault();
                  onPick(h);
                  setOpen(false);
                }}
              >
                <span className={`result-dot ${h.locationId ? "has-media" : ""}`} />
                <span className="result-label">{h.label}</span>
                <span className="result-sub">{h.sublabel}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
