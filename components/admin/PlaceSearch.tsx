"use client";

import { useEffect, useState } from "react";

interface Hit {
  name: string;
  address: string;
  city: string;
  province: string;
  lat: number;
  lng: number;
}

/**
 * 后台补位置时的"按地名搜"：打地名 → 高德给候选 → 选中即定坐标。
 * 坐标是 WGS84（服务端转换过了），可以直接存库。
 */
export default function PlaceSearch({
  onPick,
}: {
  onPick: (lat: number, lng: number, name: string) => void;
}) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const text = q.trim();
    if (text.length < 2) {
      setHits([]);
      return;
    }
    const timer = window.setTimeout(() => {
      setBusy(true);
      fetch(`/api/geocode?q=${encodeURIComponent(text)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { hits?: Hit[] } | null) => setHits(d?.hits ?? []))
        .catch(() => setHits([]))
        .finally(() => setBusy(false));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [q]);

  return (
    <span className="place-search">
      <input
        className="place-search-input"
        value={q}
        placeholder="或者搜地名，比如「西湖」"
        onChange={(e) => setQ(e.target.value)}
      />
      {busy && <span className="muted"> 搜索中…</span>}
      {hits.length > 0 && (
        <ul className="place-search-results">
          {hits.map((h, i) => (
            <li key={`${h.name}-${i}`}>
              <button
                onMouseDown={(e) => {
                  e.preventDefault();
                  onPick(h.lat, h.lng, h.name);
                }}
              >
                <b>{h.name}</b>
                <span className="muted">
                  {" "}
                  {[h.province, h.city, h.address]
                    .filter(Boolean)
                    .filter((p, i, arr) => arr.indexOf(p) === i)
                    .join(" · ")}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}
