import type { LayerSpecification, StyleSpecification, VectorSourceSpecification } from "maplibre-gl";
import type { ThemeId } from "./themes";

/** 表达式结构由 MapLibre 自己在运行时校验，这里不重复建模 */
/* eslint-disable @typescript-eslint/no-explicit-any */
type Expr = any;

/**
 * 底图的配色。几何借 OpenFreeMap 的矢量瓦片，颜色全部按主题重画。
 *
 * 一套配色一张底图：琥珀夜是原来的深色；青瓷/暮山/靛蓝在深色底上各换了个色相；
 * 纸白是整套浅色底图（浅米陆、淡蓝海、浅路网、深字）。
 * 换主题时 MapCanvas 换掉整套样式（setStyle），图层 id 不变，
 * 光点/图钉照旧画在底图之上。
 */
export interface MapPalette {
  /** 海（没画陆地的空白处） */
  sea: string;
  /** 国界填充 = 大陆 */
  land: string;
  landLine: string;

  /** 面：自然与用地 */
  wood: string;
  grass: string;
  cropland: string;
  sand: string;
  landcoverOther: string;
  residential: string;
  commercial: string;
  industrial: string;
  retail: string;
  school: string;
  hospital: string;
  landuseOther: string;
  park: string;
  water: string;
  waterLine: string;

  /** 线：边界、铁路、道路 */
  boundaryProvince: string;
  boundaryCity: string;
  boundaryDistrict: string;
  rail: string;
  roadMotor: string;
  roadPrimary: string;
  roadTertiary: string;
  roadMinor: string;
  roadPath: string;

  /** 面：建筑 */
  building: string;
  buildingOutline: string;

  /** 文字 */
  textCity: string;
  textLocal: string;
  textWater: string;
  textRoad: string;
  textHalo: string;
}

/** 琥珀夜：原来的深色底图，一个像素都不动 */
const DARK: MapPalette = {
  sea: "#080d14",
  land: "#16202c",
  landLine: "#2c4055",

  wood: "#13201a",
  grass: "#15211c",
  cropland: "#18211a",
  sand: "#1d1f22",
  landcoverOther: "#161e26",
  residential: "#1a2231",
  commercial: "#221d2b",
  industrial: "#1e2129",
  retail: "#221d2b",
  school: "#1c2331",
  hospital: "#241d24",
  landuseOther: "#1b2230",
  park: "#14261c",
  water: "#0c1c28",
  waterLine: "#1d3c50",

  boundaryProvince: "#4a6b8c",
  boundaryCity: "#3b5876",
  boundaryDistrict: "#2f4a63",
  rail: "#46586e",
  roadMotor: "#7c94ad",
  roadPrimary: "#66809a",
  roadTertiary: "#52697f",
  roadMinor: "#44586c",
  roadPath: "#3b4d60",

  building: "#28313f",
  buildingOutline: "#3a4657",

  textCity: "#b9cbdd",
  textLocal: "#93a7bb",
  textWater: "#5f88a3",
  textRoad: "#8496a9",
  textHalo: "#080d14",
};

/** 纸白：一整套浅色底图。陆是浅米，海是淡蓝，路网浅、字深 */
const LIGHT: MapPalette = {
  sea: "#c9d8e6",
  land: "#f2eee6",
  landLine: "#d5cdbc",

  wood: "#d5e3cd",
  grass: "#dfe9d6",
  cropland: "#e9e6d3",
  sand: "#f0e7d5",
  landcoverOther: "#e7e3d8",
  residential: "#ece8de",
  commercial: "#eae2ec",
  industrial: "#e7e5df",
  retail: "#eae2ec",
  school: "#e6e9e1",
  hospital: "#f1e3e3",
  landuseOther: "#eae7de",
  park: "#dce9d2",
  water: "#c2d3e3",
  waterLine: "#a3bdd2",

  boundaryProvince: "#93a3b6",
  boundaryCity: "#adb9c6",
  boundaryDistrict: "#c2cad3",
  rail: "#b3ada1",
  roadMotor: "#d8b98a",
  roadPrimary: "#dcc9a8",
  roadTertiary: "#d0c9b6",
  roadMinor: "#c6c1b6",
  roadPath: "#bcb8ae",

  building: "#e3ddd2",
  buildingOutline: "#d2cabb",

  textCity: "#3d3a33",
  textLocal: "#6d6a60",
  textWater: "#5f83a4",
  textRoad: "#7f7c72",
  textHalo: "#f4f1ea",
};

// ---- 色相挪移：深色三套底图只在深色底上换个色相，省得一套一套手调 ----

function hexToHsl(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const r = parseInt(h.slice(0, 2), 16) / 255;
  const g = parseInt(h.slice(2, 4), 16) / 255;
  const b = parseInt(h.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let hue: number;
  if (max === r) hue = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) hue = ((b - r) / d + 2) / 6;
  else hue = ((r - g) / d + 4) / 6;
  return [hue * 360, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  let rgb: [number, number, number];
  if (hue < 60) rgb = [c, x, 0];
  else if (hue < 120) rgb = [x, c, 0];
  else if (hue < 180) rgb = [0, c, x];
  else if (hue < 240) rgb = [0, x, c];
  else if (hue < 300) rgb = [x, 0, c];
  else rgb = [c, 0, x];
  const hex = rgb.map((v) => Math.round((v + m) * 255).toString(16).padStart(2, "0"));
  return `#${hex.join("")}`;
}

/** 把一整套颜色转个色相（青瓷偏绿、暮山偏紫、靛蓝偏蓝），深浅和饱和度按系数带一点 */
function shift(base: MapPalette, hueDeg: number, satMul: number, lightMul: number): MapPalette {
  const out = {} as Record<keyof MapPalette, string>;
  for (const [key, value] of Object.entries(base)) {
    const [h, s, l] = hexToHsl(value);
    out[key as keyof MapPalette] = hslToHex(h + hueDeg, Math.min(1, s * satMul), Math.min(1, l * lightMul));
  }
  return out as MapPalette;
}

/** 主题 → 底图配色 */
export const PALETTES: Record<ThemeId, MapPalette> = {
  "amber-night": DARK,
  paper: LIGHT,
  // 蓝黑底转绿（青瓷）
  celadon: {
    ...shift(DARK, -34, 1.15, 0.98),
    sea: "#0a1310",
    land: "#17271f",
    landLine: "#2a5143",
    textHalo: "#0a1310",
  },
  // 蓝黑底转紫（暮山）
  dusk: {
    ...shift(DARK, 26, 1.12, 0.99),
    sea: "#120d19",
    land: "#231b2f",
    landLine: "#453458",
    textHalo: "#120d19",
  },
  // 蓝黑底转靛（靛蓝）
  indigo: {
    ...shift(DARK, -10, 1.18, 0.98),
    sea: "#080e1c",
    land: "#17203a",
    landLine: "#2e4068",
    textHalo: "#080e1c",
  },
};

export function paletteFor(theme: ThemeId): MapPalette {
  return PALETTES[theme] ?? DARK;
}

/**
 * 瓦片与字形必须给**绝对地址**。
 *
 * maplibre 是在 Web Worker 里发这些请求的，Worker 里没有基准地址，
 * 相对路径会直接抛 "Failed to construct 'Request'"，结果就是底图一片空白。
 * （不能用 new URL() 转，它会把 {z} 里的花括号百分号编码掉，模板就废了。）
 */
function abs(path: string): string {
  return typeof window === "undefined" ? path : window.location.origin + path;
}

// ---- 样式拼装 ----

/** 极简底图样式：不接任何瓦片服务，世界轮廓用本地 GeoJSON */
export function baseStyle(p: MapPalette): StyleSpecification {
  return {
    version: 8,
    // 数字标签用的字体，自托管一份，底图与文字都不依赖外部服务
    glyphs: abs("/font/{fontstack}/{range}.pbf"),
    sources: {},
    layers: [{ id: "bg", type: "background", paint: { "background-color": p.sea } }],
  };
}

/** 后台选点小地图用的世界轮廓 */
export function countryStyle(p: MapPalette) {
  return [
    { id: "country-fill", type: "fill", source: "countries", paint: { "fill-color": p.land } },
    {
      id: "country-line",
      type: "line",
      source: "countries",
      paint: { "line-color": p.landLine, "line-width": 0.6 },
    },
  ] as const;
}

/**
 * 精细层：OpenStreetMap 矢量瓦片（OpenFreeMap 托管，免 key 免登录，可自托管替换）。
 *
 * 只借它的**几何**（省市区边界、水系、绿地、路网、建筑轮廓），配色仍按主题重画，
 * 所以放大后既精细，又不会和照片光点抢视线。
 * 文字层只标拉丁/拼音名——OpenFreeMap 的字形端点不发中日韩区段，
 * 中文标注要走自托管字形文件或 DOM 标签，见 README「地图精细度」。
 * 瓦片取不到时地图退化成原来的纯色世界轮廓，不会变空白。
 */
export const OSM_TILES = "/tiles/{z}/{x}/{y}.pbf";

/**
 * 瓦片走同域（/tiles），由服务端反代上游并做磁盘缓存。
 * 直接指向 openfreemap 的话：装广告拦截的访客会丢掉全部精细层，
 * 国内访问也慢（一个往返 0.6–3.4 秒）。反代与缓存在 lib/server/tiles.ts。
 */
export const OSM_SOURCE: VectorSourceSpecification = {
  type: "vector",
  tiles: [abs(OSM_TILES)],
  minzoom: 0,
  maxzoom: 14,
};

/** admin_level 在不同版本里可能是数字也可能是字符串，两种都认 */
const adminLevel = (n: number): Expr => ["any", ["==", ["get", "admin_level"], n], ["==", ["get", "admin_level"], String(n)]];

const inClasses = (...vals: string[]): Expr => ["in", ["get", "class"], ["literal", vals]];

/** 文字内容：中文名优先（中日韩由 MapLibre 用系统字体直接画），其次英文名/拉丁名/国际名 */
const prefName: Expr = [
  "coalesce",
  ["get", "name:zh"],
  ["get", "name:en"],
  ["get", "name:latin"],
  ["get", "name_int"],
];

const z = (stops: [number, number]) => stops;

export function detailLayers(p: MapPalette): LayerSpecification[] {
  return [
    // ---- 面：自然与用地 ----
    {
      id: "osm-landcover",
      type: "fill",
      source: "osm",
      "source-layer": "landcover",
      minzoom: 9,
      layout: { visibility: "visible" },
      paint: {
        "fill-color": [
          "match",
          ["get", "class"],
          "wood", p.wood,
          "grass", p.grass,
          "cropland", p.cropland,
          "sand", p.sand,
          p.landcoverOther,
        ],
        "fill-opacity": 0.75,
      },
    },
    {
      id: "osm-landuse",
      type: "fill",
      source: "osm",
      "source-layer": "landuse",
      minzoom: 10,
      paint: {
        "fill-color": [
          "match",
          ["get", "class"],
          "residential", p.residential,
          "commercial", p.commercial,
          "industrial", p.industrial,
          "retail", p.retail,
          "school", p.school,
          "hospital", p.hospital,
          p.landuseOther,
        ],
        "fill-opacity": 0.7,
      },
    },
    {
      id: "osm-park",
      type: "fill",
      source: "osm",
      "source-layer": "park",
      minzoom: 10,
      paint: { "fill-color": p.park, "fill-opacity": 0.6 },
    },
    {
      id: "osm-water",
      type: "fill",
      source: "osm",
      "source-layer": "water",
      paint: { "fill-color": p.water, "fill-opacity": 0.95 },
    },
    {
      id: "osm-water-line",
      type: "line",
      source: "osm",
      "source-layer": "water",
      minzoom: 8,
      paint: { "line-color": p.waterLine, "line-width": 0.5, "line-opacity": 0.7 },
    },
    {
      id: "osm-waterway",
      type: "line",
      source: "osm",
      "source-layer": "waterway",
      minzoom: 9,
      paint: {
        "line-color": p.waterLine,
        "line-width": ["interpolate", ["linear"], ["zoom"], ...z([9, 0.5]), ...z([14, 2.2])],
      },
    },

    // ---- 线：行政区划边界 ----
    {
      id: "osm-boundary-province",
      type: "line",
      source: "osm",
      "source-layer": "boundary",
      minzoom: 4,
      filter: adminLevel(4),
      paint: {
        "line-color": p.boundaryProvince,
        "line-width": ["interpolate", ["linear"], ["zoom"], ...z([4, 0.7]), ...z([10, 1.6])],
        "line-opacity": 0.75,
      },
    },
    {
      id: "osm-boundary-city",
      type: "line",
      source: "osm",
      "source-layer": "boundary",
      minzoom: 7,
      filter: adminLevel(6),
      paint: {
        "line-color": p.boundaryCity,
        "line-width": ["interpolate", ["linear"], ["zoom"], ...z([7, 0.6]), ...z([12, 1.3])],
        "line-opacity": 0.7,
      },
    },
    {
      id: "osm-boundary-district",
      type: "line",
      source: "osm",
      "source-layer": "boundary",
      minzoom: 9.5,
      filter: adminLevel(8),
      paint: {
        "line-color": p.boundaryDistrict,
        "line-width": 0.8,
        "line-dasharray": [2, 1.6],
        "line-opacity": 0.65,
      },
    },

    // ---- 线：铁路 ----
    {
      id: "osm-rail",
      type: "line",
      source: "osm",
      "source-layer": "transportation",
      minzoom: 8,
      filter: inClasses("rail", "light_rail", "subway", "tram", "bus_rail"),
      paint: {
        "line-color": p.rail,
        "line-width": ["interpolate", ["linear"], ["zoom"], ...z([8, 0.6]), ...z([14, 1.6])],
        "line-dasharray": [3, 2],
        "line-opacity": 0.8,
      },
    },

    // ---- 线：道路，按等级分批出现 ----
    {
      id: "osm-road-motor",
      type: "line",
      source: "osm",
      "source-layer": "transportation",
      minzoom: 7,
      filter: inClasses("motorway", "motorway_link", "trunk", "trunk_link"),
      paint: {
        "line-color": p.roadMotor,
        "line-width": ["interpolate", ["linear"], ["zoom"], ...z([7, 1]), ...z([12, 3]), ...z([16, 6])],
        "line-opacity": 0.85,
      },
    },
    {
      id: "osm-road-primary",
      type: "line",
      source: "osm",
      "source-layer": "transportation",
      minzoom: 9,
      filter: inClasses("primary", "primary_link", "secondary", "secondary_link"),
      paint: {
        "line-color": p.roadPrimary,
        "line-width": ["interpolate", ["linear"], ["zoom"], ...z([9, 0.8]), ...z([13, 2.4]), ...z([16, 5])],
        "line-opacity": 0.8,
      },
    },
    {
      id: "osm-road-tertiary",
      type: "line",
      source: "osm",
      "source-layer": "transportation",
      minzoom: 11,
      filter: inClasses("tertiary", "tertiary_link", "unclassified", "residential"),
      paint: {
        "line-color": p.roadTertiary,
        "line-width": ["interpolate", ["linear"], ["zoom"], ...z([11, 0.7]), ...z([15, 2.6])],
        "line-opacity": 0.78,
      },
    },
    {
      id: "osm-road-minor",
      type: "line",
      source: "osm",
      "source-layer": "transportation",
      minzoom: 12.5,
      filter: inClasses("minor", "service", "living_street", "pier"),
      paint: {
        "line-color": p.roadMinor,
        "line-width": ["interpolate", ["linear"], ["zoom"], ...z([12.5, 0.6]), ...z([16, 2])],
        "line-opacity": 0.72,
      },
    },
    {
      id: "osm-road-path",
      type: "line",
      source: "osm",
      "source-layer": "transportation",
      minzoom: 13,
      filter: inClasses("path", "footway", "cycleway", "pedestrian", "steps", "track"),
      paint: {
        "line-color": p.roadPath,
        "line-width": 0.9,
        "line-dasharray": [1.6, 1.4],
        "line-opacity": 0.7,
      },
    },

    // ---- 面：建筑 ----
    {
      id: "osm-building",
      type: "fill",
      source: "osm",
      "source-layer": "building",
      minzoom: 13.5,
      paint: {
        "fill-color": p.building,
        "fill-opacity": ["interpolate", ["linear"], ["zoom"], ...z([13.5, 0.35]), ...z([15, 0.8])],
        "fill-outline-color": p.buildingOutline,
      },
    },

    // ---- 文字：中文优先，拿不到再退拉丁名 ----
    {
      id: "osm-place-city",
      type: "symbol",
      source: "osm",
      "source-layer": "place",
      minzoom: 5,
      maxzoom: 14,
      filter: inClasses("city", "town"),
      layout: {
        "text-field": prefName,
        "text-font": ["Noto Sans Regular"],
        "text-size": ["interpolate", ["linear"], ["zoom"], ...z([5, 10]), ...z([12, 15])],
        "text-max-width": 12,
      },
      paint: {
        "text-color": p.textCity,
        "text-halo-color": p.textHalo,
        "text-halo-width": 1.4,
      },
    },
    {
      id: "osm-place-local",
      type: "symbol",
      source: "osm",
      "source-layer": "place",
      minzoom: 10,
      filter: inClasses("village", "suburb", "neighbourhood", "hamlet"),
      layout: {
        "text-field": prefName,
        "text-font": ["Noto Sans Regular"],
        "text-size": 11,
        "text-max-width": 12,
      },
      paint: {
        "text-color": p.textLocal,
        "text-halo-color": p.textHalo,
        "text-halo-width": 1.2,
      },
    },
    {
      id: "osm-water-name",
      type: "symbol",
      source: "osm",
      "source-layer": "water_name",
      minzoom: 8,
      layout: {
        "text-field": prefName,
        "text-font": ["Noto Sans Regular"],
        "text-size": 11,
        "symbol-placement": "point",
      },
      paint: { "text-color": p.textWater, "text-halo-color": p.textHalo, "text-halo-width": 1.2 },
    },
    {
      // 道路名（街道/马路）：只在够深的层级出现，否则整屏都是字
      // 只标注车行道路：步/骑行道常出现 “WulaofengTunnelConnectingLine” 这类无空格长名
      id: "osm-road-name",
      type: "symbol",
      source: "osm",
      "source-layer": "transportation_name",
      minzoom: 12.5,
      filter: inClasses("motorway", "trunk", "primary", "secondary", "tertiary", "minor", "street", "pedestrian", "link"),
      layout: {
        "text-field": prefName,
        "text-font": ["Noto Sans Regular"],
        "text-size": 10.5,
        "symbol-placement": "line",
        "text-max-angle": 30,
      },
      paint: { "text-color": p.textRoad, "text-halo-color": p.textHalo, "text-halo-width": 1.1 },
    },
  ];
}
