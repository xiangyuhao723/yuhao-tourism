"use client";

import { useEffect, useRef, useState } from "react";
import { applyTheme, readTheme, THEMES, THEME_EVENT, type ThemeId } from "@/lib/themes";

/**
 * 配色切换器。
 *
 * 选完立刻生效（改 <html data-theme> + 通知地图重画），并写进 cookie：
 * 下次进来由服务端直接按这台设备的记录渲染，不会先闪一下默认色。
 * siteDefault 是站长在后台定的那套，只用来标「站点默认」——本机没选过时才轮到它生效。
 */
export default function ThemeSwitcher({ siteDefault }: { siteDefault?: ThemeId }) {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState<ThemeId | null>(null);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setCurrent(readTheme());
    const sync = () => setCurrent(readTheme());
    window.addEventListener(THEME_EVENT, sync);
    return () => window.removeEventListener(THEME_EVENT, sync);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const active = current ?? siteDefault ?? THEMES[0].id;
  const meta = THEMES.find((t) => t.id === active) ?? THEMES[0];

  return (
    <div className="theme-switch" ref={wrap}>
      <button
        className="ghost-btn theme-trigger"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="true"
        title={`配色 · ${meta.label}`}
      >
        <Swatch colors={meta.swatch} />
        <span className="theme-label">{meta.label}</span>
      </button>

      {open && (
        <div className="theme-pop" role="menu" aria-label="选择配色">
          <div className="theme-pop-h">配色</div>
          {THEMES.map((t) => (
            <button
              key={t.id}
              role="menuitemradio"
              aria-checked={t.id === active}
              className={`theme-opt${t.id === active ? " is-on" : ""}`}
              onClick={() => {
                applyTheme(t.id);
                setOpen(false);
              }}
            >
              <Swatch colors={t.swatch} />
              <span className="theme-opt-text">
                <span className="theme-opt-name">
                  {t.label}
                  {t.id === siteDefault && <em className="theme-tag">站点默认</em>}
                </span>
                <span className="theme-opt-hint">{t.hint}</span>
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 三色小样：底、字、强调，叠着排，一眼看出这套是深是浅 */
function Swatch({ colors }: { colors: readonly string[] }) {
  return (
    <span className="theme-dots" aria-hidden>
      {colors.map((c) => (
        <i key={c} style={{ background: c }} />
      ))}
    </span>
  );
}
