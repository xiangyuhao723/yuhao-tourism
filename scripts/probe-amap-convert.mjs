// 探一下高德官方坐标转换接口的实际行为
import path from "node:path";
for (const f of [".env.local", ".env.development.local"]) {
  try {
    process.loadEnvFile(path.join(process.cwd(), f));
  } catch {}
}
const KEY = process.env.AMAP_KEY;

const probes = [
  { label: "map→gps（输入确实是 GCJ-02）", locations: "116.397470,39.908901", coordsys: "map" },
  { label: "map→gps（西湖 GCJ-02）", locations: "120.144302,30.246255", coordsys: "map" },
];

for (const p of probes) {
  const url = new URL("https://restapi.amap.com/v3/assistant/coordinate/convert");
  url.searchParams.set("key", KEY);
  url.searchParams.set("locations", p.locations);
  url.searchParams.set("coordsys", p.coordsys);
  url.searchParams.set("output", "json");
  const res = await fetch(url);
  console.log(`${p.label}: ${(await res.text()).slice(0, 300)}`);
}
