"use client";

import { useEffect, useRef, useState } from "react";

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
 *
 * 两个坑位处理掉了：
 *  - 只有**最后一次**请求的结果会被采用（打字快时旧响应不会盖掉新结果）；
 *  - 选中后结果列表立刻收起，点别处也会收起。
 */
export default function PlaceSearch({
  onPick,
}: {
  onPick: (lat: number, lng: number, name: string) => void;
}) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const seq = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const closeTimer = useRef<number | null>(null);

  useEffect(() => {
    const text = q.trim();
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
    abortRef.current?.abort();
    if (text.length < 2) {
      setHits([]);
      setNote(null);
      setBusy(false);
      return;
    }
    const mine = ++seq.current;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    const timer = window.setTimeout(async () => {
      setBusy(true);
      try {
        const res = await fetch(`/api/geocode?q=${encodeURIComponent(text)}`, {
          cache: "no-store",
          signal: ctrl.signal,
        });
        const d = (await res.json().catch(() => null)) as { hits?: Hit[]; error?: string } | null;
        if (seq.current !== mine) return; // 期间又打了字，这次结果作废
        setNote(res.ok ? null : (d?.error ?? "搜索失败"));
        setHits(rank(text, res.ok ? (d?.hits ?? []) : []));
      } catch (err) {
        if (seq.current === mine && (err as Error).name !== "AbortError") {
          setHits([]);
          setNote("搜不了（服务端没配高德 key，或网络问题）");
        }
      } finally {
        if (seq.current === mine) setBusy(false);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [q]);

  const pick = (h: Hit) => {
    seq.current++;           // 让在途请求的结果失效
    abortRef.current?.abort();
    setHits([]);
    setOpen(false);
    onPick(h.lat, h.lng, h.name);
  };

  return (
    <span className="place-search">
      <input
        className="place-search-input"
        value={q}
        placeholder="或者搜地名，比如「西湖」"
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          // 留一点时间让结果项的 mousedown 先处理完，否则点候选会被这次 blur 抢先关掉
          closeTimer.current = window.setTimeout(() => setOpen(false), 160);
        }}
      />
      {busy && <span className="muted"> 搜索中…</span>}
      {open && hits.length > 0 && (
        <ul className="place-search-results">
          {hits.map((h, i) => (
            <li key={`${h.name}-${i}`}>
              <button
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(h);
                }}
              >
                <b>{h.name}</b>
                <span className="muted">
                  {" "}
                  {[h.province, h.city, h.address]
                    .filter(Boolean)
                    .filter((p, idx, arr) => arr.indexOf(p) === idx)
                    .join(" · ")}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && !busy && q.trim().length >= 2 && hits.length === 0 && (
        <span className="place-search-empty muted">
          {note ?? "没有候选，换个说法试试（比如加上城市）"}
        </span>
      )}
    </span>
  );
}

/**
 * 只把"名字正好等于输入"的挪到最前，其余保持高德原顺序。
 * 高德自己按相关性排（搜「西湖」第一条就是杭州西湖风景名胜区），
 * 用名称前缀之类的规则重排反而会把「西湖区」「西湖游船码头」顶上去，帮倒忙。
 */
function rank(text: string, list: Hit[]): Hit[] {
  const t = text.trim().toLowerCase();
  return [...list].sort(
    (a, b) => Number(a.name.toLowerCase() !== t) - Number(b.name.toLowerCase() !== t),
  );
}
