"use client";

import { useEffect, useState } from "react";
import {
  followSiteDefault,
  hasLocalTheme,
  previewTheme,
  readTheme,
  THEMES,
  THEME_EVENT,
  type ThemeId,
} from "@/lib/themes";

/**
 * 后台「外观」：定访客进来看到的第一套配色。
 *
 * 只管默认值。谁在自己的手机上点过切换器，那台设备就一直跟着自己的记录走，
 * 所以下面同时显示这台设备现在用的是哪套，并能一键清掉本机记录回到站点默认。
 * 点色卡会顺手把这一页也切成那套（只改显示、不写记录），好让你立刻看到效果。
 */
export default function ThemeSettings({
  siteDefault,
  onMessage,
}: {
  siteDefault: ThemeId;
  onMessage: (text: string) => void;
}) {
  const [saved, setSaved] = useState<ThemeId>(siteDefault);
  const [shown, setShown] = useState<ThemeId | null>(null);
  const [localPick, setLocalPick] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => setSaved(siteDefault), [siteDefault]);

  useEffect(() => {
    const sync = () => {
      setShown(readTheme());
      setLocalPick(hasLocalTheme());
    };
    sync();
    window.addEventListener(THEME_EVENT, sync);
    return () => window.removeEventListener(THEME_EVENT, sync);
  }, []);

  async function pick(id: ThemeId) {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch("/api/admin/theme", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ theme: id }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        onMessage(data.error ?? `没存上（HTTP ${res.status}）`);
        return;
      }
      setSaved(id);
      previewTheme(id);
      const label = THEMES.find((t) => t.id === id)?.label ?? id;
      onMessage(
        localPick
          ? `站点默认已改成「${label}」；这台设备自己选过配色，暂时还是你自己的那套`
          : `站点默认已改成「${label}」，这一页也先切成它了`,
      );
    } finally {
      setBusy(false);
    }
  }

  const shownLabel = THEMES.find((t) => t.id === shown)?.label ?? "—";
  const savedLabel = THEMES.find((t) => t.id === saved)?.label ?? saved;

  return (
    <section className="admin-section">
      <h2>外观</h2>
      <p className="muted">
        选一套作为站点默认（现在：{savedLabel}）。这只影响没自己挑过配色的人；
        访客在首页右上角随时能换，换完记在自己这台设备上。
      </p>
      <div className="theme-chips">
        {THEMES.map((t) => (
          <button
            key={t.id}
            className={`theme-chip${t.id === saved ? " is-on" : ""}`}
            onClick={() => void pick(t.id)}
            disabled={busy}
            title={t.hint}
          >
            <span className="theme-dots" aria-hidden>
              {t.swatch.map((c) => (
                <i key={c} style={{ background: c }} />
              ))}
            </span>
            {t.label}
          </button>
        ))}
      </div>
      <div className="theme-local-note">
        这台设备现在显示「{shownLabel}」
        {localPick ? (
          <>
            （本机自己选过，不跟着站点默认走）
            <button onClick={() => followSiteDefault(saved)}>跟着站点默认</button>
          </>
        ) : (
          "（跟着站点默认）"
        )}
      </div>
    </section>
  );
}
