// 看高德 regeo 对"鼓浪屿"这几个点到底返回了什么字段，用来定名字规则
// 用法： node scripts/probe-amap-regeo.mjs [关键词]
import path from "node:path";
for (const f of [".env.local", ".env.development.local"]) {
  try {
    process.loadEnvFile(path.join(process.cwd(), f));
  } catch {}
}
const KEY = process.env.AMAP_KEY;
const kw = process.argv[2] ?? "鼓浪屿";

const u = new URL("https://restapi.amap.com/v3/place/text");
u.searchParams.set("key", KEY);
u.searchParams.set("keywords", kw);
u.searchParams.set("offset", "4");
u.searchParams.set("extensions", "base");
const pois = (await (await fetch(u)).json()).pois ?? [];

for (const poi of pois) {
  const r = new URL("https://restapi.amap.com/v3/geocode/regeo");
  r.searchParams.set("key", KEY);
  r.searchParams.set("location", poi.location); // 直接用高德给的 GCJ-02
  const json = await (await fetch(r)).json();
  const c = json.regeocode?.addressComponent ?? {};
  console.log(`\nPOI「${poi.name}」@ ${poi.location}`);
  console.log("  formatted:", JSON.stringify(json.regeocode?.formatted_address));
  console.log("  township :", JSON.stringify(c.township));
  console.log("  neighborhood:", JSON.stringify(c.neighborhood));
  console.log("  building :", JSON.stringify(c.building));
  console.log("  business :", JSON.stringify(c.businessAreas));
}
