"use client";

/**
 * 根 layout 自己出错时的最后一道（data-theme 读 cookie、配色设置表拿不到这类）。
 *
 * 这一层会**替换掉整个 <html>**，所以：必须自己写 html/body，
 * 而且不能依赖 globals.css 里的令牌（样式可能压根没挂上）——颜色全内联。
 * 宁可丑，也不能白屏。
 */
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="zh-CN">
      <body style={{ margin: 0, background: "#0b1017", color: "#e8eef7", fontFamily: "system-ui, sans-serif" }}>
        <div style={{ maxWidth: 480, margin: "18vh auto 0", padding: "0 24px", textAlign: "center" }}>
          <h1 style={{ fontSize: 20, fontWeight: 600, letterSpacing: "0.06em", margin: "0 0 10px" }}>
            站点没起来
          </h1>
          <p style={{ fontSize: 13, lineHeight: 1.8, color: "#8797b0", margin: "0 0 18px" }}>
            服务器渲染时出了错。稍后刷新一次，或者换个网络再试。
          </p>
          <button
            onClick={() => reset()}
            style={{
              fontSize: 13,
              padding: "7px 14px",
              borderRadius: 999,
              border: "1px solid rgba(255,255,255,0.18)",
              background: "transparent",
              color: "#e8eef7",
              cursor: "pointer",
            }}
          >
            刷新
          </button>
        </div>
      </body>
    </html>
  );
}
