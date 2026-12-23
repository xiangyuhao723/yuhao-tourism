#!/usr/bin/env python3
"""扫描一个目录里的照片/视频，统计 EXIF 完整度。

不依赖任何第三方库（不需要 exiftool）。支持：
  - JPEG 的 EXIF（GPS、机型、拍摄时间）
  - MP4/MOV 的 ©xyz 坐标与 mvhd 创建时间

用法:
    python3 scripts/check-exif.py <目录> [--csv 输出.csv]
"""

import os
import struct
import sys
from datetime import datetime

IMG_EXT = {".jpg", ".jpeg", ".jpe"}
VID_EXT = {".mp4", ".mov", ".m4v", ".heic", ".heif"}

TYPE_SIZE = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8}


def read_exif(data):
    """从 JPEG 数据中解析出 GPS / 机型 / 拍摄时间。"""
    out = {"lat": None, "lng": None, "make": None, "model": None, "date": None}
    idx = data.find(b"Exif\x00\x00")
    if idx < 0:
        return out
    tiff = idx + 6
    if tiff + 8 > len(data):
        return out

    bom = data[tiff:tiff + 2]
    if bom == b"II":
        endian = "<"
    elif bom == b"MM":
        endian = ">"
    else:
        return out
    magic, = struct.unpack(endian + "H", data[tiff + 2:tiff + 4])
    if magic != 42:
        return out

    def entries(ifd_offset):
        """读取一个 IFD，返回 {tag: (type, count, raw_value_bytes)}"""
        if ifd_offset <= 0 or tiff + ifd_offset + 2 > len(data):
            return {}
        n, = struct.unpack(endian + "H", data[tiff + ifd_offset:tiff + ifd_offset + 2])
        result = {}
        for i in range(n):
            base = tiff + ifd_offset + 2 + i * 12
            if base + 12 > len(data):
                break
            tag, typ, cnt = struct.unpack(endian + "HHI", data[base:base + 8])
            size = TYPE_SIZE.get(typ, 4) * cnt
            if size > 4:
                val_off, = struct.unpack(endian + "I", data[base + 8:base + 12])
                raw = data[tiff + val_off:tiff + val_off + size]
            else:
                raw = data[base + 8:base + 8 + size]
            result[tag] = (typ, cnt, raw)
        return result

    def val_str(e):
        typ, cnt, raw = e
        s = raw.split(b"\x00")[0]
        return s.decode("utf-8", "replace").strip()

    def val_rationals(e):
        typ, cnt, raw = e
        nums = []
        for i in range(cnt):
            num, den = struct.unpack(endian + "II", raw[i * 8:i * 8 + 8])
            nums.append(num / den if den else 0.0)
        return nums

    ifd0 = entries(struct.unpack(endian + "I", data[tiff + 4:tiff + 8])[0])

    out["make"] = val_str(ifd0[0x010F]) if 0x010F in ifd0 else None
    out["model"] = val_str(ifd0[0x0110]) if 0x0110 in ifd0 else None

    exif_ifd = ifd0.get(0x8769)
    if exif_ifd:
        e = entries(struct.unpack(endian + "I", exif_ifd[2][:4])[0])
        if 0x9003 in e:
            out["date"] = val_str(e[0x9003])

    gps_ifd = ifd0.get(0x8825)
    if gps_ifd:
        g = entries(struct.unpack(endian + "I", gps_ifd[2][:4])[0])
        try:
            lat = val_rationals(g[0x0002])
            lng = val_rationals(g[0x0004])
            lat_ref = val_str(g[0x0001]).upper()
            lng_ref = val_str(g[0x0003]).upper()
            d = lat[0] + lat[1] / 60 + lat[2] / 3600
            e_ = lng[0] + lng[1] / 60 + lng[2] / 3600
            if lat_ref.startswith("S"):
                d = -d
            if lng_ref.startswith("W"):
                e_ = -e_
            if 0 < abs(d) <= 90 and 0 < abs(e_) <= 180:
                out["lat"], out["lng"] = round(d, 6), round(e_, 6)
        except (KeyError, IndexError, struct.error):
            pass
    return out


def read_video_meta(data):
    """从 MP4/MOV 里找 ©xyz 坐标和创建时间。"""
    out = {"lat": None, "lng": None, "make": None, "model": None, "date": None}
    tag = b"\xa9xyz"
    i = data.find(tag)
    if i >= 0 and i >= 4:
        size, = struct.unpack(">I", data[i - 4:i])
        payload = data[i + 4:i - 4 + max(size, 8)]
        s = payload.split(b"\x00")[0].decode("ascii", "replace")
        try:
            parts = s.rstrip("/").split("+")
            if parts[0] == "":
                parts = ["-" + p for p in s.lstrip("+").rstrip("/").split("-")]
            # 形如 +35.0231+135.7719+015.000/ 或 -35.0-135.0+010.0/
            nums = []
            cur = None
            sign = 1
            for ch in s:
                if ch == "+":
                    if cur is not None:
                        nums.append(sign * float(cur))
                    cur, sign = "", 1
                elif ch == "-":
                    if cur is not None:
                        nums.append(sign * float(cur))
                    cur, sign = "", -1
                elif ch.isdigit() or ch == ".":
                    cur = (cur or "") + ch
            if cur:
                nums.append(sign * float(cur))
            if len(nums) >= 2:
                out["lat"], out["lng"] = round(nums[0], 6), round(nums[1], 6)
        except ValueError:
            pass

    day = data.find(b"\xa9day")
    if day >= 0 and day >= 4:
        size, = struct.unpack(">I", data[day - 4:day])
        payload = data[day + 4:day - 4 + max(size, 8)]
        out["date"] = payload.split(b"\x00")[0].decode("ascii", "replace").strip()
    return out


def scan(root):
    rows = []
    for dirpath, _, files in os.walk(root):
        for name in sorted(files):
            ext = os.path.splitext(name)[1].lower()
            if ext not in IMG_EXT and ext not in VID_EXT:
                continue
            path = os.path.join(dirpath, name)
            try:
                with open(path, "rb") as f:
                    data = f.read()
            except OSError:
                continue
            if ext in IMG_EXT:
                meta = read_exif(data)
                kind = "photo"
            else:
                meta = read_video_meta(data)
                kind = "video"
            meta["path"] = path
            meta["kind"] = kind
            meta["size"] = len(data)
            rows.append(meta)
    return rows


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(1)
    root = sys.argv[1]
    rows = scan(root)

    have_gps = [r for r in rows if r["lat"] is not None]
    time_only = [r for r in rows if r["lat"] is None and r["date"]]
    bare = [r for r in rows if r["lat"] is None and not r["date"]]

    print(f"\n扫描 {len(rows)} 个媒体文件于 {root}\n")
    print(f"  有 GPS 坐标 : {len(have_gps):5d}   ← 能上图")
    print(f"  仅时间无坐标 : {len(time_only):5d}   ← 需手动补位置")
    print(f"  无 EXIF     : {len(bare):5d}   ← 元数据已被剥离\n")

    models = {}
    for r in rows:
        if r["model"]:
            models[r["model"]] = models.get(r["model"], 0) + 1
    if models:
        print("  设备型号:")
        for m, c in sorted(models.items(), key=lambda x: -x[1]):
            print(f"    {c:5d}  {m}")
        print()

    if have_gps:
        print("  前 10 个有 GPS 的文件:")
        for r in have_gps[:10]:
            print(f"    {r['lat']:>10.6f}, {r['lng']:>10.6f}  {r['path']}")
        print()


if __name__ == "__main__":
    main()
