import exifr from "exifr";

const file = process.argv[2];

const a = await exifr.parse(file, { DateTimeOriginal: true, GPSDateStamp: true, translateValues: false });
console.log("A options-object translateValues:false →", JSON.stringify(a));

const b = await exifr.parse(file, ["DateTimeOriginal", "GPSDateStamp"], { translateValues: false });
console.log("B taglist+opts →", JSON.stringify(b));

const c = await exifr.parse(file, { DateTimeOriginal: false });
console.log("C tag:false →", JSON.stringify(c));
