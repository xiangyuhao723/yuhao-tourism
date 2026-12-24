import type { Metadata } from "next";
import { notFound } from "next/navigation";
import HomeView from "@/components/HomeView";
import { getTrip, tripPublicInfo } from "@/lib/server/albums";
import { matchId } from "@/lib/server/ids";
import { siteOrigin } from "@/lib/server/origin";

/**
 * 篇章的分享页：/t/<篇章 id>
 *
 * 打开就是首页 + 篇章面板停在这一篇；链接里带标题、简介、封面图，
 * 发到微信/微博/X 时会渲染成一张卡片。
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id: raw } = await params;
  const hit = matchId(raw, getTrip);
  if (!hit) return { title: "篇章 · David's Tourism" };
  const { id, value: trip } = hit;
  const info = tripPublicInfo(id);
  const origin = await siteOrigin();
  const desc = trip.summary || `${info.count} 张照片`;
  const image = info.coverPath ? `${origin}/api/file/${info.coverPath}` : undefined;
  return {
    title: `${trip.title} · David's Tourism`,
    description: desc,
    openGraph: {
      title: trip.title,
      description: desc,
      url: `${origin}/t/${encodeURIComponent(id)}`,
      images: image ? [{ url: image }] : undefined,
    },
  };
}

export default async function TripPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: raw } = await params;
  const hit = matchId(raw, getTrip);
  if (!hit) notFound();
  return <HomeView initialTripId={hit.id} />;
}
