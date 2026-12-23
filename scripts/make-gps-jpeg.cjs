// 生成一张带 GPS EXIF 的测试 JPEG（富士山坐标）。
// 用途：验证"上传时手动标的位置不会被照片自带的 EXIF 覆盖"。
// 用法： node scripts/make-gps-jpeg.cjs [输出路径]
const sharp = require("sharp");

const out = process.argv[2] ?? "/tmp/with-gps.jpg";

(async () => {
  const base = await sharp({
    create: { width: 320, height: 240, channels: 3, background: { r: 60, g: 140, b: 200 } },
  })
    .jpeg({ quality: 80 })
    .toBuffer();
  // libvips 的 GPS 坐标写成 "度 分" 字符串（度分格式），exifr 能正确读回
  await sharp(base)
    .withExif({
      IFD3: {
        GPSLatitudeRef: "N",
        GPSLatitude: "35 32.985",
        GPSLongitudeRef: "E",
        GPSLongitude: "138 43.38",
      },
    })
    .toFile(out);
  const data = await require("exifr").parse(out, { gps: true });
  console.log(`${out} 已写入 GPS：${data.latitude}, ${data.longitude}`);
})().catch((e) => console.log("失败", e.message));
