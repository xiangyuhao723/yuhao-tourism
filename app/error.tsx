"use client";

import Link from "next/link";
import { useEffect } from "react";

/**
 * 兜住任何一个页面段抛出的渲染错误。
 *
 * 没有这个文件时，客户端组件（地图、牌堆、查看器）一抛错整片就白屏 ——
 * 对访客来说"白屏"和"站挂了"是同一件事。这里给一个能看懂、能自己走掉的界面。
 *
 * 常见触发场景：这台设备不支持 WebGL（地图初始化失败）、扩展把脚本拦了、
 * 或某次改动让渲染路径抛了异常。错误详情只打到控制台，不显示给访客 ——
 * 堆栈里可能带路径与查询条件，没必要公开。
 */
export default function RouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[页面出错]", error);
  }, [error]);

  return (
    <main className="route-error">
      <h1>这一页打不开</h1>
      <p className="muted">
        多半是这台设备的浏览器不支持 WebGL，或者某个脚本被扩展拦了。
        可以先试试时间线——那一页不依赖地图。
      </p>
      <div className="route-error-actions">
        <button className="ghost-btn" onClick={() => reset()}>
          再试一次
        </button>
        <Link className="ghost-btn" href="/timeline">
          去时间线
        </Link>
        <Link className="ghost-btn" href="/">
          回到地图
        </Link>
      </div>
    </main>
  );
}
