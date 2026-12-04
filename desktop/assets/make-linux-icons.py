#!/usr/bin/env python3
"""Writes desktop/linux/icons/hicolor/... (the icon theme layout Linux launchers read) from the brand symbol.
Below 40 px the small symbol is used, as everywhere else. The name is the app id, so the launcher entry finds it.
   python3 desktop/assets/make-linux-icons.py        (needs Pillow)"""
import shutil
from pathlib import Path
from PIL import Image

root = Path(__file__).resolve().parents[2]
res = root / "native/app/src/main/res/drawable-nodpi"
out = root / "desktop/linux/icons/hicolor"
APP_ID = "net.reelstore.player"
big = Image.open(res / "logo_symbol.png").convert("RGBA")
small = Image.open(res / "logo_symbol_small.png").convert("RGBA")
if out.exists():
    shutil.rmtree(out)
for size in (16, 24, 32, 48, 64, 128, 256, 512):
    folder = out / f"{size}x{size}" / "apps"
    folder.mkdir(parents=True)
    (small if size < 40 else big).resize((size, size), Image.LANCZOS).save(folder / f"{APP_ID}.png")
scalable = out / "scalable" / "apps"
scalable.mkdir(parents=True)
shutil.copy(root / "design/brand/logo-symbol.svg", scalable / f"{APP_ID}.svg")
print("icons for", APP_ID)
