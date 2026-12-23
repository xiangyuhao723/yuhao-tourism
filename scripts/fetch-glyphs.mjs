#!/usr/bin/env node
// 下载 MapLibre 需要的字形切片（glyph PBF）到 public/font/Noto Sans Regular/。
// 中日韩和假名/谚文由 MapLibre 的 localIdeographFontFamily 用系统字体渲染，不需要切片；
// 这里补的是拉丁扩展（拼音/越南语）、希腊、西里尔、阿拉伯、天城、泰、缅甸/格鲁吉亚等区间。
import { mkdir, writeFile, readdir, unlink } from "node:fs/promises";
import path from "node:path";

const FONT = "Noto Sans Regular";
const RANGES = [
  [0, 255], [256, 511], [512, 767], [768, 1023],
  [1024, 1279], [1280, 1535], [1536, 1791], [2304, 2559],
  [3584, 3839], [4096, 4351], [4352, 4607],
];
const BASE = "https://tiles.openfreemap.org/fonts";
const outDir = path.join(process.cwd(), "public/font", FONT);
await mkdir(outDir, { recursive: true });

let ok = 0;
for (const [lo, hi] of RANGES) {
  const file = path.join(outDir, `${lo}-${hi}.pbf`);
  try {
    const res = await fetch(`${BASE}/${encodeURIComponent(FONT)}/${lo}-${hi}.pbf`);
    const buf = await res.arrayBuffer();
    if (!res.ok || buf.byteLength < 16) {
      await unlink(file).catch(() => {});
      console.log(`  × ${lo}-${hi}  ${res.status} ${buf.byteLength}B`);
      continue;
    }
    await writeFile(file, Buffer.from(buf));
    ok++;
    console.log(`  ✓ ${lo}-${hi}  ${(buf.byteLength / 1024).toFixed(0)}KB`);
  } catch (e) {
    console.log(`  × ${lo}-${hi}  ${e.message}`);
  }
}
const have = (await readdir(outDir)).filter((f) => f.endsWith(".pbf")).length;
console.log(`\n字体栈 “${FONT}”：本次成功 ${ok} 个区间，目录内共 ${have} 个切片。`);
console.log("浏览器需硬刷新（Cmd+Shift+R）让 MapLibre 重新取字形。");
