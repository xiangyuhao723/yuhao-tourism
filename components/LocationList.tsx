"use client";

import Link from "next/link";
import type { Location } from "@/lib/types";

/**
 * 列表模式：这台设备用不了 WebGL 时顶上地图的那块。
 *
 * 为什么不直接显示"你的浏览器不支持"就完事：那样访客看到的是空白，
 * 站长传上去的作品等于不存在。列表把同一批数据用最土的方式摆出来——
 * 有封面的出封面，没封面的出个色点，点进去走的还是牌堆/查看器那套。
 */
export default function LocationList({
  locations,
  onSelect,
}: {
  locations: Location[];
  onSelect: (loc: Location) => void;
}) {
  const sorted = [...locations].sort((a, b) => b.mediaCount - a.mediaCount);
  const total = locations.reduce((n, l) => n + l.mediaCount, 0);

  return (
    <div className="place-list" aria-label="拍过的地方">
      <div className="place-list-head">
        <div>
          <b>{locations.length}</b> 个地方 · <b>{total}</b> 个作品
        </div>
        <p className="muted">
          这台设备的浏览器用不了 WebGL，地图已自动切成列表。照片和视频都在，点一个地方就能翻。
        </p>
      </div>

      {sorted.length === 0 ? (
        <p className="muted">还没有拍过任何地方。</p>
      ) : (
        <ul className="place-list-grid">
          {sorted.map((l) => (
            <li key={l.id}>
              <button className="place-card" onClick={() => onSelect(l)}>
                {l.coverPath ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className="place-cover" src={`/api/file/${l.coverPath}`} alt="" loading="lazy" />
                ) : (
                  <span className="place-cover is-empty" aria-hidden="true" />
                )}
                <span className="place-meta">
                  <span className="place-name">{l.name}</span>
                  <span className="place-count">{l.mediaCount} 个作品</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="place-list-foot">
        <Link className="ghost-btn" href="/timeline">
          按时间看全部作品
        </Link>
      </div>
    </div>
  );
}
