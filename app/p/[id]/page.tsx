import type { Metadata } from "next";
import { notFound } from "next/navigation";
import HomeView from "@/components/HomeView";
import { locationPublicInfo } from "@/lib/server/locations";
import { matchId } from "@/lib/server/ids";
import { siteOrigin } from "@/lib/server/origin";

/**
 * 位置的分享页：/p/<位置 id>
 *
 * 打开就是首页 + 那个位置的牌堆；链接里带位置名、作品数、封面图。
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id: raw } = await params;
  const hit = matchId(raw, locationPublicInfo);
  if (!hit) return { title: "位置 · David's Tourism" };
  const { id, value: loc } = hit;
  const origin = await siteOrigin();
  const desc = `${loc.name} · ${loc.count} 个作品`;
  const image = loc.coverPath ? `${origin}/api/file/${loc.coverPath}` : undefined;
  return {
    title: `${loc.name} · David's Tourism`,
    description: desc,
    openGraph: {
      title: loc.name,
      description: desc,
      url: `${origin}/p/${encodeURIComponent(id)}`,
      images: image ? [{ url: image }] : undefined,
    },
  };
}

export default async function PlacePage({ params }: { params: Promise<{ id: string }> }) {
  const { id: raw } = await params;
  const hit = matchId(raw, locationPublicInfo);
  if (!hit) notFound();
  return <HomeView initialLocationId={hit.id} />;
}
