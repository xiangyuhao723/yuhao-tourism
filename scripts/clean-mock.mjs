// 清掉 mock 数据——就是 data/mock/*.json 灌进数据库的那批占位内容。
// 真上传的数据（id 形如 m_<uuid>）一条不动。
// 用法：
//   node scripts/clean-mock.mjs --dry   只看会删什么
//   node scripts/clean-mock.mjs          真删
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import path from "node:path";

const DATA_DIR = process.env.DATA_DIR ?? path.join(process.cwd(), "data", "runtime");
const dry = process.argv.includes("--dry");

const db = new DatabaseSync(path.join(DATA_DIR, "app.db"));
db.exec("PRAGMA foreign_keys = ON");

// 以 mock 的 json 为准，而不是靠 id 前缀猜——真实上传的 id 也是 m_ 开头的
const mockLocations = JSON.parse(readFileSync(path.join(process.cwd(), "data/mock/locations.json"), "utf8"));
const mockMedia = JSON.parse(readFileSync(path.join(process.cwd(), "data/mock/media.json"), "utf8"));

db.exec("CREATE TEMP TABLE mock_media(id TEXT PRIMARY KEY)");
db.exec("CREATE TEMP TABLE mock_locations(id TEXT PRIMARY KEY)");
const insM = db.prepare("INSERT OR IGNORE INTO mock_media(id) VALUES (?)");
for (const m of mockMedia) insM.run(m.id);
const insL = db.prepare("INSERT OR IGNORE INTO mock_locations(id) VALUES (?)");
for (const l of mockLocations) insL.run(l.id);

const count = (sql) => db.prepare(sql).get().c;

const before = {
  media: count("SELECT COUNT(*) c FROM media"),
  locations: count("SELECT COUNT(*) c FROM locations"),
  files: count("SELECT COUNT(*) c FROM media_files"),
};

const mockMediaLeft = count("SELECT COUNT(*) c FROM media WHERE id IN (SELECT id FROM mock_media)");
const mockFilesLeft = count("SELECT COUNT(*) c FROM media_files WHERE media_id IN (SELECT id FROM mock_media)");
const emptyLocations = count(
  // 删完 mock 媒体后会变空的位置：剩下的媒体全是 mock
  `SELECT COUNT(*) c FROM locations l WHERE NOT EXISTS (
     SELECT 1 FROM media m WHERE m.location_id = l.id AND m.id NOT IN (SELECT id FROM mock_media))`,
);
const keepLocations = db
  .prepare(
    "SELECT l.name, l.id, (SELECT COUNT(*) FROM media m WHERE m.location_id = l.id) c FROM locations l WHERE EXISTS (SELECT 1 FROM media m WHERE m.location_id = l.id) ORDER BY c DESC",
  )
  .all();

console.log(`清理前：媒体 ${before.media} / 位置 ${before.locations} / 派生文件 ${before.files}`);
console.log(`待删：mock 媒体 ${mockMediaLeft}、它们的派生文件 ${mockFilesLeft}、删完后变空的位置 ${emptyLocations}`);
console.log(`保留的位置（${keepLocations.length}）：`);
for (const l of keepLocations) console.log(`  ${l.name} (${l.c} 个作品)`);

if (dry) {
  console.log("\n--dry：什么都没动。去掉 --dry 再跑一次。");
  db.close();
  process.exit(0);
}

db.exec("BEGIN");
try {
  // 封面引用先解掉，否则删媒体后留下悬空 id
  db.exec("UPDATE locations SET cover_media_id = NULL WHERE cover_media_id IN (SELECT id FROM mock_media)");
  db.exec("UPDATE trips SET cover_media_id = NULL WHERE cover_media_id IN (SELECT id FROM mock_media)");
  db.exec("DELETE FROM media_files WHERE media_id IN (SELECT id FROM mock_media)");
  db.exec("DELETE FROM media WHERE id IN (SELECT id FROM mock_media)");
  // 变空的位置（mock 位置，或真实位置里已无媒体的）一并清掉
  db.exec("DELETE FROM locations WHERE NOT EXISTS (SELECT 1 FROM media m WHERE m.location_id = locations.id)");
  // 重算每个位置的作品数与封面
  db.exec(`UPDATE locations SET
    media_count = (SELECT COUNT(*) FROM media m WHERE m.location_id = locations.id),
    cover_media_id = (SELECT id FROM media m WHERE m.location_id = locations.id ORDER BY m.sort_order, m.created_at LIMIT 1)`);
  db.exec("COMMIT");
} catch (err) {
  db.exec("ROLLBACK");
  console.error("清理失败，已回滚：", err.message);
  db.close();
  process.exit(1);
}

const after = {
  media: count("SELECT COUNT(*) c FROM media"),
  locations: count("SELECT COUNT(*) c FROM locations"),
  files: count("SELECT COUNT(*) c FROM media_files"),
};
console.log(
  `\n清理后：媒体 ${after.media} / 位置 ${after.locations} / 派生文件 ${after.files}（删了 ${before.media - after.media} 条媒体、${before.locations - after.locations} 个位置）`,
);
console.log("剩下的媒体：");
for (const m of db.prepare("SELECT id, kind, title, location_id FROM media ORDER BY created_at").all()) {
  console.log(`  ${m.id.slice(0, 16)}… ${m.kind} ${m.title || "(无标题)"}`);
}
db.close();
