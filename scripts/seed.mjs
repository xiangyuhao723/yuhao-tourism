// 把 mock 数据灌进数据库，让地图一开始就有内容。
// 运行： npm run seed
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const DATA_DIR = process.env.DATA_DIR ?? path.join(process.cwd(), "data", "runtime");
mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, "app.db"));
db.exec("PRAGMA journal_mode = WAL");

db.exec(`CREATE TABLE IF NOT EXISTS migrations (
  name TEXT PRIMARY KEY,
  applied_at INTEGER NOT NULL
)`);
const applied = new Set(db.prepare("SELECT name FROM migrations").all().map((r) => r.name));
const migDir = path.join(process.cwd(), "lib", "db", "migrations");
for (const file of readdirSync(migDir).filter((f) => f.endsWith(".sql")).sort()) {
  if (applied.has(file)) continue;
  db.exec(readFileSync(path.join(migDir, file), "utf8"));
  db.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(file, Date.now());
}

const locations = JSON.parse(readFileSync(path.join(process.cwd(), "data/mock/locations.json"), "utf8"));
const media = JSON.parse(readFileSync(path.join(process.cwd(), "data/mock/media.json"), "utf8"));

const now = Date.now();
const insertLoc = db.prepare(
  `INSERT INTO locations (id, name, country, lat, lng, radius_km, media_count, cover_media_id, created_at, updated_at)
   VALUES (?, ?, ?, ?, ?, 1.5, ?, ?, ?, ?)`,
);
const insertMedia = db.prepare(
  `INSERT INTO media (id, kind, title, caption, taken_at, lat, lng, location_source, location_id,
     visibility, width, height, taken_year, taken_month, hue, status, created_at, updated_at)
   VALUES (?, ?, ?, ?, ?, ?, ?, 'exif', ?, 'public', 1200, 800, ?, ?, ?, 'ready', ?, ?)`,
);

let addedLoc = 0;
let addedMedia = 0;
const t = now;

for (const l of locations) {
  const exists = db.prepare("SELECT 1 FROM locations WHERE id = ?").get(l.id);
  if (exists) continue;
  insertLoc.run(l.id, l.name, l.country, l.lat, l.lng, l.mediaCount, l.coverMediaId, t, t);
  addedLoc++;
}

for (const m of media) {
  const exists = db.prepare("SELECT 1 FROM media WHERE id = ?").get(m.id);
  if (exists) continue;
  const taken = Date.parse(m.takenAt);
  const d = new Date(taken);
  insertMedia.run(
    m.id,
    m.kind,
    m.title,
    m.caption,
    taken,
    m.lat,
    m.lng,
    m.locationId,
    d.getUTCFullYear(),
    d.getUTCMonth() + 1,
    m.hue,
    t,
    t,
  );
  addedMedia++;
}

console.log(`位置 +${addedLoc}，媒体 +${addedMedia}`);
db.close();
