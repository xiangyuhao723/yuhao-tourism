import { getDb, now } from "../db";
import type { Section, Trip } from "../types";

/**
 * 篇章（trips）与景点篇（sections）。
 *
 * 层级固定两级：篇章（北京篇）→ 景点（故宫）→ 照片。照片自己那套坐标/位置不动，
 * 篇章只是叠在上面的另一条阅读线，没归进去的照片照旧出现在地图与时间线里。
 */

export interface TripRow {
  id: string;
  title: string;
  summary: string | null;
  start_date: number | null;
  end_date: number | null;
  cover_media_id: string | null;
  sort_order: number;
  created_at: number;
  updated_at: number | null;
}

export interface SectionRow {
  id: string;
  trip_id: string;
  title: string;
  location_id: string | null;
  created_at: number;
  updated_at: number;
}

/** 给前端的 Trip/Section 定义在 lib/types.ts，这里只用行结构 */

/** 封面、日期范围、张数都不存库——都由篇内照片现算，免得和照片数据打架 */
const idOf = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 10)}`;

/** 篇章按新建时间倒序（最近在写的排最前），景点按新建正序，前台再按篇内照片日期排 */
export function listTrips(): Trip[] {
  const rows = getDb().prepare("SELECT * FROM trips ORDER BY created_at DESC").all() as unknown as TripRow[];
  return rows.map((t) => ({ id: t.id, title: t.title, summary: t.summary ?? "" }));
}

export function listSections(): Section[] {
  const rows = getDb()
    .prepare("SELECT * FROM sections ORDER BY trip_id ASC, created_at ASC")
    .all() as unknown as SectionRow[];
  return rows.map((s) => ({
    id: s.id,
    tripId: s.trip_id,
    title: s.title,
    locationId: s.location_id ?? null,
  }));
}

export function getTrip(id: string): TripRow | undefined {
  return getDb().prepare("SELECT * FROM trips WHERE id = ?").get(id) as TripRow | undefined;
}

export function getSection(id: string): SectionRow | undefined {
  return getDb().prepare("SELECT * FROM sections WHERE id = ?").get(id) as SectionRow | undefined;
}

export function createTrip(title: string, summary = ""): string {
  const t = now();
  const id = idOf("trip");
  getDb()
    .prepare("INSERT INTO trips (id, title, summary, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
    .run(id, title, summary || null, t, t);
  return id;
}

/** 只改传上来的字段；空标题在这里挡掉，比让前台顶着一个无名篇章好 */
export function updateTrip(id: string, patch: { title?: string; summary?: string }): void {
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  if (typeof patch.title === "string" && patch.title.trim()) {
    sets.push("title = ?");
    values.push(patch.title.trim().slice(0, 120));
  }
  if (typeof patch.summary === "string") {
    sets.push("summary = ?");
    values.push(patch.summary.trim().slice(0, 1000) || null);
  }
  if (sets.length === 0) return;
  getDb()
    .prepare(`UPDATE trips SET ${sets.join(", ")}, updated_at = ? WHERE id = ?`)
    .run(...values, now(), id);
}

export interface TripDeleteResult {
  removedSections: number;
  /** 解除了归入的照片张数——一张都不会被删，只断指针 */
  detachedMedia: number;
}

/**
 * 删篇章：先把它下面的景点与照片指针清干净，再删篇章本身。
 * 照片、文件、位置一概不动（外键开着，直接删 trips 行会被子表挡住，这里就是把该断的线先断掉）。
 */
export function deleteTrip(id: string): TripDeleteResult {
  const db = getDb();
  const sections = db.prepare("SELECT id FROM sections WHERE trip_id = ?").all(id) as unknown as { id: string }[];
  const detached = db
    .prepare(
      `UPDATE media SET section_id = NULL, trip_id = NULL
        WHERE trip_id = ? OR section_id IN (SELECT id FROM sections WHERE trip_id = ?)`,
    )
    .run(id, id);
  db.prepare("DELETE FROM sections WHERE trip_id = ?").run(id);
  db.prepare("DELETE FROM trips WHERE id = ?").run(id);
  return { removedSections: sections.length, detachedMedia: Number(detached.changes) };
}

/**
 * 这个位置是不是已经归在别的景点名下了（一个位置只能绑一个景点）。
 * 返回那个景点的名字，供接口给出人话提示；建景点和改景点都要过这一关。
 */
export function bindingConflict(locationId: string | null, exceptSectionId?: string): string | null {
  if (!locationId) return null;
  const db = getDb();
  const row = exceptSectionId
    ? db.prepare("SELECT title FROM sections WHERE location_id = ? AND id != ?").get(locationId, exceptSectionId)
    : db.prepare("SELECT title FROM sections WHERE location_id = ?").get(locationId);
  return (row as { title: string } | undefined)?.title ?? null;
}

export function createSection(tripId: string, title: string, locationId: string | null = null): string {
  const t = now();
  const id = idOf("sec");
  getDb()
    .prepare("INSERT INTO sections (id, trip_id, title, location_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(id, tripId, title.trim().slice(0, 120), locationId, t, t);
  return id;
}

/** 改景点：改名、换绑/解绑位置。重复绑定由 bindingConflict 挡在前面 */
export function updateSection(
  id: string,
  patch: { title?: string; locationId?: string | null },
): { ok: true } | { ok: false; error: string } {
  const db = getDb();
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  if (typeof patch.title === "string" && patch.title.trim()) {
    sets.push("title = ?");
    values.push(patch.title.trim().slice(0, 120));
  }
  if (patch.locationId !== undefined) {
    const loc = patch.locationId || null;
    const clash = bindingConflict(loc, id);
    if (clash) {
      return { ok: false, error: `这个位置已经归在「${clash}」下面了，先去那边取消绑定` };
    }
    sets.push("location_id = ?");
    values.push(loc);
  }
  if (sets.length === 0) return { ok: true };
  db.prepare(`UPDATE sections SET ${sets.join(", ")}, updated_at = ? WHERE id = ?`).run(...values, now(), id);
  return { ok: true };
}

/** 删景点：照片退回所属篇章的"未分景点"，不跟着一起消失 */
export function deleteSection(id: string): { backToTrip: number } {
  const db = getDb();
  const section = getSection(id);
  const back = db
    .prepare("UPDATE media SET section_id = NULL, trip_id = ? WHERE section_id = ?")
    .run(section?.trip_id ?? null, id);
  db.prepare("DELETE FROM sections WHERE id = ?").run(id);
  return { backToTrip: Number(back.changes) };
}

/**
 * 手工把一张照片归入篇章/景点。
 * 选了景点就不再写 trip_id（篇章由景点推出，两处都存迟早对不上）；
 * 只选景点不选篇章这种请求不接受——以景点所属的篇章为准。
 */
export function assignAlbum(
  mediaId: string,
  tripId: string | null,
  sectionId: string | null,
): { ok: true } | { ok: false; error: string } {
  if (sectionId) {
    const section = getSection(sectionId);
    if (!section) return { ok: false, error: "景点不存在" };
    getDb().prepare("UPDATE media SET section_id = ?, trip_id = NULL WHERE id = ?").run(sectionId, mediaId);
    return { ok: true };
  }
  if (tripId) {
    if (!getTrip(tripId)) return { ok: false, error: "篇章不存在" };
    getDb().prepare("UPDATE media SET section_id = NULL, trip_id = ? WHERE id = ?").run(tripId, mediaId);
    return { ok: true };
  }
  getDb().prepare("UPDATE media SET section_id = NULL, trip_id = NULL WHERE id = ?").run(mediaId);
  return { ok: true };
}

export interface GroupIndex {
  /** 景点 → 所属篇章 */
  tripOfSection: Map<string, string>;
  /** 绑了位置自动归入用的：位置 → 景点 */
  sectionOfLocation: Map<string, string>;
}

/** 一次读全部景点建好索引，给一批媒体复用（别每张照片查一次库） */
export function groupIndex(): GroupIndex {
  const tripOfSection = new Map<string, string>();
  const sectionOfLocation = new Map<string, string>();
  for (const s of listSections()) {
    tripOfSection.set(s.id, s.tripId);
    if (s.locationId) sectionOfLocation.set(s.locationId, s.id);
  }
  return { tripOfSection, sectionOfLocation };
}

export interface Group {
  tripId: string | null;
  sectionId: string | null;
}

/**
 * 一张照片属于哪个篇章/景点，四条规则按优先级：
 *  1. 手工归过景点 → 用它，篇章由景点推出
 *  2. 只手工归过篇章 → 归这个篇章，不分景点
 *  3. 它所在的位置被某个景点绑了 → 自动进那个景点（改了位置自动跟着挪）
 *  4. 都没有 → 不属于任何篇章，只在地图和时间线里出现
 *
 * 读的时候算、不写回库，所以绑定关系改了不用重跑历史数据，照片也不会被静默搬走。
 */
export function resolveGroup(
  row: { section_id: string | null; trip_id: string | null; location_id: string | null },
  idx: GroupIndex,
): Group {
  if (row.section_id) {
    const tripId = idx.tripOfSection.get(row.section_id);
    if (tripId) return { tripId, sectionId: row.section_id };
  }
  if (row.trip_id) return { tripId: row.trip_id, sectionId: null };
  const auto = row.location_id ? idx.sectionOfLocation.get(row.location_id) : undefined;
  if (auto) return { tripId: idx.tripOfSection.get(auto) ?? null, sectionId: auto };
  return { tripId: null, sectionId: null };
}

/**
 * 篇章对外能看见什么：公开照片数、封面（派生文件相对路径）、前几条标题。
 *
 * 归属按 resolveGroup 的同一套规则算（直接归篇章 / 归篇章下的景点 / 景点绑的位置自动归组），
 * 私密照片一律不算数——分享出去的页面不该露出私密作品。
 */
export interface TripPublicInfo {
  count: number;
  coverPath: string | null;
  titles: string[];
  /** 篇内最新一张的拍摄（或入库）时间，epoch ms；没有作品时 null。给 sitemap 的 lastmod 用 */
  lastAt: number | null;
}

export function tripPublicInfo(tripId: string): TripPublicInfo {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT m.id, m.title, COALESCE(m.taken_at, m.created_at) AS at FROM media m
        WHERE m.visibility != 'private' AND m.status IN ('ready','pending')
          AND (
            m.trip_id = ?
            OR m.section_id IN (SELECT id FROM sections WHERE trip_id = ?)
            OR m.location_id IN (SELECT location_id FROM sections WHERE trip_id = ? AND location_id IS NOT NULL)
          )
        ORDER BY COALESCE(m.taken_at, m.created_at) ASC, m.created_at ASC`,
    )
    .all(tripId, tripId, tripId) as { id: string; title: string | null; at: number | null }[];

  let coverPath: string | null = null;
  for (const row of rows) {
    const f = db
      .prepare(
        // 这一份只喂 og:image：优先 600 宽的 thumb/poster，不要 1600 的 large。
        // 爬虫抓的是每张分享页，几百 KB 与几十 KB 的差值会直接变成你的出站带宽，
        // 而 Twitter 的 summary_large_image 只要 ≥300×157 就够；正式的 1200×630 OG 图另计。
        `SELECT path FROM media_files
          WHERE media_id = ? AND variant IN ('thumb','poster','large')
          ORDER BY CASE variant WHEN 'thumb' THEN 0 WHEN 'poster' THEN 1 ELSE 2 END
          LIMIT 1`,
      )
      .get(row.id) as { path: string } | undefined;
    if (f?.path) {
      coverPath = f.path;
      break;
    }
  }

  return {
    count: rows.length,
    coverPath,
    titles: rows.map((r) => r.title ?? "").filter(Boolean).slice(0, 5),
    // 行是按时间升序排的，最后一条就是最新的；没作品时给 null
    lastAt: rows.length ? rows[rows.length - 1].at : null,
  };
}
