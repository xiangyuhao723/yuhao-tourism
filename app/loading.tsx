/**
 * 服务端渲染期间的骨架屏。
 *
 * 有了它，浏览器先拿到外壳（背景色 + 这个骨架），等内容好了再换掉——
 * 慢网络下不再是"点了链接什么都不发生"的白屏。
 * 不写字：首页/分享页/时间线/后台都会走到这里，任何一句具体文案都可能说错。
 */
export default function Loading() {
  return (
    <div className="route-loading" aria-hidden="true">
      <div className="route-loading-top">
        <span className="route-loading-brand" />
        <span className="route-loading-pill" />
        <span className="route-loading-pill" />
        <span className="route-loading-pill" />
      </div>
      <div className="route-loading-body" />
    </div>
  );
}
