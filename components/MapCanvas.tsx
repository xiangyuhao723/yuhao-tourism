"use client";

import { useEffect, useRef } from "react";
import maplibregl, { type GeoJSONSource, type Map as MlMap } from "maplibre-gl";
import { BASE_STYLE, DETAIL_LAYERS, OSM_SOURCE } from "@/lib/mapstyle";
import type { Location } from "@/lib/types";

export interface JumpTarget {
  lat: number;
  lng: number;
  zoom?: number;
  nonce: number;
}

/** 聚合散开、换成封面图钉的缩放级别（docs/02 §3.3） */
const PIN_ZOOM = 6;

function pointsGeoJSON(locations: Location[]) {
  return {
    type: "FeatureCollection" as const,
    features: locations.map((l) => ({
      type: "Feature" as const,
      properties: { id: l.id, name: l.name, mediaCount: l.mediaCount },
      geometry: { type: "Point" as const, coordinates: [l.lng, l.lat] },
    })),
  };
}

/** 只有 id / 封面 / 数量变了才重建图钉 */
function pinsSignature(locations: Location[]): string {
  return locations.map((l) => `${l.id}:${l.coverPath ?? ""}:${l.mediaCount}:${l.name}`).join("|");
}

function buildPin(loc: Location, onPick: (loc: Location) => void): HTMLElement {
  const el = document.createElement("button");
  el.type = "button";
  el.className = loc.coverPath ? "pin pin-cover" : "pin pin-dot";
  el.setAttribute("aria-label", `${loc.name}，${loc.mediaCount} 个作品`);
  el.dataset.name = loc.name;
  el.dataset.count = String(loc.mediaCount);

  if (loc.coverPath) {
    const img = document.createElement("img");
    img.className = "pin-img";
    img.src = `/api/file/${loc.coverPath}`;
    img.alt = "";
    img.loading = "lazy";
    // 图挂了（文件被移走、还没生成）退回色点，不留一个破框
    img.onerror = () => {
      el.classList.remove("pin-cover");
      el.classList.add("pin-dot");
      img.remove();
    };
    el.appendChild(img);
  }
  if (loc.mediaCount > 1) {
    const badge = document.createElement("span");
    badge.className = "pin-badge";
    badge.textContent = String(loc.mediaCount);
    el.appendChild(badge);
  }
  el.addEventListener("click", (e) => {
    e.stopPropagation();
    onPick(loc);
  });
  return el;
}

export default function MapCanvas({
  locations,
  onSelectLocation,
  jump,
}: {
  locations: Location[];
  onSelectLocation: (loc: Location) => void;
  jump: JumpTarget | null;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const sourceRef = useRef<GeoJSONSource | null>(null);
  const pinsRef = useRef<Map<string, maplibregl.Marker>>(new Map());
  const pinsSigRef = useRef("");
  const pinsShownRef = useRef(false);
  const onSelectRef = useRef(onSelectLocation);
  onSelectRef.current = onSelectLocation;
  const locationsRef = useRef(locations);
  locationsRef.current = locations;

  /** z6 起把圆点换成封面图钉（DOM marker：圆形裁切、角标、悬停标签都是 CSS 的事） */
  function syncPins() {
    const map = mapRef.current;
    if (!map) return;
    const shouldShow = map.getZoom() >= PIN_ZOOM;
    const sig = pinsSignature(locationsRef.current);

    if (!shouldShow) {
      if (pinsShownRef.current) {
        for (const m of pinsRef.current.values()) m.remove();
        pinsRef.current.clear();
        pinsShownRef.current = false;
      }
      return;
    }
    if (pinsShownRef.current && sig === pinsSigRef.current) return;

    for (const m of pinsRef.current.values()) m.remove();
    pinsRef.current.clear();
    for (const loc of locationsRef.current) {
      const marker = new maplibregl.Marker({ element: buildPin(loc, onSelectRef.current), anchor: "center" })
        .setLngLat([loc.lng, loc.lat])
        .addTo(map);
      pinsRef.current.set(loc.id, marker);
    }
    pinsShownRef.current = true;
    pinsSigRef.current = sig;
  }

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: BASE_STYLE,
      center: [104, 34],
      zoom: 1.6,
      minZoom: 0.6,
      maxZoom: 16,
      attributionControl: false,
      dragRotate: false,
      pitchWithRotate: false,
      maxPitch: 0,
    });
    mapRef.current = map;

    map.on("load", () => {
      map.addSource("countries-110", {
        type: "geojson",
        data: "/map/ne_110m_admin_0_countries.geojson",
      });
      map.addSource("countries-50", {
        type: "geojson",
        data: "/map/ne_50m_admin_0_countries.geojson",
      });

      const countryLayers = (id: string, source: string) => {
        map.addLayer({ id: `${id}-fill`, type: "fill", source, paint: { "fill-color": "#16202c" } });
        map.addLayer({
          id: `${id}-line`,
          type: "line",
          source,
          paint: { "line-color": "#2c4055", "line-width": 0.6 },
        });
      };
      countryLayers("c110", "countries-110");
      countryLayers("c50", "countries-50");

      // 低 zoom 用 110m 省流量，高 zoom 用 50m 出细节
      const setDetail = () => {
        const detailed = map.getZoom() >= 4;
        map.setLayoutProperty("c110-fill", "visibility", detailed ? "none" : "visible");
        map.setLayoutProperty("c110-line", "visibility", detailed ? "none" : "visible");
        map.setLayoutProperty("c50-fill", "visibility", detailed ? "visible" : "none");
        map.setLayoutProperty("c50-line", "visibility", detailed ? "visible" : "none");
      };
      setDetail();
      map.on("zoom", setDetail);

      // 精细层：OSM 矢量瓦片提供区划/水系/路网/建筑，画在我们的世界轮廓之上、照片光点之下
      map.addSource("osm", OSM_SOURCE);
      for (const layer of DETAIL_LAYERS) map.addLayer(layer);

      map.addSource("points", {
        type: "geojson",
        data: pointsGeoJSON(locationsRef.current),
        cluster: true,
        clusterRadius: 50,
        clusterMaxZoom: 5,
        clusterProperties: { mediaCount: ["+", ["get", "mediaCount"]] },
      });
      sourceRef.current = map.getSource("points") as GeoJSONSource;

      // 光晕：密度越高越大越亮
      map.addLayer({
        id: "cluster-glow",
        type: "circle",
        source: "points",
        filter: ["has", "point_count"],
        paint: {
          "circle-color": "#ffb45c",
          "circle-radius": [
            "interpolate", ["linear"], ["get", "mediaCount"],
            1, 8, 5, 15, 15, 24, 40, 33, 90, 42,
          ],
          "circle-opacity": [
            "interpolate", ["linear"], ["get", "mediaCount"],
            1, 0.16, 20, 0.32, 90, 0.5,
          ],
          "circle-blur": 0.55,
        },
      });
      map.addLayer({
        id: "cluster-core",
        type: "circle",
        source: "points",
        filter: ["has", "point_count"],
        paint: { "circle-color": "#ffdfa8", "circle-radius": 4.5, "circle-opacity": 0.95 },
      });
      map.addLayer({
        id: "cluster-count",
        type: "symbol",
        source: "points",
        filter: ["has", "point_count"],
        layout: {
          "text-field": ["get", "mediaCount"],
          "text-font": ["Open Sans Regular"],
          "text-size": 10,
          "text-allow-overlap": true,
        },
        paint: { "text-color": "#0b1220" },
      });

      // 散开的单点：z6 以下还是色点，z6 起由封面图钉接手
      map.addLayer({
        id: "point",
        type: "circle",
        source: "points",
        filter: ["!", ["has", "point_count"]],
        maxzoom: PIN_ZOOM,
        paint: {
          "circle-color": "#ffdfa8",
          "circle-radius": 5,
          "circle-stroke-color": "#0b1220",
          "circle-stroke-width": 1.2,
        },
      });
      map.addLayer({
        id: "point-count",
        type: "symbol",
        source: "points",
        filter: ["!", ["has", "point_count"]],
        maxzoom: PIN_ZOOM,
        layout: {
          "text-field": ["get", "mediaCount"],
          "text-font": ["Open Sans Regular"],
          "text-size": 10,
          "text-offset": [0, 1.6],
          "text-allow-overlap": true,
        },
        paint: { "text-color": "#e8eef7" },
      });

      map.on("click", "point", (e) => {
        const id = e.features?.[0]?.properties?.id;
        const loc = locationsRef.current.find((l) => l.id === id);
        if (loc) onSelectRef.current(loc);
      });

      map.on("click", (e) => {
        const feats = map.queryRenderedFeatures(e.point, { layers: ["cluster-glow", "cluster-core"] });
        const f = feats[0];
        if (!f) return;
        const coords = (f.geometry as GeoJSON.Point).coordinates as [number, number];
        map.easeTo({ center: coords, zoom: Math.min(map.getZoom() + 2, map.getMaxZoom()), duration: 500 });
      });

      for (const layer of ["point", "cluster-glow", "cluster-core"]) {
        map.on("mouseenter", layer, () => (map.getCanvas().style.cursor = "pointer"));
        map.on("mouseleave", layer, () => (map.getCanvas().style.cursor = ""));
      }

      // 缩放停了再决定要不要上图钉（放大过程中不必反复建）
      map.on("moveend", () => syncPins());
      syncPins();
    });

    return () => {
      for (const m of pinsRef.current.values()) m.remove();
      pinsRef.current.clear();
      pinsShownRef.current = false;
      map.remove();
      mapRef.current = null;
      sourceRef.current = null;
    };
  }, []);

  // 数据变了刷新地图上的点与图钉
  useEffect(() => {
    sourceRef.current?.setData(pointsGeoJSON(locations));
    syncPins();
  }, [locations]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !jump) return;
    map.flyTo({
      center: [jump.lng, jump.lat],
      zoom: jump.zoom ?? Math.max(map.getZoom(), 5),
      duration: 1200,
    });
  }, [jump]);

  return <div ref={containerRef} className="map-canvas" />;
}
