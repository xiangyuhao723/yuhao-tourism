import type { Metadata } from "next";
import Link from "next/link";
import ThemeSwitcher from "@/components/ThemeSwitcher";
import { SITE } from "@/lib/site";
import { locationsForMap } from "@/lib/server/locations";
import { listTrips } from "@/lib/server/albums";
import { listMedia } from "@/lib/server/media";
import { defaultTheme } from "@/lib/server/settings";

/**
 * 关于页：说清楚这是谁的站、怎么用、里面有多少东西。
 * 数字从库里现算——站点一旦有更新，这里不会说过期的话。
 */
export const metadata: Metadata = {
  title: `关于 · ${SITE.name}`,
  description: SITE.description,
};

export default function AboutPage() {
  // 数字与地图上看得见的一致：私密作品不计数，没有公开作品的位置也不算
  const locations = locationsForMap();
  const trips = listTrips();
  const media = listMedia({ limit: 5000 }).filter(
    (m) => m.visibility !== "private" && (m.status === "ready" || m.status === "pending"),
  );
  const photos = media.filter((m) => m.kind === "photo").length;
  const videos = media.length - photos;

  return (
    <main className="about">
      <div className="about-top">
        <div>
          <h1>{SITE.name}</h1>
          <p className="about-tagline">{SITE.tagline}</p>
        </div>
        <ThemeSwitcher siteDefault={defaultTheme()} />
      </div>

      <p className="about-desc">{SITE.description}</p>

      <section className="about-stats">
        <div>
          <b>{locations.length}</b>
          <span>个地点</span>
        </div>
        {trips.length > 0 ? (
          <div>
            <b>{trips.length}</b>
            <span>个篇章</span>
          </div>
        ) : null}
        <div>
          <b>{photos}</b>
          <span>张照片</span>
        </div>
        {videos > 0 ? (
          <div>
            <b>{videos}</b>
            <span>段视频</span>
          </div>
        ) : null}
      </section>

      <section className="about-block">
        <h2>怎么玩</h2>
        <ul>
          <li>首页是世界地图，走过的地方会亮起一枚光点，点光点就翻开那里的照片。</li>
          <li>放大到城市级别，光点会散成一枚枚图钉，能数出在哪儿拍过多少。</li>
          <li>时间线按月份把所有作品排开，适合从头翻一遍。</li>
          <li>右上角可以换配色，界面和底图一起换，刷新也还在。</li>
        </ul>
      </section>

      <section className="about-block">
        <h2>关于这些照片</h2>
        <p>
          {SITE.name} 是 {SITE.author} 的私人旅行相册，{SITE.since} 年开始记。
          照片和视频都存在本站，不投喂第三方平台；地图底图来自公开的开放地图数据。
        </p>
        {SITE.email ? (
          <p>
            有事写信：<a href={`mailto:${SITE.email}`}>{SITE.email}</a>
          </p>
        ) : null}
        {SITE.links.length ? (
          <p className="about-links">
            {SITE.links.map((l) => (
              <a key={l.url} href={l.url} target="_blank" rel="noreferrer noopener">
                {l.label}
              </a>
            ))}
          </p>
        ) : null}
      </section>

      <div className="about-actions">
        <Link className="ghost-btn" href="/">
          回到地图
        </Link>
        <Link className="ghost-btn" href="/timeline">
          时间线
        </Link>
      </div>    </main>
  );
}
