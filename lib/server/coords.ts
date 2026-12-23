/**
 * 坐标系转换：高德返回 GCJ-02（火星坐标），而照片 EXIF 的 GPS 和自绘底图都是 WGS84。
 * 中国境内两者差 300–600 米，不转的话同一个景点会被位置聚合拆成两个位置。
 *
 * 算法是国测局公开的那套加密偏移公式（不联网、确定性、可单测）。
 * 境外坐标原样返回——偏移只在中国境内存在。
 */

const PI = Math.PI;
/** 克拉索夫斯基椭球长半轴 */
const A = 6378245.0;
/** 偏心率平方 */
const EE = 0.00669342162296594323;

/** 是否在中国境外（境外不做偏移） */
export function outOfChina(lat: number, lng: number): boolean {
  return !(lng > 73.66 && lng < 135.05 && lat > 3.86 && lat < 53.55);
}

function transformLat(x: number, y: number): number {
  let ret =
    -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((160.0 * Math.sin((y / 12.0) * PI) + 320 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0;
  return ret;
}

function transformLng(x: number, y: number): number {
  let ret =
    300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0;
  return ret;
}

export interface LatLng {
  lat: number;
  lng: number;
}

/** WGS84 → GCJ-02（高德能直接用的坐标） */
export function wgs84ToGcj02(lng: number, lat: number): LatLng {
  if (outOfChina(lat, lng)) return { lat, lng };
  let dLat = transformLat(lng - 105.0, lat - 35.0);
  let dLng = transformLng(lng - 105.0, lat - 35.0);
  const radLat = (lat / 180.0) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((A * (1 - EE)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180.0) / ((A / sqrtMagic) * Math.cos(radLat) * PI);
  return { lat: lat + dLat, lng: lng + dLng };
}

/**
 * GCJ-02 → WGS84（我们存库的坐标）。
 * 用迭代反解：把当前点当成 WGS84 试算，看偏了多少再回退，直到收敛。
 * 迭代 8 次的残差在 1e-9 度以内（约 0.1 毫米），远小于 GPS 本身的误差。
 */
export function gcj02ToWgs84(lng: number, lat: number): LatLng {
  if (outOfChina(lat, lng)) return { lat, lng };
  let wgsLng = lng;
  let wgsLat = lat;
  for (let i = 0; i < 8; i++) {
    const f = wgs84ToGcj02(wgsLng, wgsLat);
    const dLng = lng - f.lng;
    const dLat = lat - f.lat;
    if (Math.abs(dLng) < 1e-9 && Math.abs(dLat) < 1e-9) break;
    wgsLng += dLng;
    wgsLat += dLat;
  }
  return { lat: wgsLat, lng: wgsLng };
}
