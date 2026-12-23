import type { Metadata } from "next";
import { cookies } from "next/headers";
import "maplibre-gl/dist/maplibre-gl.css";
import "./globals.css";
import { resolveTheme, THEME_COOKIE } from "@/lib/themes";
import { defaultTheme } from "@/lib/server/settings";

export const metadata: Metadata = {
  title: "David's Tourism · 地图上的照片",
  description: "David's Tourism · 一个以世界地图为首页的私人旅行相册",
};

/**
 * data-theme 在这里就写好，而不是等前端 JS 去读存储再改：
 * 首屏直接是对的配色，切站点不会闪一下深色。
 * 访客自己选过（cookie）→ 用他的；没选过 → 用站长在后台定的默认。
 */
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const store = await cookies();
  const theme = resolveTheme(store.get(THEME_COOKIE)?.value, defaultTheme());
  return (
    <html lang="zh-CN" data-theme={theme}>
      <body>{children}</body>
    </html>
  );
}
