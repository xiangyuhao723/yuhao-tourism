import type { Media } from "@/lib/types";

/**
 * 媒体画面：真实照片用派生图，mock 数据用确定性渐变 + 山脊剪影生成一张抽象风景。
 */
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function ridge(rand: () => number, baseY: number, peaks: number): string {
  const w = 1200;
  const step = w / (peaks * 2);
  let d = `M0,800 L0,${baseY}`;
  for (let i = 0; i < peaks * 2; i++) {
    const x = step * i;
    const y = baseY + (i % 2 === 0 ? -1 : 1) * (20 + rand() * 90);
    d += ` L${x.toFixed(0)},${y.toFixed(0)}`;
  }
  d += ` L${w},${baseY} L${w},800 Z`;
  return d;
}

export function MediaImage({
  media,
  className,
  showBadge = true,
  variant = "thumb",
}: {
  media: Media;
  className?: string;
  showBadge?: boolean;
  /** thumb = 列表用的 600px；large = 全屏查看用的大图 */
  variant?: "thumb" | "large";
}) {
  const src = variant === "large" ? media.largePath ?? media.thumbPath : media.thumbPath;
  if (src) {
    return (
      <div className={`media-img ${className ?? ""}`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/api/file/${src}`} alt={media.title} />
        {showBadge && media.kind === "video" && media.duration !== null && (
          <span className="media-badge">
            ▶ {Math.floor(media.duration / 60)}:{String(media.duration % 60).padStart(2, "0")}
          </span>
        )}
      </div>
    );
  }

  const rand = mulberry(hash(media.id));
  const h = media.hue;
  const gid = `g-${media.id}`;

  const skyTop = `hsl(${h}, 48%, 26%)`;
  const skyMid = `hsl(${(h + 22) % 360}, 52%, 44%)`;
  const skyLow = `hsl(${(h + 40) % 360}, 58%, 66%)`;
  const sun = `hsl(${(h + 46) % 360}, 88%, 72%)`;
  const far = `hsl(${(h + 200) % 360}, 28%, 34%)`;
  const near = `hsl(${(h + 210) % 360}, 24%, 24%)`;

  const sunX = 220 + rand() * 760;
  const sunY = 120 + rand() * 200;
  const sunR = 40 + rand() * 50;

  const ridgeFar = ridge(rand, 470, 5);
  const ridgeNear = ridge(rand, 600, 4);

  return (
    <div className={`media-img ${className ?? ""}`}>
      <svg viewBox="0 0 1200 800" preserveAspectRatio="xMidYMid slice" role="img" aria-label={media.title}>
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={skyTop} />
            <stop offset="55%" stopColor={skyMid} />
            <stop offset="100%" stopColor={skyLow} />
          </linearGradient>
        </defs>
        <rect width="1200" height="800" fill={`url(#${gid})`} />
        <circle cx={sunX} cy={sunY} r={sunR} fill={sun} opacity="0.9" />
        <path d={ridgeFar} fill={far} opacity="0.85" />
        <path d={ridgeNear} fill={near} />
      </svg>
      {showBadge && media.kind === "video" && media.duration !== null && (
        <span className="media-badge">
          ▶ {Math.floor(media.duration / 60)}:{String(media.duration % 60).padStart(2, "0")}
        </span>
      )}
    </div>
  );
}
