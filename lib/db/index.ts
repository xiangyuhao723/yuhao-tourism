import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * 数据目录。生产环境指向持久化卷（/data），本地开发落在 data/runtime（不进 git）。
 */
export const DATA_DIR = process.env.DATA_DIR ?? path.join(process.cwd(), "data", "runtime");
export const MEDIA_DIR = path.join(DATA_DIR, "media");

let db: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (db) return db;
  mkdirSync(DATA_DIR, { recursive: true });
  db = new DatabaseSync(path.join(DATA_DIR, "app.db"));
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA busy_timeout = 5000");
  migrate(db);
  return db;
}

/**
 * 迁移执行器：按文件名顺序执行 lib/db/migrations 下的 .sql。
 * 规则：迁移只做增量——加表、加列、加索引，永不 DROP 或重命名已有列。
 * 每个迁移在 migrations 表里记一行，已执行的不会重跑。
 */
function migrate(conn: DatabaseSync) {
  conn.exec(
    `CREATE TABLE IF NOT EXISTS migrations (
       name TEXT PRIMARY KEY,
       applied_at INTEGER NOT NULL
     )`,
  );
  const dir = path.join(process.cwd(), "lib", "db", "migrations");
  const applied = new Set(
    conn.prepare("SELECT name FROM migrations").all().map((r) => (r as { name: string }).name),
  );
  const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = readFileSync(path.join(dir, file), "utf8");
    conn.exec("BEGIN");
    try {
      conn.exec(sql);
      conn.prepare("INSERT INTO migrations (name, applied_at) VALUES (?, ?)").run(file, Date.now());
      conn.exec("COMMIT");
    } catch (err) {
      conn.exec("ROLLBACK");
      throw new Error(`迁移失败 ${file}: ${(err as Error).message}`);
    }
  }
}

export function now(): number {
  return Date.now();
}
