"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import AlbumManager from "@/components/admin/AlbumManager";
import LocationPicker from "@/components/admin/LocationPicker";
import PlaceSearch from "@/components/admin/PlaceSearch";
import ThemeSettings from "@/components/admin/ThemeSettings";
import PhotoViewer from "@/components/PhotoViewer";
import { formatDate } from "@/lib/data";
import type { Media, Section, Trip } from "@/lib/types";
import type { ThemeId } from "@/lib/themes";
import { uploadFileChunked } from "@/lib/uploader";

/** 已传比例，0 字节文件不除零 */
function pct(sent: number, total: number): number {
  return total > 0 ? Math.min(100, Math.round((sent / total) * 100)) : 100;
}

/** 后台直接用前台那套 Media 结构（toMedia 的返回），编辑浮层可以原样复用查看器 */
type AdminMedia = Media;

interface StatusResponse {
  jobs: { pending: number; running: number; failed: number; done: number };
  media: AdminMedia[];
  locations: { id: string; name: string; lat: number; lng: number; mediaCount: number }[];
  trips: Trip[];
  sections: Section[];
  defaultTheme: ThemeId;
  tiles: { dir: string; files: number; bytes: number; maxBytes: number } | null;
  missingLocation: number;
}

/** 后端 backups/.health.json 的内容：最后一次成功备份 / 成功推异地 */
interface SyncHealth {
  lastLocalAt?: string;
  lastSyncAt?: string;
  lastSyncTarget?: string;
  lastSyncPushed?: number;
  lastSyncRemote?: number;
  lastSyncError?: string;
  lastSyncErrorAt?: string;
}

interface Backup {
  name: string;
  bytes: number;
  createdAt: string;
  reason: string;
  counts: { media: number; locations: number; files: number };
}

/** 把"多久以前"说成人话：健康度提示要看的是量级，不是精确到分 */
function ago(iso?: string): string {
  if (!iso) return "从没";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "从没";
  const h = (Date.now() - t) / 3_600_000;
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} 分钟前`;
  if (h < 48) return `${Math.round(h)} 小时前`;
  return `${Math.round(h / 24)} 天前`;
}

/** 多久以前的健康度判定：超过 warn 小时给"该看一眼"，超过 bad 小时给"红了" */
function healthAge(iso: string | undefined, badHours: number): "ok" | "bad" {
  if (!iso) return "bad";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "bad";
  return (Date.now() - t) / 3_600_000 > badHours ? "bad" : "ok";
}

export default function AdminPage() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState("");
  const [data, setData] = useState<StatusResponse | null>(null);
  const [message, setMessage] = useState("");
  const [dragging, setDragging] = useState(false);
  const [picking, setPicking] = useState<string | null>(null);
  const [backups, setBackups] = useState<Backup[]>([]);
  const [backupBusy, setBackupBusy] = useState(false);
  // 删快照的两段式确认：和删作品那套一样，点一次进"待确认"，五秒内再点才真删
  const [armedBackup, setArmedBackup] = useState<string | null>(null);
  const [backupDeleting, setBackupDeleting] = useState<string | null>(null);
  const [verifyResult, setVerifyResult] = useState<Record<string, string>>({});
  const [syncTarget, setSyncTarget] = useState<string | null>(null);
  const [syncKeep, setSyncKeep] = useState(10);
  const [syncHealth, setSyncHealth] = useState<SyncHealth | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncMessage, setSyncMessage] = useState("");
  const [placeNames, setPlaceNames] = useState<Record<string, string>>({});
  const [locMode, setLocMode] = useState<"auto" | "map" | "search" | "numeric">("auto");
  const [batch, setBatch] = useState<{ lat: number; lng: number; name?: string } | null>(null);
  const [applyAll, setApplyAll] = useState(true);
  // 这批传完顺手归入哪个篇章/景点（可留空，之后在编辑浮层里改也行）
  const [albumPick, setAlbumPick] = useState<{ tripId: string; sectionId: string | null } | null>(null);
  const [numeric, setNumeric] = useState({ lat: "", lng: "" });
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState<string | null>(null);
  // 写感想的浮层：存的是"全部媒体"列表里的第几个（可以直接左右翻着写完一批）
  const [editing, setEditing] = useState<number | null>(null);
  const [pending, setPending] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState<{ index: number; count: number; name: string; sent: number; total: number } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const loadBackups = useCallback(async () => {
    const res = await fetch("/api/admin/backup", { cache: "no-store" });
    if (res.ok) setBackups((await res.json()).backups ?? []);
  }, []);

  const loadSync = useCallback(async () => {
    const res = await fetch("/api/admin/sync", { cache: "no-store" });
    if (!res.ok) return;
    const body = await res.json();
    setSyncHealth(body.health ?? null);
    if (body.configured) {
      setSyncTarget(body.target);
      setSyncKeep(body.keep);
    } else {
      setSyncTarget(null);
    }
  }, []);

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/status", { cache: "no-store" });
    if (res.status === 401) {
      setAuthed(false);
      return;
    }
    if (res.ok) setData(await res.json());
  }, []);

  useEffect(() => {
    fetch("/api/admin/session")
      .then((r) => r.json())
      .then((d) => setAuthed(d.authed));
  }, []);

  useEffect(() => {
    if (!authed) return;
    void load();
    void loadBackups();
    void loadSync();
    const t = window.setInterval(load, 2500);
    return () => window.clearInterval(t);
  }, [authed, load, loadBackups, loadSync]);

  async function login(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    if (res.ok) {
      setAuthed(true);
      setLoginError("");
    } else {
      const err = await res.json().catch(() => ({}));
      setLoginError(err.error ?? "登录失败");
    }
  }

  /**
   * 逐个文件分片上传（见 lib/uploader.ts），所以几百 MB 的原片/视频也不会断。
   * 位置沿用原来的批量语义：勾了"应用到全部"每份都带，没勾只有第一份带。
   */
  async function upload(files: File[]): Promise<void> {
    if (!files.length) return;
    const manual = locMode !== "auto" ? batch : null;
    const failed = new Set<File>();
    let ok = 0;
    let firstError = "";

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const loc = manual && (applyAll || i === 0) ? manual : null;
      setMessage(`上传中 ${i + 1}/${files.length} · ${file.name}`);
      setProgress({ index: i, count: files.length, name: file.name, sent: 0, total: file.size });
      try {
        const done = await uploadFileChunked(file, loc, (sent, total) => setProgress((p) => (p ? { ...p, sent, total } : p)));
        // 归入篇章走的是编辑浮层那条 PATCH，上传链路本身不用改
        if (albumPick) await assignAlbum(done.id, albumPick.tripId, albumPick.sectionId);
        ok++;
      } catch (err) {
        failed.add(file);
        if (!firstError) firstError = (err as Error).message;
      }
    }
    setProgress(null);

    if (failed.size) {
      // 失败的那几份留在待上传列表里，改一下位置或换个网络就能直接重试
      setPending((prev) => prev.filter((f) => failed.has(f)));
      setMessage(`${ok} 个已接收，${failed.size} 个失败（${firstError}）；失败的仍在列表里，可直接重试`);
    } else {
      setPending([]);
      const albumNote = albumPick ? "，已归入所选篇章" : "";
      setMessage(
        manual
          ? `已接收 ${ok} 个，位置：${manual.name || "手动坐标"}${albumNote}；正在后台解析`
          : `已接收 ${ok} 个${albumNote}，正在后台解析（EXIF / 缩略图 / 视频）`,
      );
    }
    void load();
  }

  /** 点「上传这批」才真正提交：选完文件先停在待上传列表里，方便核对数量和位置对不对 */
  async function submitUpload() {
    if (!pending.length || uploading) return;
    setUploading(true);
    try {
      await upload(pending);
      if (fileRef.current) fileRef.current.value = "";
    } finally {
      setUploading(false);
    }
  }

  function applyNumeric() {
    // 空字符串 Number("") === 0，会被当成赤道与本初子午线的交点，必须显式拒绝
    if (numeric.lat.trim() === "" || numeric.lng.trim() === "") {
      setMessage("纬度和经度都要填");
      return;
    }
    const lat = Number(numeric.lat);
    const lng = Number(numeric.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      setMessage("坐标得是数字");
      return;
    }
    if (Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      setMessage("纬度范围 ±90，经度范围 ±180");
      return;
    }
    setBatch({ lat, lng });
  }

  async function saveLocation(id: string, lat: number, lng: number, name?: string) {
    const res = await fetch(`/api/media/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lat, lng, placeName: name }),
    });
    setPicking(null);
    if (res.ok) {
      setMessage("位置已保存");
      void load();
      if (name) {
        setPlaceNames((r) => ({ ...r, [id]: name }));
      } else {
        // 问一下这地方叫什么（高德逆地理编码）
        fetch(`/api/geocode/reverse?lat=${lat}&lng=${lng}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((d: { hit?: { name?: string } } | null) => {
            if (d?.hit?.name) setPlaceNames((r) => ({ ...r, [id]: d.hit!.name! }));
          })
          .catch(() => {});
      }
    } else {
      setMessage("保存失败");
    }
  }

  async function saveTitle(id: string, title: string) {
    await fetch(`/api/media/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    });
    void load();
  }

  /** 大图编辑浮层保存完：先改本地（列表立刻跟着变），再拉一次服务端确认 */
  function applyEdited(id: string, patch: { title: string; caption: string }) {
    setData((d) => (d ? { ...d, media: d.media.map((m) => (m.id === id ? { ...m, ...patch } : m)) } : d));
    void load();
  }

  /**
   * 归入篇章/景点。传 null 就是只归篇章或移出，服务端算好的最新归属回写本地列表，
   * 编辑浮层不用重新拉一遍全站数据就能看见标签变了。
   */
  async function assignAlbum(id: string, tripId: string | null, sectionId: string | null) {
    const res = await fetch(`/api/media/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tripId, sectionId }),
    });
    const d = (await res.json().catch(() => ({}))) as {
      tripId?: string | null;
      sectionId?: string | null;
      error?: string;
    };
    if (!res.ok) {
      setMessage(d.error ?? "归入失败");
      return;
    }
    setData((cur) =>
      cur
        ? {
            ...cur,
            media: cur.media.map((m) =>
              m.id === id ? { ...m, tripId: d.tripId ?? null, sectionId: d.sectionId ?? null } : m,
            ),
          }
        : cur,
    );
  }

  /** 列表行上的小标签：这篇/这景点叫什么 */
  function albumName(m: AdminMedia): string {
    const trip = data?.trips.find((t) => t.id === m.tripId);
    if (!trip) return "";
    const section = data?.sections.find((s) => s.id === m.sectionId);
    return section ? `${trip.title} · ${section.title}` : trip.title;
  }

  /** 切换公开/私密：先改本地（按钮立刻变），再落库刷新 */
  async function setVisibility(id: string, visibility: "public" | "private") {
    setData((d) => (d ? { ...d, media: d.media.map((m) => (m.id === id ? { ...m, visibility } : m)) } : d));
    const res = await fetch(`/api/media/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ visibility }),
    });
    if (!res.ok) {
      setMessage(visibility === "private" ? "设为私密失败：请确认已登录" : "恢复公开失败");
    }
    void load();
  }

  /** 两段式删除：第一次点只进"待确认"，五秒内再点才真删（服务端删前会自动打快照） */
  async function removeMedia(id: string): Promise<boolean> {
    if (confirmDelete !== id) {
      setConfirmDelete(id);
      setMessage("再点一次「确认删除」才会真删；原始文件会一起删掉，删前服务端自动打一份快照");
      window.setTimeout(() => setConfirmDelete((cur) => (cur === id ? null : cur)), 5000);
      return false;
    }
    setDeleteBusy(id);
    const res = await fetch(`/api/media/${id}`, { method: "DELETE" });
    const body = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
    setMessage(res.ok ? body.message ?? "已删除" : body.error ?? "删除失败");
    setConfirmDelete(null);
    setDeleteBusy(null);
    if (res.ok) {
      // 从浮层里删的，删完就该关掉，否则停在一条已经不存在的记录上
      setEditing((cur) => (cur !== null && data?.media[cur]?.id === id ? null : cur));
      void load();
    }
    return res.ok;
  }

  async function makeBackup() {
    setBackupBusy(true);
    setMessage("正在打包快照…");
    const res = await fetch("/api/admin/backup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: "admin" }),
    });
    const body = await res.json();
    setBackupBusy(false);
    if (res.ok) {
      setMessage(`已备份 ${body.backup.name}（${(body.backup.bytes / 1024 / 1024).toFixed(1)}MB）`);
      void loadBackups();
    } else {
      setMessage(body.error ?? "备份失败");
    }
  }

  /** 删除一份快照：第一次点只进"待确认"，五秒内再点才真删（服务端还会挡住删掉最后一份） */
  async function removeBackup(name: string) {
    if (armedBackup !== name) {
      setArmedBackup(name);
      setMessage("再点一次「确认删除」才会真删这份快照；删掉后就回滚不到这个时间点了（作品本身不受影响）");
      window.setTimeout(() => setArmedBackup((cur) => (cur === name ? null : cur)), 5000);
      return;
    }
    setBackupDeleting(name);
    const res = await fetch(`/api/admin/backup/${encodeURIComponent(name)}`, { method: "DELETE" });
    const body = (await res.json().catch(() => ({}))) as {
      message?: string;
      error?: string;
      backups?: Backup[];
    };
    setMessage(res.ok ? body.message ?? "已删除快照" : body.error ?? "删除失败");
    setArmedBackup(null);
    setBackupDeleting(null);
    if (res.ok) {
      if (body.backups) setBackups(body.backups);
      else void loadBackups();
    }
  }

  async function verifyBackup(name: string) {
    setVerifyResult((r) => ({ ...r, [name]: "校验中…" }));
    const res = await fetch(`/api/admin/backup/${encodeURIComponent(name)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "verify" }),
    });
    const body = await res.json();
    setVerifyResult((r) => ({ ...r, [name]: body.ok ? `✓ ${body.message}` : `✗ ${body.message}` }));
  }

  async function runSync() {
    setSyncBusy(true);
    setSyncMessage("同步中…");
    const res = await fetch("/api/admin/sync", { method: "POST" });
    const body = await res.json();
    setSyncBusy(false);
    setSyncMessage(body.ok ? `✓ ${body.message}` : `✗ ${body.error ?? "同步失败"}`);
    void loadSync(); // 刷新"上次成功是多久前"
  }

  if (authed === null) return <main className="admin">加载中…</main>;

  if (!authed) {
    return (
      <main className="admin">
        <form className="admin-login" onSubmit={login}>
          <h1>David's Tourism · 后台</h1>
          <p className="muted">只有你能进来。</p>
          <input
            type="password"
            value={password}
            placeholder="口令"
            onChange={(e) => setPassword(e.target.value)}
            autoFocus
          />
          <button type="submit" className="solid-btn">
            进入
          </button>
          {loginError && <div className="admin-error">{loginError}</div>}
        </form>
      </main>
    );
  }

  const missing = data?.media.filter((m) => m.status === "ready" && !m.locationId) ?? [];
  // 浮层当前编辑的那条（列表刷新后 index 可能越界，夹一下）
  const editingMedia =
    editing === null || !data || data.media.length === 0
      ? undefined
      : data.media[Math.min(editing, data.media.length - 1)];

  return (
    <main className="admin">
      <header className="admin-head">
        <h1>David's Tourism · 后台</h1>
        <div className="admin-stats">
          {data && (
            <>
              <span>队列 {data.jobs.pending + data.jobs.running} 待处理</span>
              <span>完成 {data.jobs.done}</span>
              {data.jobs.failed > 0 && <span className="bad">失败 {data.jobs.failed}</span>}
              <span>缺位置 {data.missingLocation}</span>
            </>
          )}
        </div>
      </header>

      <section className="admin-section loc-block">
        <h2>1 · 这批的位置</h2>
        <div className="loc-modes">
          {(
            [
              ["auto", "自动读取"],
              ["map", "地图点选"],
              ["search", "搜地名"],
              ["numeric", "输入坐标"],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              className={`loc-mode ${locMode === mode ? "is-on" : ""}`}
              onClick={() => setLocMode(mode)}
            >
              {label}
            </button>
          ))}
        </div>

        {locMode === "auto" && (
          <p className="muted">
            用照片/视频自带的 GPS 坐标；读不到的会进下面的"缺少位置"列表，事后再补。
          </p>
        )}

        {locMode === "map" && (
          <div className="loc-body">
            <LocationPicker onPick={(lat, lng) => setBatch({ lat, lng })} />
            <p className="muted">在地图上点一下，落图钉处即为这批的坐标。</p>
          </div>
        )}

        {locMode === "search" && (
          <div className="loc-body">
            <PlaceSearch onPick={(lat, lng, name) => setBatch({ lat, lng, name })} />
          </div>
        )}

        {locMode === "numeric" && (
          <div className="loc-body loc-numeric">
            <input
              className="loc-num"
              inputMode="decimal"
              placeholder="纬度，如 24.444695"
              value={numeric.lat}
              onChange={(e) => setNumeric((n) => ({ ...n, lat: e.target.value }))}
            />
            <input
              className="loc-num"
              inputMode="decimal"
              placeholder="经度，如 118.067020"
              value={numeric.lng}
              onChange={(e) => setNumeric((n) => ({ ...n, lng: e.target.value }))}
            />
            <button className="ghost-btn" onClick={() => void applyNumeric()}>
              确定
            </button>
            <p className="muted">保留 6 位小数（约 0.1 米精度）；纬度 ±90，经度 ±180。</p>
          </div>
        )}

        {batch && (
          <div className="loc-chip">
            <span>
              将标为 <b>{batch.name || "手动坐标"}</b>
              <span className="muted">
                {" "}
                {batch.lat.toFixed(6)}, {batch.lng.toFixed(6)}
              </span>
            </span>
            <label className="loc-apply">
              <input
                type="checkbox"
                checked={applyAll}
                onChange={(e) => setApplyAll(e.target.checked)}
              />
              应用到本批全部文件
            </label>
            <button className="ghost-btn" onClick={() => setBatch(null)}>
              清除
            </button>
          </div>
        )}

        <div className="upload-album">
          <span className="muted">这批归入</span>
          <select
            value={albumPick?.tripId ?? ""}
            onChange={(e) => {
              const v = e.target.value;
              setAlbumPick(v ? { tripId: v, sectionId: null } : null);
            }}
          >
            <option value="">先不归类</option>
            {(data?.trips ?? []).map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </select>
          <select
            value={albumPick?.sectionId ?? ""}
            disabled={!albumPick?.tripId}
            onChange={(e) => {
              const v = e.target.value;
              setAlbumPick((cur) => (cur ? { ...cur, sectionId: v || null } : cur));
            }}
          >
            <option value="">不分景点</option>
            {(data?.sections ?? [])
              .filter((s) => s.tripId === albumPick?.tripId)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
          </select>
          <span className="muted">
            {albumPick ? "传完这批就归进去" : "绑过位置的景点会自动收照片，这里只用来手动指定"}
          </span>
        </div>
      </section>

      <section
        className={`dropzone ${dragging ? "is-dragging" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          setPending(Array.from(e.dataTransfer.files));
        }}
        onClick={() => fileRef.current?.click()}
      >
        <p>{batch ? "2 · 位置选好了，把照片拖进来" : "2 · 把照片拖到这里，或点击选择"}</p>
        <p className="muted">
          {batch ? (
            <>
              这批会钉到 <b>{batch.name || "手动坐标"}</b>
              {applyAll ? "（本批全部文件）" : "（只标第一个）"} · 选完文件要点下面的「上传这批」才开始
            </>
          ) : (
            <>
              先选上面这批的位置；不选就按照片自带的 GPS 定位。选完文件要点「上传这批」才开始
              <br />
              大文件按 8MB 一片上传，单个文件上限 2GB
            </>
          )}
        </p>
        <input
          ref={fileRef}
          type="file"
          accept="image/*,video/*"
          multiple
          hidden
          onChange={(e) => setPending(Array.from(e.target.files ?? []))}
        />
      </section>

      {pending.length > 0 && (
        <div className="upload-stage">
          <div className="upload-stage-files">
            {pending.slice(0, 8).map((f, i) => (
              <span key={`${f.name}-${i}`} className="upload-file">
                {f.name}
                <em>{(f.size / 1024 / 1024).toFixed(1)}MB</em>
              </span>
            ))}
            {pending.length > 8 && <span className="muted">…共 {pending.length} 个</span>}
          </div>
          {progress && (
            <div className="upload-progress">
              <div className="upload-progress-head">
                <span>
                  {progress.index + 1}/{progress.count} · {progress.name}
                </span>
                <span className="muted">
                  {pct(progress.sent, progress.total)}% · {(progress.sent / 1024 / 1024).toFixed(1)}/
                  {(progress.total / 1024 / 1024).toFixed(1)}MB
                </span>
              </div>
              <div className="upload-progress-bar">
                <i style={{ width: `${pct(progress.sent, progress.total)}%` }} />
              </div>
            </div>
          )}
          <div className="upload-stage-actions">
            <span className="muted">
              {pending.length} 个文件 · {(pending.reduce((s, f) => s + f.size, 0) / 1024 / 1024).toFixed(1)}MB ·
              目标：{batch ? batch.name || "手动坐标" : "自动读取 GPS"}
            </span>
            <button className="ghost-btn" onClick={() => setPending([])} disabled={uploading}>
              清空
            </button>
            <button className="solid-btn" onClick={() => void submitUpload()} disabled={uploading}>
              {uploading ? "上传中…" : "上传这批"}
            </button>
          </div>
        </div>
      )}

      {message && <div className="admin-message">{message}</div>}

      {missing.length > 0 && (
        <section className="admin-section">
          <h2>缺少位置（{missing.length}）</h2>
          <p className="muted">这些照片没有 GPS，或 GPS 是空的。点"补位置"在地图上点一下。</p>
          <ul className="admin-list">
            {missing.map((m) => (
              <li key={m.id}>
                <span className="admin-thumb">
                  {m.thumbPath ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={`/api/file/${m.thumbPath}`} alt="" />
                  ) : (
                    <span className="admin-thumb-empty" />
                  )}
                </span>
                <span className="admin-meta">
                  <b>{m.title || m.id.slice(0, 8)}</b>
                  <span className="muted">{formatDate(m.takenAt)}</span>
                  {placeNames[m.id] && <span className="muted"> · {placeNames[m.id]}</span>}
                </span>
                {picking === m.id ? (
                  <span className="picker-wrap">
                    <LocationPicker onPick={(lat, lng) => void saveLocation(m.id, lat, lng)} />
                    <PlaceSearch
                      onPick={(lat, lng, name) => void saveLocation(m.id, lat, lng, name)}
                    />
                    <button className="ghost-btn" onClick={() => setPicking(null)}>
                      取消
                    </button>
                  </span>
                ) : (
                  <button className="ghost-btn" onClick={() => setPicking(m.id)}>
                    补位置
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="admin-section">
        <h2>全部媒体（{data?.media.length ?? 0}）</h2>
        <ul className="admin-list">
          {(data?.media ?? []).map((m, idx) => (
            <li key={m.id}>
              <span
                className="admin-thumb is-clickable"
                onClick={() => setEditing(idx)}
                title="用查看器同款版式编辑标题与感想"
              >
                {m.thumbPath ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={`/api/file/${m.thumbPath}`} alt="" />
                ) : (
                  <span className="admin-thumb-empty" />
                )}
              </span>
              <span className="admin-meta">
                <input
                  key={`${m.id}-${m.title}`}
                  className="admin-title-input"
                  defaultValue={m.title}
                  onBlur={(e) => e.target.value !== m.title && void saveTitle(m.id, e.target.value)}
                  placeholder="标题"
                />
                <span className="muted">
                  {m.status === "ready" ? (
                    m.locationId ? (
                      <>已定位 · {m.lat.toFixed(4)}, {m.lng.toFixed(4)}</>
                    ) : (
                      <>已解析 · <b className="bad">缺坐标</b></>
                    )
                  ) : (
                    <>{m.status === "failed" ? "处理失败" : "处理中"}</>
                  )}
                </span>
                <span className="admin-album-tag">{albumName(m) || "未归篇章"}</span>
                <span className="admin-note-row">
                  <button
                    className={`note-btn${m.caption ? " has-note" : ""}`}
                    onClick={() => setEditing(idx)}
                    title="用查看器同款版式编辑标题与感想"
                  >
                    {m.caption ? "改感想" : "写感想"}
                  </button>
                  {m.caption ? (
                    <span className="admin-note-preview">{m.caption}</span>
                  ) : (
                    <span className="muted">还没写感想</span>
                  )}
                </span>
              </span>
              <button
                className={`vis-btn${m.visibility === "private" ? " is-private" : ""}`}
                onClick={() => void setVisibility(m.id, m.visibility === "private" ? "public" : "private")}
                title={
                  m.visibility === "private"
                    ? "仅后台可见：地图、时间线、牌堆里都不会出现。点击改为公开"
                    : "公开：会出现在地图和相册里。点击改为仅自己可见"
                }
              >
                {m.visibility === "private" ? "私密" : "公开"}
              </button>
              <button
                className={`del-btn${confirmDelete === m.id ? " is-armed" : ""}`}
                onClick={() => void removeMedia(m.id)}
                disabled={deleteBusy === m.id}
                title={
                  confirmDelete === m.id
                    ? "再点一次就真删：原图与派生图一起删除，删前服务端自动打一份快照"
                    : "删除这个作品（原图与派生图一起删，删前自动打快照）"
                }
              >
                {deleteBusy === m.id ? "删除中…" : confirmDelete === m.id ? "确认删除?" : "删除"}
              </button>
            </li>
          ))}
        </ul>
      </section>

      <AlbumManager
        trips={data?.trips ?? []}
        sections={data?.sections ?? []}
        media={data?.media ?? []}
        locations={data?.locations ?? []}
        onChanged={() => void load()}
        onMessage={setMessage}
      />

      <section className="admin-section">
        <h2>位置（{data?.locations.length ?? 0}）</h2>
        <ul className="admin-locations">
          {(data?.locations ?? []).map((l) => (
            <li key={l.id}>
              {l.name} <span className="muted">{l.mediaCount} 个作品</span>
            </li>
          ))}
        </ul>
      </section>

      <ThemeSettings
        siteDefault={data?.defaultTheme ?? "amber-night"}
        onMessage={setMessage}
      />

      <section className="admin-section">
        <h2>备份与恢复</h2>
        <p className="muted">
          把数据库和媒体打成一份快照。每次部署更新前先备一份；快照能完整还原，点"校验"只核对不落盘。
        </p>
        <div className="backup-actions">
          <button className="solid-btn" onClick={() => void makeBackup()} disabled={backupBusy}>
            {backupBusy ? "打包中…" : "立即备份"}
          </button>
          <span className="muted">
            共 {backups.length} 份 · 占磁盘 {(backups.reduce((n, b) => n + b.bytes, 0) / 1024 / 1024).toFixed(0)}MB。
            一份快照就是那一刻<b>数据库 + 原图 + 派生图的完整副本</b>，删掉只清磁盘，不会动网站上的任何作品；
            但删掉之后就没法回滚到那个时间点了。推到机器之外见下一节
          </span>
        </div>
        {/* 本机快照健康度 + 瓦片缓存占用 */}
        <div className="health-line">
          <span className={`health-chip ${healthAge(backups[0]?.createdAt ?? syncHealth?.lastLocalAt, 72) === "bad" ? "is-bad" : "is-ok"}`}>
            本机最近一次快照：{ago(backups[0]?.createdAt ?? syncHealth?.lastLocalAt)}
          </span>
          {data?.tiles ? (
            <span
              className={`health-chip ${data.tiles.bytes > data.tiles.maxBytes * 0.9 ? "is-warn" : "is-ok"}`}
              title={`${data.tiles.dir} · ${data.tiles.files} 个瓦片 · 上限 ${(data.tiles.maxBytes / 1024 / 1024).toFixed(0)}MB`}
            >
              瓦片缓存 {(data.tiles.bytes / 1024 / 1024).toFixed(0)}MB / 上限{" "}
              {(data.tiles.maxBytes / 1024 / 1024).toFixed(0)}MB
              {data.tiles.bytes > data.tiles.maxBytes * 0.9 ? "（快满了，会自动淘汰最久没用的）" : ""}
            </span>
          ) : null}
        </div>
        {backups.length > 0 && (
          <ul className="admin-list backup-list">
            {backups.map((b) => (
              <li key={b.name}>
                <span className="admin-meta">
                  <b className="backup-name">{b.name}</b>
                  <span className="muted">
                    {(b.bytes / 1024 / 1024).toFixed(1)}MB · {b.createdAt.slice(0, 16).replace("T", " ")} ·{" "}
                    {b.reason} · 媒体 {b.counts.media}
                  </span>
                  {verifyResult[b.name] && (
                    <span className={`verify-result ${verifyResult[b.name].startsWith("✓") ? "ok" : "bad"}`}>
                      {verifyResult[b.name]}
                    </span>
                  )}
                </span>
                <button className="ghost-btn" onClick={() => void verifyBackup(b.name)}>
                  校验
                </button>
                <button
                  className={`del-btn${armedBackup === b.name ? " is-armed" : ""}`}
                  onClick={() => void removeBackup(b.name)}
                  disabled={backupDeleting === b.name}
                  title={
                    armedBackup === b.name
                      ? "再点一次：把这份快照从磁盘删掉，之后回滚不到这个时间点了"
                      : "删除这份快照（只删快照文件，网站上的作品与数据库不动）"
                  }
                >
                  {backupDeleting === b.name ? "删除中…" : armedBackup === b.name ? "确认删除?" : "删除"}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="admin-section">
        <h2>异地同步</h2>
        <p className="muted">
          把快照推到这台机器之外（移动硬盘、NAS、另一台服务器或 R2），本机坏了也有副本能还原。
        </p>
        {syncTarget ? (
          <div className="backup-actions">
            <button id="sync-now" className="solid-btn" onClick={() => void runSync()} disabled={syncBusy}>
              {syncBusy ? "同步中…" : "立即同步"}
            </button>
            <span className="muted">
              目标：{syncTarget} · 保留最近 {syncKeep} 份
            </span>
          </div>
        ) : (
          <p className="muted">
            未配置。在 .env.local 里设 <code>SYNC_TARGET=dir</code> 和 <code>SYNC_DIR=…</code>（或 rsync / R2），详见 README。
          </p>
        )}
        {syncMessage && (
          <div className={`verify-result ${syncMessage.startsWith("✓") ? "ok" : "bad"}`}>{syncMessage}</div>
        )}
        {/* 健康度：备份没跑和跑坏了外观一样，所以把"最后一次成功"摆到脸上 */}
        {syncTarget && (
          <div className="health-line">
            {syncHealth?.lastSyncAt ? (
              <span
                className={`health-chip ${healthAge(syncHealth.lastSyncAt, 168) === "bad" ? "is-bad" : "is-ok"}`}
              >
                异地最近一次成功推送：{ago(syncHealth.lastSyncAt)}
                {syncHealth.lastSyncRemote != null ? ` · 目标端 ${syncHealth.lastSyncRemote} 份` : ""}
              </span>
            ) : syncHealth?.lastSyncError ? (
              <span className="health-chip is-bad" title={syncHealth.lastSyncError}>
                上次推送失败（{ago(syncHealth.lastSyncErrorAt)}）：{syncHealth.lastSyncError}
              </span>
            ) : (
              // 没记录 ≠ 失败：这台机器可能只是还没跑过（或这套追踪是刚加上的）
              <span className="health-chip">
                这台机器上还没有异地推送记录 —— 点一次「立即同步」，成功就会记在这儿
              </span>
            )}
            {syncHealth?.lastSyncAt && syncHealth?.lastSyncError ? (
              <span className="health-chip is-bad" title={syncHealth.lastSyncError}>
                但 {ago(syncHealth.lastSyncErrorAt)}那次失败了：{syncHealth.lastSyncError}
              </span>
            ) : null}
          </div>
        )}
      </section>

      {editingMedia && (
        <PhotoViewer
          media={data!.media}
          index={data!.media.indexOf(editingMedia)}
          onIndexChange={setEditing}
          onClose={() => {
            setEditing(null);
            setPicking(null);
          }}
          editable
          onSaved={applyEdited}
          onToggleVisibility={(id) => {
            const m = data?.media.find((x) => x.id === id);
            if (m) void setVisibility(id, m.visibility === "private" ? "public" : "private");
          }}
          onDelete={(id) => void removeMedia(id)}
          deleteArmed={confirmDelete === editingMedia.id}
          deleting={deleteBusy === editingMedia.id}
          onTogglePicking={setPicking}
          picking={picking === editingMedia.id}
          albums={{ trips: data!.trips ?? [], sections: data!.sections ?? [] }}
          onAssign={(id, tripId, sectionId) => void assignAlbum(id, tripId, sectionId)}
          locationPanel={
            <span className="picker-wrap">
              <LocationPicker onPick={(lat, lng) => void saveLocation(editingMedia.id, lat, lng)} />
              <PlaceSearch
                onPick={(lat, lng, name) => void saveLocation(editingMedia.id, lat, lng, name)}
              />
              <button className="ghost-btn" onClick={() => setPicking(null)}>
                收起
              </button>
            </span>
          }
        />
      )}
    </main>
  );
}
