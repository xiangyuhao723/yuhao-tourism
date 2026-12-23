import { getDb } from "../db";
import { FALLBACK_THEME, normalizeTheme, type ThemeId } from "../themes";

/**
 * settings 表：key/value 两条字符串列，001 建好了一直没人用，现在放站点级偏好。
 * 只放「丢了也不影响数据」的东西——配色默认值这种，读不到就用兜底值。
 */

export const THEME_SETTING_KEY = "theme.default";

export function getSetting(key: string): string | null {
  const row = getDb()
    .prepare("SELECT value FROM settings WHERE key = ?")
    .get(key) as { value: string | null } | undefined;
  return row?.value ?? null;
}

export function setSetting(key: string, value: string | null) {
  const db = getDb();
  if (value === null) {
    db.prepare("DELETE FROM settings WHERE key = ?").run(key);
    return;
  }
  db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(key, value);
}

/** 站长定的默认配色（只在访客自己没选过时生效） */
export function defaultTheme(): ThemeId {
  try {
    return normalizeTheme(getSetting(THEME_SETTING_KEY));
  } catch {
    // 库还没建好（比如构建期）也别把页面弄挂
    return FALLBACK_THEME;
  }
}

export function setDefaultTheme(id: ThemeId) {
  setSetting(THEME_SETTING_KEY, id);
}
