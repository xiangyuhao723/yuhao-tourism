"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { MediaImage } from "./MediaImage";
import { formatDate, formatDuration } from "@/lib/data";
import type { Media, Section, Trip } from "@/lib/types";

/** "北京篇 · 故宫" 这样的小标签；没归篇章就空着 */
function albumCrumb(media: Media, albums?: { trips: Trip[]; sections: Section[] }): string {
  if (!media.tripId) return "";
  const trip = albums?.trips.find((t) => t.id === media.tripId);
  if (!trip) return "";
  const section = media.sectionId ? albums?.sections.find((s) => s.id === media.sectionId) : null;
  return section ? `${trip.title} · ${section.title}` : trip.title;
}

/**
 * 全屏查看器：左右切换、键盘、滑动、上下滑动收起。
 * editable 时左侧文字栏变成可写的表单（后台用），版式与访客看到的一模一样。
 */
export default function PhotoViewer({
  media,
  index,
  onIndexChange,
  onClose,
  editable = false,
  onSaved,
  onToggleVisibility,
  onDelete,
  deleteArmed = false,
  deleting = false,
  onTogglePicking,
  locationPanel,
  picking = false,
  albums,
  onAssign,
}: {
  media: Media[];
  index: number;
  onIndexChange: (i: number) => void;
  onClose: () => void;
  /** 站长模式：左边那一栏从"读"变成"写" */
  editable?: boolean;
  /** 保存成功后回传，供外层同步列表 */
  onSaved?: (id: string, patch: { title: string; caption: string }) => void;
  /** 公开/私密开关，以及两段式删除（外层持有确认状态，列表和浮层共用一套） */
  onToggleVisibility?: (id: string) => void;
  onDelete?: (id: string) => void;
  deleteArmed?: boolean;
  deleting?: boolean;
  /** 补位置：面板由外层给（免得公开页那边也跟着打包后台的选点组件） */
  onTogglePicking?: (id: string | null) => void;
  locationPanel?: ReactNode;
  picking?: boolean;
  /** 篇章结构：访客侧显示"北京篇 · 故宫"，后台侧变成归入的下拉 */
  albums?: { trips: Trip[]; sections: Section[] };
  /** 后台归入：选了景点就以它所属的篇章为准；两个都传 null 就是移出篇章 */
  onAssign?: (id: string, tripId: string | null, sectionId: string | null) => void;
}) {
  const [drag, setDrag] = useState(0);
  // 原图按需加载：默认只取派生大图，点了「查看原图」才去要全尺寸（并先给访客看体积）
  const [wantFull, setWantFull] = useState(false);
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const startX = useRef<number | null>(null);
  const startY = useRef<number | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const current = media[index];

  // 切到别的媒体时，正在播的视频停下并复位，原图状态也退回派生图
  useEffect(() => {
    const v = videoRef.current;
    if (v) {
      v.pause();
      v.currentTime = 0;
    }
    setWantFull(false);
  }, [index]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (editable) {
        const t = e.target as HTMLElement | null;
        // 编辑时键盘归输入框：方向键是移动光标，Esc 也不该把人刚写的字丢掉
        const typing = !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
        if (typing) return;
      }
      if (e.key === "ArrowRight") onIndexChange(Math.min(index + 1, media.length - 1));
      if (e.key === "ArrowLeft") onIndexChange(Math.max(index - 1, 0));
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, media.length, onIndexChange, onClose, editable]);

  if (!current) return null;

  const isPhoto = current.kind === "photo";
  const ghostSrc = current.thumbPath ? `/api/file/${current.thumbPath}` : null;
  const mainSrc = isPhoto
    ? wantFull
      ? `/api/media/${current.id}/original`
      : current.largePath
        ? `/api/file/${current.largePath}`
        : ghostSrc
    : null;
  const mainReady = !!mainSrc && loadedSrc === mainSrc;
  const fullMB = current.originalBytes && current.originalBytes > 100 * 1024 ? `${(current.originalBytes / 1024 / 1024).toFixed(1)}MB` : "";

  return (
    <div
      className="viewer"
      onPointerDown={(e) => {
        startX.current = e.clientX;
        startY.current = e.clientY;
      }}
      onPointerMove={(e) => {
        if (startX.current === null) return;
        setDrag(e.clientX - startX.current);
      }}
      onPointerUp={(e) => {
        const dx = e.clientX - (startX.current ?? e.clientX);
        const dy = e.clientY - (startY.current ?? e.clientY);
        startX.current = null;
        startY.current = null;
        setDrag(0);
        if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy)) {
          onIndexChange(dx < 0 ? Math.min(index + 1, media.length - 1) : Math.max(index - 1, 0));
        } else if (dy > 90) {
          onClose();
        }
      }}
    >
      <div className="viewer-top">
        <span className="viewer-count">
          {index + 1} / {media.length}
        </span>
        {isPhoto && (
          <button
            className="viewer-full-btn"
            onClick={() => setWantFull((v) => !v)}
            disabled={!mainSrc}
          >
            {wantFull ? "← 看清爽版" : `查看原图${fullMB ? ` · ${fullMB}` : ""}`}
            {wantFull && !mainReady ? "（出图中…）" : ""}
          </button>
        )}
        <button className="viewer-close" onClick={onClose} aria-label="关闭">
          ✕
        </button>
      </div>

      <div className={`viewer-body${editable ? " is-editing" : ""}`}>
        {/* 宽屏在左边、窄屏在照片下方（靠 CSS 的 column-reverse 调顺序） */}
        <aside
          className="viewer-side"
          onPointerDown={(e) => editable && e.stopPropagation()}
          onPointerMove={(e) => editable && e.stopPropagation()}
          onPointerUp={(e) => editable && e.stopPropagation()}
        >
          {editable ? (
            <MediaEditor
              key={current.id}
              media={current}
              onSaved={onSaved}
              onToggleVisibility={onToggleVisibility}
              onDelete={onDelete}
              deleteArmed={deleteArmed}
              deleting={deleting}
              onTogglePicking={onTogglePicking}
              locationPanel={locationPanel}
              picking={picking}
              albums={albums}
              onAssign={onAssign}
            />
          ) : (
            <>
              {albumCrumb(current, albums) && (
                <div className="viewer-album">{albumCrumb(current, albums)}</div>
              )}
              <div className="viewer-title">
                {current.title}
                {current.kind === "video" && (
                  <span className="viewer-dur"> {formatDuration(current.duration ?? 0)}</span>
                )}
              </div>
              <div className="viewer-date">{formatDate(current.takenAt)}</div>
              {current.caption && <p className="viewer-caption">{current.caption}</p>}
            </>
          )}
        </aside>

        {/* 箭头挂在照片区上，才不会盖到左边那栏文字（竖排时也一样贴着照片两侧） */}
        <div className="viewer-stagearea">
        <div className="viewer-stage" style={{ transform: `translateX(${drag}px)` }}>
        <div className="viewer-frame">
          {current.kind === "video" && current.videoPath ? (
            // 手势停在播放器外：拖动进度条与左右滑动切换互不干扰
            <div
              className="viewer-video"
              onPointerDown={(e) => e.stopPropagation()}
              onPointerMove={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
            >
              <video
                ref={videoRef}
                key={current.id}
                src={`/api/file/${current.videoPath}`}
                poster={current.posterPath ? `/api/file/${current.posterPath}` : undefined}
                controls
                playsInline
                preload="metadata"
              />
            </div>
          ) : isPhoto && mainSrc ? (
            <>
              {/* 先铺一层缩略图当底，大图/原图到了再淡入，切换时不会出现白屏等下载 */}
              <div className={`viewer-img ${mainReady ? "is-ready" : ""}`}>
                {ghostSrc && <img className="viewer-ghost" src={ghostSrc} alt="" aria-hidden />}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  className="viewer-main"
                  src={mainSrc}
                  alt={current.title}
                  onLoad={() => setLoadedSrc(mainSrc)}
                  onError={() => setWantFull(false)}
                />
              </div>
            </>
          ) : (
            <>
              <MediaImage media={current} className="viewer-img" />
              {current.kind === "video" && (
                <div className="viewer-play" aria-hidden>
                  ▶ 转码中
                </div>
              )}
            </>
          )}
        </div>
          {media.length > 1 && (
            <>
              <button
                className="viewer-nav prev"
                onClick={() => onIndexChange(Math.max(index - 1, 0))}
                aria-label="上一张"
              >
                ‹
              </button>
              <button
                className="viewer-nav next"
                onClick={() => onIndexChange(Math.min(index + 1, media.length - 1))}
                aria-label="下一张"
              >
                ›
              </button>
            </>
          )}
        </div>
        </div>
      </div>

      <div className="viewer-bottom">
        <div className="viewer-strip">
          {media.map((m, i) => (
            <button
              key={m.id}
              className={`strip-item ${i === index ? "is-active" : ""}`}
              onClick={() => onIndexChange(i)}
              aria-label={m.title}
            >
              <MediaImage media={m} showBadge={false} />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/**
 * 站长在查看器里直接改标题与感想：版式就是访客看到的那一套，
 * 所以写完不用提交后再去别处确认"长什么样"。
 */
function MediaEditor({
  media,
  onSaved,
  onToggleVisibility,
  onDelete,
  deleteArmed,
  deleting,
  onTogglePicking,
  locationPanel,
  picking,
  albums,
  onAssign,
}: {
  media: Media;
  onSaved?: (id: string, patch: { title: string; caption: string }) => void;
  onToggleVisibility?: (id: string) => void;
  onDelete?: (id: string) => void;
  deleteArmed?: boolean;
  deleting?: boolean;
  onTogglePicking?: (id: string | null) => void;
  locationPanel?: ReactNode;
  picking?: boolean;
  albums?: { trips: Trip[]; sections: Section[] };
  onAssign?: (id: string, tripId: string | null, sectionId: string | null) => void;
}) {
  const [title, setTitle] = useState(media.title);
  const [caption, setCaption] = useState(media.caption);
  const [busy, setBusy] = useState(false);
  const [savedAt, setSavedAt] = useState(0);
  const [error, setError] = useState("");
  const dirty = title !== media.title || caption !== media.caption;

  const save = async () => {
    if (busy || !dirty) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/media/${media.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, caption }),
      });
      if (res.ok) {
        setSavedAt(Date.now());
        onSaved?.(media.id, { title, caption });
      } else {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setError(body.error ?? "没存上");
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // 归入：景点决定篇章，所以当前篇章要从景点反查；只归篇章时 section 为空
  const section = albums?.sections.find((s) => s.id === media.sectionId) ?? null;
  const activeTripId = section?.tripId ?? media.tripId ?? "";
  const sectionsOfActive = albums?.sections.filter((s) => s.tripId === activeTripId) ?? [];

  const pickTrip = (tripId: string) => {
    if (!tripId) return onAssign?.(media.id, null, null);
    // 篇章没变、本来也没分景点，就不用发请求
    if (tripId === activeTripId && !section) return;
    // 换篇章就把景点清掉——景点是属于上一个篇章的
    onAssign?.(media.id, tripId, null);
  };
  const pickSection = (sectionId: string) =>
    onAssign?.(media.id, sectionId ? null : activeTripId || null, sectionId || null);

  return (
    <div
      className="viewer-edit"
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") void save();
      }}
    >
      <input
        className="viewer-edit-title"
        value={title}
        placeholder="标题"
        onChange={(e) => setTitle(e.target.value)}
      />
      <div className="viewer-date">
        {formatDate(media.takenAt)}
        {media.kind === "video" && <span className="viewer-dur"> · 视频 {formatDuration(media.duration ?? 0)}</span>}
      </div>
      {onAssign && albums && (
        <div className="viewer-edit-album">
          <span className="muted">归入</span>
          <select value={activeTripId} onChange={(e) => pickTrip(e.target.value)}>
            <option value="">不归篇章</option>
            {albums.trips.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </select>
          <select
            value={section?.id ?? ""}
            onChange={(e) => pickSection(e.target.value)}
            disabled={!activeTripId}
            title="选一个景点；绑了位置的景点会自动收下那里的照片"
          >
            <option value="">不分景点</option>
            {sectionsOfActive.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
        </div>
      )}
      <textarea
        className="viewer-edit-caption"
        value={caption}
        rows={9}
        placeholder="写下这一刻的想法。换行和空行会原样保留成分段。"
        onChange={(e) => setCaption(e.target.value)}
      />
      <div className="viewer-edit-actions">
        <button className="solid-btn" onClick={() => void save()} disabled={busy || !dirty}>
          {busy ? "保存中…" : "保存"}
        </button>
        <span className={error ? "bad" : "muted"}>
          {error || (dirty ? "未保存 · ⌘/Ctrl + Enter" : savedAt ? "已保存 ✓" : "还没有改动")}
        </span>
      </div>

      {(onToggleVisibility || onDelete) && (
        <div className="viewer-edit-extra">
          {onToggleVisibility && (
            <button
              className={`vis-btn${media.visibility === "private" ? " is-private" : ""}`}
              onClick={() => onToggleVisibility(media.id)}
              title={
                media.visibility === "private"
                  ? "当前私密：只有后台看得到，地图、时间线、牌堆里都不会出现。点击改为公开"
                  : "当前公开：任何人打开网站都能看到。点击改为仅自己可见"
              }
            >
              {media.visibility === "private" ? "私密" : "公开"}
            </button>
          )}
          {onDelete && (
            <button
              className={`del-btn${deleteArmed ? " is-armed" : ""}`}
              onClick={() => onDelete(media.id)}
              disabled={deleting}
            >
              {deleting ? "删除中…" : deleteArmed ? "确认删除?" : "删除这个作品"}
            </button>
          )}
          {onTogglePicking && (
            <button
              className={`ghost-btn${picking ? " is-on" : ""}`}
              onClick={() => onTogglePicking(picking ? null : media.id)}
              title="在地图上点一下或搜地名，重新钉这张照片的位置"
            >
              {media.lat && media.lng ? "改位置" : "补位置"}
            </button>
          )}
          <span className="muted">
            {deleteArmed
              ? "再点一次就真删：原图与派生图一起删，删前服务端自动打一份快照"
              : "这三个按钮与列表行里的那几个是同一件事"}
          </span>
        </div>
      )}

      {picking && locationPanel && <div className="viewer-edit-picker">{locationPanel}</div>}
    </div>
  );
}
