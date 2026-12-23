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
  const startX = useRef<number | null>(null);
  const startY = useRef<number | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const current = media[index];

  // 切到别的媒体时，正在播的视频停下并复位
  useEffect(() => {
    const v = videoRef.current;
    if (v) {
      v.pause();
      v.currentTime = 0;
    }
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
        <button className="viewer-close" onClick={onClose} aria-label="关闭">
          ✕
        </button>
      </div>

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

      <div className="viewer-bottom">
        <div className="viewer-meta">
          <div className="viewer-title">
            {current.title}
            {current.kind === "video" && (
              <span className="viewer-dur"> {formatDuration(current.duration ?? 0)}</span>
            )}
          </div>
          <div className="viewer-date">{formatDate(current.takenAt)}</div>
          {current.caption && <p className="viewer-caption">{current.caption}</p>}
        </div>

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
