import exifr from "exifr";

const file = process.argv[2];
const data = await exifr.parse(file, [
  "GPSLatitude",
  "GPSLongitude",
  "GPSDateStamp",
  "GPSTimeStamp",
  "DateTimeOriginal",
  "CreateDate",
  "Make",
  "Model",
  "ImageWidth",
  "ImageHeight",
  "ExifImageWidth",
  "ExifImageHeight",
]);
for (const [k, v] of Object.entries(data ?? {})) {
  console.log(k, "=", JSON.stringify(v), `(${typeof v})`);
}
