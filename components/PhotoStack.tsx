"use client";

import { MediaImage } from "./MediaImage";
import CopyLinkButton from "./CopyLinkButton";
import type { Media } from "@/lib/types";

/**
 * 牌堆：点击位置后，多个媒体叠成一摞，点最上面那张展开成全屏。
 * 参考微信一次发送多张图片时的呈现。
 */
export default function PhotoStack({
  media,
  name,
  locationId,
  onOpen,
  onClose,
}: {
  media: Media[];
  name: string;
  /** 有 id 才能给出分享链接 /p/<位置> */
  locationId?: string;
  onOpen: (index: number) => void;
  onClose: () => void;
}) {
  const visible = media.slice(0, 5);

  return (
    <div className="stack-layer" onClick={onClose}>
      <div className="stack" onClick={(e) => e.stopPropagation()}>
        <div className="stack-title">
          {name}
          <span className="stack-count">{media.length} 个作品</span>
          {locationId && <CopyLinkButton path={`/p/${locationId}`} />}
        </div>

        <div className="stack-cards">
          {visible.map((m, i) => {
            // 最上面一张（index 0）最前、最大
            const depth = i;
            const rotate = (i - (visible.length - 1) / 2) * 1.6;
            const scale = 1 - depth * 0.05;
            const lift = depth * 14;
            return (
              <button
                key={m.id}
                className="stack-card"
                style={{
                  transform: `translateY(${lift}px) rotate(${rotate}deg) scale(${scale})`,
                  zIndex: visible.length - i,
                }}
                onClick={() => onOpen(i)}
                aria-label={m.title}
              >
                <MediaImage media={m} showBadge={false} />
              </button>
            );
          })}
        </div>

        <p className="stack-hint">点一下最上面那张，或向上滑动展开</p>
      </div>
    </div>
  );
}
