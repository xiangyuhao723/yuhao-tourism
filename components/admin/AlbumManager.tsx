"use client";

import { useState } from "react";
import type { Media, Section, Trip } from "@/lib/types";

/**
 * 篇章管理：北京篇 → 故宫/景山 → 照片，两级。
 *
 * 归组靠"景点绑一个已拍位置"自动生效（见 lib/server/albums.ts 的规则），
 * 这里只管结构；单张照片的例外归属在查看器同款编辑浮层里改。
 * 删篇章、删景点都只断指针，一张照片、一个文件都不会被删。
 */

interface Props {
  trips: Trip[];
  sections: Section[];
  /** 后台给的全量媒体（含私密），用来数每篇能看到几张 */
  media: Media[];
  locations: { id: string; name: string; mediaCount: number }[];
  onChanged: () => void;
  onMessage: (msg: string) => void;
}

async function api(url: string, method: string, body?: unknown): Promise<{ message?: string }> {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
  if (!res.ok) throw new Error(data.error ?? `请求没通过（HTTP ${res.status}）`);
  return data;
}

export default function AlbumManager({ trips, sections, media, locations, onChanged, onMessage }: Props) {
  const [tripName, setTripName] = useState("");
  // 在哪个篇章下面新增景点，以及还没提交的景点名与要绑的位置
  const [adding, setAdding] = useState<string | null>(null);
  const [secName, setSecName] = useState("");
  const [secLoc, setSecLoc] = useState("");
  const [armed, setArmed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (label: string, fn: () => Promise<{ message?: string }>) => {
    setBusy(true);
    setArmed(null);
    try {
      const res = await fn();
      onMessage(res.message ?? label);
      onChanged();
    } catch (err) {
      onMessage((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const countOf = (tripId: string, sectionId?: string) =>
    media.filter((m) => (sectionId ? m.sectionId === sectionId : m.tripId === tripId)).length;

  return (
    <section className="admin-section">
      <h2>篇章（{trips.length}）</h2>
      <p className="muted">
        把散着的照片收成一篇篇旅程：先建篇章（北京篇），再在篇章里建景点（故宫）。
        景点绑上你拍过的位置，落在那儿的照片就自动归进来；个别想挪动的，在编辑浮层里改。
        删篇章、删景点都不会删照片。
      </p>

      <div className="album-new">
        <input
          value={tripName}
          placeholder="新篇章名，比如 2026 秋 · 北京篇"
          onChange={(e) => setTripName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && tripName.trim() && void addTrip()}
        />
        <button className="solid-btn" onClick={() => void addTrip()} disabled={busy || !tripName.trim()}>
          建篇章
        </button>
      </div>

      {trips.length === 0 && <p className="muted is-empty">还没有篇章。上面建一个，比如你最近那次出行。</p>}

      <ul className="album-list">
        {trips.map((t) => (
          <li key={t.id} className="album-trip">
            <div className="album-trip-head">
              <input
                key={`${t.id}-${t.title}`}
                className="admin-title-input"
                defaultValue={t.title}
                onBlur={(e) =>
                  e.target.value.trim() !== t.title &&
                  void run("篇章名已改", () => api(`/api/trips/${t.id}`, "PATCH", { title: e.target.value }))
                }
              />
              <span className="muted">
                {countOf(t.id)} 张 · {sections.filter((s) => s.tripId === t.id).length} 个景点
              </span>
              <button
                className={`del-btn${armed === t.id ? " is-armed" : ""}`}
                disabled={busy}
                onClick={() =>
                  armed === t.id
                    ? void run("篇章已删除", () => api(`/api/trips/${t.id}`, "DELETE"))
                    : setArmed(t.id)
                }
                title={armed === t.id ? "再点一次：删掉这篇和它的景点，照片一张都不动" : "删除这个篇章（照片不会被删）"}
              >
                {armed === t.id ? "确认删篇章?" : "删篇章"}
              </button>
            </div>

            <input
              key={`${t.id}-${t.summary}`}
              className="album-summary"
              defaultValue={t.summary}
              placeholder="这篇想说的一句话（可留空）"
              onBlur={(e) =>
                e.target.value !== t.summary &&
                void run("简介已改", () => api(`/api/trips/${t.id}`, "PATCH", { summary: e.target.value }))
              }
            />

            <ul className="album-sections">
              {sections
                .filter((s) => s.tripId === t.id)
                .map((s) => (
                  <li key={s.id} className="album-section">
                    <input
                      key={`${s.id}-${s.title}`}
                      defaultValue={s.title}
                      onBlur={(e) =>
                        e.target.value.trim() !== s.title &&
                        void run("景点名已改", () => api(`/api/sections/${s.id}`, "PATCH", { title: e.target.value }))
                      }
                    />
                    <select
                      value={s.locationId ?? ""}
                      title="绑一个你拍过的位置，那里的照片会自动归进这个景点"
                      onChange={(e) =>
                        void run("已绑定位置", () =>
                          api(`/api/sections/${s.id}`, "PATCH", { locationId: e.target.value || null }),
                        )
                      }
                    >
                      <option value="">不绑位置（自己往里放）</option>
                      {locations.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}
                          {l.mediaCount ? ` · ${l.mediaCount} 张` : ""}
                        </option>
                      ))}
                    </select>
                    <span className="muted">{countOf(t.id, s.id)} 张</span>
                    <button
                      className={`del-btn${armed === s.id ? " is-armed" : ""}`}
                      disabled={busy}
                      onClick={() =>
                        armed === s.id
                          ? void run("景点已删除", () => api(`/api/sections/${s.id}`, "DELETE"))
                          : setArmed(s.id)
                      }
                    >
                      {armed === s.id ? "确认?" : "删"}
                    </button>
                  </li>
                ))}
            </ul>

            {adding === t.id ? (
              <div className="album-add-section">
                <input
                  autoFocus
                  value={secName}
                  placeholder="景点名，比如 故宫"
                  onChange={(e) => setSecName(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && secName.trim() && void addSection(t.id)}
                />
                <select value={secLoc} onChange={(e) => setSecLoc(e.target.value)}>
                  <option value="">不绑位置</option>
                  {locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                      {l.mediaCount ? ` · ${l.mediaCount} 张` : ""}
                    </option>
                  ))}
                </select>
                <button className="ghost-btn" onClick={() => void addSection(t.id)} disabled={busy || !secName.trim()}>
                  加
                </button>
                <button
                  className="ghost-btn"
                  onClick={() => {
                    setAdding(null);
                    setSecName("");
                    setSecLoc("");
                  }}
                >
                  取消
                </button>
              </div>
            ) : (
              <button
                className="ghost-btn album-add-btn"
                onClick={() => {
                  setAdding(t.id);
                  setSecName("");
                  setSecLoc("");
                }}
              >
                + 加景点
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );

  function addTrip() {
    const title = tripName.trim();
    if (!title) return;
    setTripName("");
    return run("篇章已建好", () => api("/api/trips", "POST", { title }));
  }

  function addSection(tripId: string) {
    const title = secName.trim();
    if (!title) return;
    setAdding(null);
    setSecName("");
    setSecLoc("");
    return run("景点已建好", () => api("/api/sections", "POST", { tripId, title, locationId: secLoc || null }));
  }
}
