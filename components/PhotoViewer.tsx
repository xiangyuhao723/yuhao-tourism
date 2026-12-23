"use client";

import { useEffect, useRef, useState } from "react";
import { MediaImage } from "./MediaImage";
import { formatDate, formatDuration } from "@/lib/data";
import type { Media } from "@/lib/types";

/**
 * 全屏查看器：左右切换、键盘、滑动、上下滑动收起。
 */
export default function PhotoViewer({
  media,
  index,
  onIndexChange,
  onClose,
}: {
  media: Media[];
  index: number;
  onIndexChange: (i: number) => void;
  onClose: () => void;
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
      if (e.key === "ArrowRight") onIndexChange(Math.min(index + 1, media.length - 1));
      if (e.key === "ArrowLeft") onIndexChange(Math.max(index - 1, 0));
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, media.length, onIndexChange, onClose]);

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

      <div className="viewer-body">
        {/* 宽屏在左边、窄屏在照片下方（靠 CSS 的 column-reverse 调顺序） */}
        <aside className="viewer-side">
          <div className="viewer-title">
            {current.title}
            {current.kind === "video" && (
              <span className="viewer-dur"> {formatDuration(current.duration ?? 0)}</span>
            )}
          </div>
          <div className="viewer-date">{formatDate(current.takenAt)}</div>
          {current.caption && <p className="viewer-caption">{current.caption}</p>}
        </aside>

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
  );
}
