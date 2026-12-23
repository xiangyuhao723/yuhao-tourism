import Link from "next/link";

/** 404 —— 站点就三处入口：地图首页、时间线、后台 */
export default function NotFound() {
  return (
    <main className="notfound">
      <h1>没找到这一页</h1>
      <p className="muted">这个站点只有地图首页、时间线和后台三处。</p>
      <Link className="ghost-btn" href="/">
        回到地图
      </Link>
    </main>
  );
}
