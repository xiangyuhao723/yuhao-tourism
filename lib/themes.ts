/**
 * 配色主题。五套，界面和底图一起换（见 docs/02 §8）。
 *
 * 谁说了算：<html data-theme>。访客点过切换器就写 cookie（本机记住），
 * 没记过的访客走站长在后台定的默认值（settings 表里的 theme.default）。
 * 所以 layout 里是服务端渲染 data-theme，切换不会闪一下深色。
 */

export type ThemeId = "amber-night" | "paper" | "celadon" | "dusk" | "indigo";

export interface ThemeMeta {
  id: ThemeId;
  /** 切换器里显示的名字 */
  label: string;
  /** 一句说明这套配色的气质 */
  hint: string;
  /** [底, 字, 强调] 三色小样 */
  swatch: [string, string, string];
  /** 浅色主题（只用于切换器里标注，实际配色全在 globals.css） */
  light?: boolean;
}

/** 兜底主题：没设过默认、也没本机记录时用它（就是原来那套） */
export const FALLBACK_THEME: ThemeId = "amber-night";

/** 本机记录用的 cookie 名；写在前端、读在服务端 */
export const THEME_COOKIE = "yh_theme";

/** 前端切换主题时派发的自定义事件，MapCanvas 监听它重设图层颜色 */
export const THEME_EVENT = "yh:theme";

export const THEMES: ThemeMeta[] = [
  {
    id: "amber-night",
    label: "琥珀夜",
    hint: "深蓝黑底 + 暖琥珀，原来的样子",
    swatch: ["#080d14", "#e8eef7", "#ffb45c"],
  },
  {
    id: "paper",
    label: "纸白",
    hint: "纸白底 + 深墨字，白天看着省力",
    swatch: ["#f5f1e8", "#211d16", "#a8621b"],
    light: true,
  },
  {
    id: "celadon",
    label: "青瓷",
    hint: "墨绿底 + 玉色，安静一点",
    swatch: ["#0c1512", "#e4f0e9", "#79d3ae"],
  },
  {
    id: "dusk",
    label: "暮山",
    hint: "紫灰底 + 晚霞粉，黄昏那阵子",
    swatch: ["#14101a", "#eee8f5", "#ff8fa3"],
  },
  {
    id: "indigo",
    label: "靛蓝",
    hint: "靛蓝夜色 + 冷青，清冷一点",
    swatch: ["#0a1020", "#e6edfa", "#6fb6ff"],
  },
];

const IDS = new Set<string>(THEMES.map((t) => t.id));

/** 认不出来的值（手改 cookie、旧数据）一律退回兜底，不抛错 */
export function normalizeTheme(value: unknown): ThemeId {
  return typeof value === "string" && IDS.has(value) ? (value as ThemeId) : FALLBACK_THEME;
}

/** 接口收参用：是不是这套之一，不做兜底（非法值要报 400，不能悄悄改掉） */
export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === "string" && IDS.has(value);
}

/** 访客本机选过就用他的，没选过才轮到站长定的默认 */
export function resolveTheme(saved: unknown, siteDefault: ThemeId): ThemeId {
  return isThemeId(saved) ? saved : normalizeTheme(siteDefault);
}

/** 当前页面上的主题（以 <html data-theme> 为准，服务端已经写好了） */
export function readTheme(): ThemeId {
  if (typeof document === "undefined") return FALLBACK_THEME;
  return normalizeTheme(document.documentElement.dataset.theme);
}

/**
 * 切主题：改属性 + 落 cookie + 通知地图重画。
 * 不调 setPaintProperty 的话，图上的光点/图钉要等下次进首页才跟得上。
 */
export function applyTheme(id: ThemeId) {
  if (typeof document === "undefined") return;
  const next = normalizeTheme(id);
  document.documentElement.dataset.theme = next;
  // 一年：这是台本人的设备，宁可记住
  document.cookie = `${THEME_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
  window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: next }));
}

/** 只改这一页的显示，不写 cookie：后台试色用，刷新就回到本机该看到的那套 */
export function previewTheme(id: ThemeId) {
  if (typeof document === "undefined") return;
  const next = normalizeTheme(id);
  document.documentElement.dataset.theme = next;
  window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: next }));
}

/** 这台设备不再自己挑，抹掉记录并当场显示站长定的默认（下次进来也跟随） */
export function followSiteDefault(siteDefault: ThemeId) {
  if (typeof document === "undefined") return;
  document.documentElement.dataset.theme = normalizeTheme(siteDefault);
  document.cookie = `${THEME_COOKIE}=; path=/; max-age=0; samesite=lax`;
  window.dispatchEvent(new CustomEvent(THEME_EVENT, { detail: document.documentElement.dataset.theme }));
}

/** 这台设备有没有自己选过（选过就一直用自己的，不受后台默认影响） */
export function hasLocalTheme(): boolean {
  if (typeof document === "undefined") return false;
  return document.cookie.split("; ").some((p) => p.startsWith(`${THEME_COOKIE}=`));
}
