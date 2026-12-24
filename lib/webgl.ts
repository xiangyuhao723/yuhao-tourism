/**
 * 这台设备到底能不能用 WebGL。
 *
 * maplibre 在没有 WebGL 的环境里会在构造时抛错（老机器、禁用了硬件加速的浏览器、
 * 某些嵌入式 WebView）。与其让它抛、整页交给错误边界，不如先探一下，
 * 探不到就换列表模式——数据还是那份数据，只是换个画法。
 */
export function supportsWebGL(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    // 两种都要试：有些实现只给了 webgl（1.0）没给 webgl2
    return !!(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch {
    return false;
  }
}
