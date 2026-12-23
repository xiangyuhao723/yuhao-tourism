import placesJson from "@/data/places.json";
import type { Location, Place, SearchHit } from "./types";

export const places = placesJson.places as Place[];

/** 地点搜索：先搜自己拍过的位置，再搜内置地名表 */
export function searchPlaces(query: string, ownLocations: Location[] = []): SearchHit[] {
  const q = query.trim();
  if (!q) return [];
  const lower = q.toLowerCase();
  const hits: SearchHit[] = [];

  for (const l of ownLocations) {
    if (l.name.toLowerCase().includes(lower)) {
      hits.push({
        kind: "location",
        label: l.name,
        sublabel: `${l.country || ""} · 你在这里有 ${l.mediaCount} 个作品`,
        lat: l.lat,
        lng: l.lng,
        locationId: l.id,
      });
    }
  }

  for (const p of places) {
    const names = [p.name, ...p.aliases];
    if (!names.some((n) => n.toLowerCase().includes(lower))) continue;
    const own = ownLocations.find((l) => l.name === p.of);
    hits.push({
      kind: "place",
      label: p.name,
      sublabel: own ? `${p.country} · 你在这里拍过` : `${p.country} · 这里还没有你的照片`,
      lat: p.lat,
      lng: p.lng,
      locationId: own?.id,
    });
  }

  return hits.slice(0, 8);
}

export function formatDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, "0")}.${String(
    d.getUTCDate(),
  ).padStart(2, "0")}`;
}

export function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}
