#!/usr/bin/env python3
"""Writes assets/reelstore.ico (the icon of reelstore-desktop.exe: Explorer, the taskbar, Alt+Tab, shortcuts) from the brand symbol PNGs.
Below 40 px the small symbol is used (the film perforations become specks), as everywhere else (see design/brand/build.py).
   python3 desktop/assets/make-ico.py        (needs Pillow)"""
import io
import struct
from pathlib import Path
from PIL import Image

root = Path(__file__).resolve().parents[2]
res = root / "native/app/src/main/res/drawable-nodpi"
big = Image.open(res / "logo_symbol.png").convert("RGBA")
small = Image.open(res / "logo_symbol_small.png").convert("RGBA")

entries = []
for size in (16, 24, 32, 48, 64, 128, 256):
    src = small if size < 40 else big
    buf = io.BytesIO()
    src.resize((size, size), Image.LANCZOS).save(buf, "PNG")
    entries.append((size, buf.getvalue()))

out = struct.pack("<HHH", 0, 1, len(entries))
offset = 6 + 16 * len(entries)
body = b""
for size, data in entries:
    out += struct.pack("<BBBBHHII", size % 256, size % 256, 0, 0, 1, 32, len(data), offset + len(body))
    body += data
(Path(__file__).parent / "reelstore.ico").write_bytes(out + body)
print("reelstore.ico:", [s for s, _ in entries])
