// 解一个 MVT 瓦片，看里面有哪些图层、名字字段长什么样（决定中文标注怎么办）
// 用法： node scripts/inspect-mvt.cjs <tile.pbf>
const fs = require("fs");
const mod = require("pbf");
const Pbf = mod.default ?? mod;

const file = process.argv[2];
const buf = fs.readFileSync(file);

const layers = new Pbf(buf).readFields((tag, res, p) => {
  if (tag === 3) {
    const l = {};
    p.readMessage(readLayer, l);
    res.push(l);
  }
}, []);

function readLayer(tag, l, p) {
  if (l.name === undefined) { l.name = ""; l.keys = []; l.values = []; l.features = 0; }
  if (tag === 1) l.name = p.readString();
  else if (tag === 3) l.keys.push(p.readString());
  else if (tag === 4) l.values.push(p.readMessage(readValue, {}));
  else if (tag === 2) l.features++;
}

function readValue(tag, v, p) {
  if (tag === 1) v.string = p.readString();
  else if (tag === 2) v.float = p.readFloat();
  else if (tag === 3) v.double = p.readDouble();
  else if (tag === 4 || tag === 5 || tag === 6) v.num = p.readVarint();
  else if (tag === 7) v.bool = !!p.readBoolean();
  return v;
}

console.log(`\n${file} → ${layers.length} 个图层`);
for (const l of layers) {
  console.log(`  ${l.name.padEnd(20)} features=${String(l.features).padStart(5)}  keys=[${l.keys.slice(0, 14).join(", ")}]`);
}

for (const l of layers) {
  if (!l.keys.includes("name")) continue;
  const cjk = l.values.filter((v) => v.string && /[一-鿿]/.test(v.string)).map((v) => v.string);
  console.log(`\n  「${l.name}」`);
  console.log(`    有 name=${l.keys.includes("name")} · name:en=${l.keys.includes("name:en")} · name:latin=${l.keys.includes("name:latin")} · name:zh=${l.keys.includes("name:zh")}`);
  console.log(`    中文值样例: ${cjk.slice(0, 10).join(" / ") || "（无）"}`);
}
