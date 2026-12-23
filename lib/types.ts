export type MediaKind = "photo" | "video";

export interface Media {
  id: string;
  kind: MediaKind;
  locationId: string;
  title: string;
  caption: string;
  lat: number;
  lng: number;
  takenAt: string;
  duration: number | null;
  hue: number;
  /** 派生图路径（相对 media 目录），有真实照片时才有 */
  thumbPath?: string | null;
  /** 全屏查看用的大图（长边 1600），相对 media 目录 */
  largePath?: string | null;
  /** 原图字节数，用来显示"查看原图（4.2MB）" */
  originalBytes?: number | null;
  /** 视频封面帧（相对 media 目录） */
  posterPath?: string | null;
  /** 转码后的可播放视频（相对 media 目录） */
  videoPath?: string | null;
  /** 处理状态：pending / ready / failed */
  status?: string;
  /** 是否对外可见；private 的作品不进地图、时间线与牌堆，只在后台可见 */
  visibility?: "public" | "private";
}

export interface Location {
  id: string;
  name: string;
  country: string;
  lat: number;
  lng: number;
  mediaCount: number;
  coverMediaId: string;
  /** 封面缩略图路径（相对 media 目录）；图钉拿它显示圆形封面，没有就退回色点 */
  coverPath?: string | null;
}

export interface Place {
  name: string;
  aliases: string[];
  lat: number;
  lng: number;
  country: string;
  /** 对应自己拍过的位置名，命中则直接打开那叠照片 */
  of?: string;
}

export interface SearchHit {
  kind: "location" | "place";
  label: string;
  sublabel: string;
  lat: number;
  lng: number;
  locationId?: string;
}
