import type { LayerSpecification, StyleSpecification, VectorSourceSpecification } from "maplibre-gl";

/** 表达式结构由 MapLibre 自己在运行时校验，这里不重复建模 */
/* eslint-disable @typescript-eslint/no-explicit-any */
type Expr = any;

/** 极简底图样式：不接任何瓦片服务，世界轮廓用本地 GeoJSON */
export const BASE_STYLE: StyleSpecification = {
  version: 8,
  // 数字标签用的字体，自托管一份，底图与文字都不依赖外部服务
  glyphs: "/font/{fontstack}/{range}.pbf",
  sources: {},
  layers: [{ id: "bg", type: "background", paint: { "background-color": "#080d14" } }],
};

export const COUNTRY_STYLE = [
  { id: "country-fill", type: "fill", source: "countries", paint: { "fill-color": "#16202c" } },
  {
    id: "country-line",
    type: "line",
    source: "countries",
    paint: { "line-color": "#2c4055", "line-width": 0.6 },
  },
] as const;

/**
 * 精细层：OpenStreetMap 矢量瓦片（OpenFreeMap 托管，免 key 免登录，可自托管替换）。
 *
 * 只借它的**几何**（省市区边界、水系、绿地、路网、建筑轮廓），配色仍按我们这套暗色主题重画，
 * 所以放大后既精细，又不会和琥珀色的照片光点抢视线。
 * 文字层只标拉丁/拼音名——OpenFreeMap 的字形端点不发中日韩区段，
 * 中文标注要走自托管字形文件或 DOM 标签，见 README「地图精细度」。
 * 瓦片取不到时地图退化成原来的纯色世界轮廓，不会变空白。
 */
export const OSM_TILES = "https://tiles.openfreemap.org/planet/latest/{z}/{x}/{y}.pbf";

export const OSM_SOURCE: VectorSourceSpecification = {
  type: "vector",
  tiles: [OSM_TILES],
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

export const DETAIL_LAYERS: LayerSpecification[] = [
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
        "wood", "#13201a",
        "grass", "#15211c",
        "cropland", "#18211a",
        "sand", "#1d1f22",
        "#161e26",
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
        "residential", "#1a2231",
        "commercial", "#221d2b",
        "industrial", "#1e2129",
        "retail", "#221d2b",
        "school", "#1c2331",
        "hospital", "#241d24",
        "#1b2230",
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
    paint: { "fill-color": "#14261c", "fill-opacity": 0.6 },
  },
  {
    id: "osm-water",
    type: "fill",
    source: "osm",
    "source-layer": "water",
    paint: { "fill-color": "#0c1c28", "fill-opacity": 0.95 },
  },
  {
    id: "osm-water-line",
    type: "line",
    source: "osm",
    "source-layer": "water",
    minzoom: 8,
    paint: { "line-color": "#1d3c50", "line-width": 0.5, "line-opacity": 0.7 },
  },
  {
    id: "osm-waterway",
    type: "line",
    source: "osm",
    "source-layer": "waterway",
    minzoom: 9,
    paint: {
      "line-color": "#1d3c50",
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
      "line-color": "#4a6b8c",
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
      "line-color": "#3b5876",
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
      "line-color": "#2f4a63",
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
      "line-color": "#46586e",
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
      "line-color": "#7c94ad",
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
      "line-color": "#66809a",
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
      "line-color": "#52697f",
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
      "line-color": "#44586c",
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
      "line-color": "#3b4d60",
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
      "fill-color": "#28313f",
      "fill-opacity": ["interpolate", ["linear"], ["zoom"], ...z([13.5, 0.35]), ...z([15, 0.8])],
      "fill-outline-color": "#3a4657",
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
      "text-color": "#b9cbdd",
      "text-halo-color": "#080d14",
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
      "text-color": "#93a7bb",
      "text-halo-color": "#080d14",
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
    paint: { "text-color": "#5f88a3", "text-halo-color": "#080d14", "text-halo-width": 1.2 },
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
    paint: { "text-color": "#8496a9", "text-halo-color": "#080d14", "text-halo-width": 1.1 },
  },
];
