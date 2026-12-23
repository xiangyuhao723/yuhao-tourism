import { DatabaseSync } from "node:sqlite";

const db = new DatabaseSync("data/runtime/app.db");
console.log("--- jobs ---");
for (const j of db.prepare("SELECT id, type, status, error FROM jobs ORDER BY id").all()) {
  console.log(j.id, j.type, j.status, j.error ?? "");
}
console.log("--- uploaded media ---");
for (const m of db
  .prepare("SELECT id, status, error, lat, lng, taken_at, width, height, exif_json FROM media WHERE id LIKE 'm\\_%' ESCAPE '\\'")
  .all()) {
  console.log(JSON.stringify(m).slice(0, 400));
}
db.close();
