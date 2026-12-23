// 生成 mock 数据：位置 + 媒体。数据只用来把前端跑起来看效果，后端就绪后会被真实数据替换。
// 运行： node scripts/gen-mock.mjs

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const OUT = resolve(process.cwd(), "data/mock");
mkdirSync(OUT, { recursive: true });

// 真实景点坐标（国内为主，少量境外）
const SEEDS = [
  { name: "北京·故宫", lat: 39.9163, lng: 116.3972, n: 14, country: "中国" },
  { name: "北京·颐和园", lat: 39.9999, lng: 116.2755, n: 6, country: "中国" },
  { name: "上海·外滩", lat: 31.2397, lng: 121.4903, n: 11, country: "中国" },
  { name: "上海·豫园", lat: 31.2270, lng: 121.4920, n: 3, country: "中国" },
  { name: "杭州·西湖", lat: 30.2489, lng: 120.1394, n: 9, country: "中国" },
  { name: "苏州·拙政园", lat: 31.3243, lng: 120.6297, n: 4, country: "中国" },
  { name: "西安·兵马俑", lat: 34.3841, lng: 109.2785, n: 7, country: "中国" },
  { name: "成都·宽窄巷子", lat: 30.6690, lng: 104.0570, n: 5, country: "中国" },
  { name: "重庆·洪崖洞", lat: 29.5620, lng: 106.5800, n: 8, country: "中国" },
  { name: "厦门·鼓浪屿", lat: 24.4466, lng: 118.0670, n: 12, country: "中国" },
  { name: "泉州·西街", lat: 24.9130, lng: 118.5850, n: 2, country: "中国" },
  { name: "青岛·栈桥", lat: 36.0611, lng: 120.3111, n: 4, country: "中国" },
  { name: "桂林·阳朔西街", lat: 24.7784, lng: 110.4966, n: 6, country: "中国" },
  { name: "丽江·古城", lat: 26.8721, lng: 100.2299, n: 5, country: "中国" },
  { name: "昆明·翠湖", lat: 24.9990, lng: 102.7070, n: 1, country: "中国" },
  { name: "三亚·亚龙湾", lat: 18.2170, lng: 109.6390, n: 7, country: "中国" },
  { name: "哈尔滨·中央大街", lat: 45.7750, lng: 126.6170, n: 3, country: "中国" },
  { name: "黄山·光明顶", lat: 30.1320, lng: 118.1667, n: 8, country: "中国" },
  { name: "拉萨·布达拉宫", lat: 29.6579, lng: 91.1170, n: 6, country: "中国" },
  { name: "喀纳斯·观鱼台", lat: 48.7000, lng: 87.0300, n: 5, country: "中国" },
  { name: "呼伦贝尔·额尔古纳", lat: 50.2400, lng: 120.1800, n: 2, country: "中国" },
  { name: "敦煌·莫高窟", lat: 40.0428, lng: 94.8090, n: 4, country: "中国" },
  { name: "成都·都江堰", lat: 31.0035, lng: 103.6060, n: 3, country: "中国" },
  { name: "南京·夫子庙", lat: 32.0210, lng: 118.7860, n: 4, country: "中国" },
  { name: "长沙·岳麓山", lat: 28.1830, lng: 112.9320, n: 2, country: "中国" },
  { name: "北京·长城", lat: 40.4319, lng: 116.5704, n: 6, country: "中国" },
  { name: "天津·五大道", lat: 39.1080, lng: 117.1900, n: 1, country: "中国" },
  { name: "东京·浅草寺", lat: 35.7148, lng: 139.7967, n: 5, country: "日本" },
  { name: "京都·伏见稻荷", lat: 34.9671, lng: 135.7727, n: 7, country: "日本" },
  { name: "巴黎·埃菲尔铁塔", lat: 48.8584, lng: 2.2945, n: 3, country: "法国" },
];

// 确定性伪随机，保证每次生成结果一致
let seed = 20260823;
function rnd() {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
}
function pick(arr) {
  return arr[Math.floor(rnd() * arr.length)];
}

const TITLE_A = ["清晨", "午后", "傍晚", "夜色", "雨后", "晴日", "薄雾", "人潮", "远眺", "巷陌", "屋檐", "街角"];
const TITLE_B = ["的光", "的影", "的墙", "的窗", "的人", "的云", "的树", "的水", "的石", "的灯"];
const CAPTIONS = [
  "走过很多次，每次角度都不一样。",
  "当时风很大，站了很久才拍下。",
  "午后光线最好的一段。",
  "人挤到只能举着手机乱拍。",
  "",
  "在这里坐了一个小时，什么也没想。",
];

const locations = [];
const media = [];
let mediaIdx = 0;

for (const s of SEEDS) {
  const locId = `loc_${s.name.replace(/[·]/g, "_")}`;
  const mediaIds = [];
  for (let i = 0; i < s.n; i++) {
    const id = `m${String(mediaIdx++).padStart(3, "0")}`;
    // 在景点附近抖动，模拟同一地点的不同拍摄点
    const jitter = 0.012;
    const lat = s.lat + (rnd() - 0.5) * jitter;
    const lng = s.lng + (rnd() - 0.5) * jitter;
    // 视频占一成左右
    const isVideo = rnd() < 0.1;
    const year = 2023 + Math.floor(rnd() * 4);
    const month = 1 + Math.floor(rnd() * 12);
    const day = 1 + Math.floor(rnd() * 28);
    media.push({
      id,
      kind: isVideo ? "video" : "photo",
      locationId: locId,
      title: `${pick(TITLE_A)}${pick(TITLE_B)}`,
      caption: pick(CAPTIONS),
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      takenAt: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}T${String(Math.floor(rnd() * 24)).padStart(2, "0")}:${String(Math.floor(rnd() * 60)).padStart(2, "0")}:00Z`,
      duration: isVideo ? 12 + Math.floor(rnd() * 180) : null,
      hue: Math.floor(rnd() * 360),
    });
    mediaIds.push(id);
  }
  locations.push({
    id: locId,
    name: s.name,
    country: s.country,
    lat: s.lat,
    lng: s.lng,
    mediaCount: s.n,
    coverMediaId: mediaIds[0],
  });
}

writeFileSync(resolve(OUT, "locations.json"), JSON.stringify(locations, null, 2));
writeFileSync(resolve(OUT, "media.json"), JSON.stringify(media, null, 2));

console.log(`位置 ${locations.length} 个，媒体 ${media.length} 条 → data/mock/`);
