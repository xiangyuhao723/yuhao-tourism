"use client";

import { useEffect, useRef } from "react";
import maplibregl, { type Map as MlMap } from "maplibre-gl";
import { BASE_STYLE, COUNTRY_STYLE } from "@/lib/mapstyle";

/**
 * 后台的地图选点组件：点一下地图就定一个坐标。
 * 复用同一份世界轮廓 GeoJSON，和访客端观感一致。
 */
export default function LocationPicker({
  onPick,
}: {
  onPick: (lat: number, lng: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const onPickRef = useRef(onPick);
  onPickRef.current = onPick;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: BASE_STYLE,
      center: [104, 34],
      zoom: 2.2,
      minZoom: 1,
      maxZoom: 10,
      attributionControl: false,
      dragRotate: false,
      maxPitch: 0,
    });
    mapRef.current = map;

    map.on("load", () => {
      map.addSource("countries", {
        type: "geojson",
        data: "/map/ne_110m_admin_0_countries.geojson",
      });
      for (const layer of COUNTRY_STYLE) {
        map.addLayer({ ...layer, source: "countries" } as never);
      }
      map.on("click", (e) => {
        const lat = e.lngLat.lat;
        const lng = e.lngLat.lng;
        markerRef.current?.remove();
        markerRef.current = new maplibregl.Marker({ color: "#ffb45c" })
          .setLngLat([lng, lat])
          .addTo(map);
        onPickRef.current(lat, lng);
      });
    });

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  return <div ref={containerRef} className="picker-map" />;
}
