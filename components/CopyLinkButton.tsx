"use client";

import { useState } from "react";

/**
 * 复制分享链接。分享链接形如 /t/<篇章>、/p/<位置>，
 * 别人点开就落在对应的那篇/那个位置上（还带预览卡片）。
 *
 * 三层兜底，一层不成才落到下一层：
 *   1. navigator.clipboard —— 正常路径（要安全上下文）；
 *   2. 临时 textarea + execCommand("copy") —— http 或某些 WebView 里唯一还管用的办法；
 *   3. window.prompt 让用户自己复制 —— 自动化环境里 prompt() 会直接抛，所以也要包起来。
 * 全都不行就把话说清楚：链接本来就在地址栏里，手动复制一样能用。
 */
export default function CopyLinkButton({ path, label = "复制链接" }: { path: string; label?: string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");

  async function copy(url: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(url);
      return true;
    } catch {
      /* 没有剪贴板权限，或不是安全上下文 */
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = url;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-1000px";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      if (ok) return true;
    } catch {
      /* 连 execCommand 都被禁 */
    }
    try {
      window.prompt("复制这个链接", url);
      return true;
    } catch {
      return false;
    }
  }

  return (
    <button
      className="ghost-btn share-btn"
      title={state === "failed" ? "浏览器不让脚本写剪贴板，从地址栏复制即可" : undefined}
      onClick={async (e) => {
        e.stopPropagation();
        setState("idle");
        const ok = await copy(`${window.location.origin}${path}`);
        setState(ok ? "done" : "failed");
        window.setTimeout(() => setState("idle"), ok ? 2000 : 4000);
      }}
    >
      {state === "done" ? "已复制" : state === "failed" ? "没复制上" : label}
    </button>
  );
}
