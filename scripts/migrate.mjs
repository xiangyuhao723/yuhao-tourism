// 只建表/加列，不灌数据。部署时容器启动先跑这个，保证卷里的库是最新的表结构。
// 运行： node scripts/migrate.mjs
//
// 规则：迁移只做增量（加表、加列、加索引），不会 DROP 或重命名已有列，
// 所以重复跑是安全的（已应用的迁移记录在 migrations 表里，会跳过）。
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
let n = 0;
for (const file of readdirSync(migDir).filter((f) => f.endsWith(".sql")).sort()) {
  if (applied.has(file)) continue;
  db.exec(readFileSync(path.join(migDir, file), "utf8"));
  db.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(file, Date.now());
  console.log(`已应用迁移 ${file}`);
  n++;
}
if (n === 0) console.log("表结构已是最新，无需迁移");
db.close();
