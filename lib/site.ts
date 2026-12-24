/**
 * 站点信息。改这里就能改首页标题、关于页、分享卡片里的话。
 * 邮箱和社交链接留空就不显示——宁可少一个入口，也不要留一个假的。
 */
export const SITE = {
  name: "David's Tourism",
  tagline: "地图上的照片",
  description:
    "一个以世界地图为首页的私人旅行相册：走过的地方点亮，放大到城市级别，就能在那里翻到自己拍的照片。",
  author: "David",
  /** 联系邮箱。留空就不显示 */
  email: "",
  /** 社交链接。留空数组就不显示 */
  links: [] as { label: string; url: string }[],
  /** 第一篇旅行的年份，关于页里写着 */
  since: 2024,
};
