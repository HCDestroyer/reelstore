#!/usr/bin/env python3
"""
ReelStore logo: one source (the shapes below) -> every SVG and every raster the apps need.

  python3 design/brand/build.py        # needs fonttools (pip install fonttools), Node with Playwright, Inter fonts

The shapes are the redrawn concept: a ribbon that forms an "R" (film strip on the left, a screen with a play button in
the bowl, a magenta leg). The generated files are committed, so nobody needs to run this except to change the logo.
Outputs: design/brand/*.svg (+ previews), Android launcher icons for native/ and app/, the Android TV banner and
the panel's favicon. Text is converted to outlines so the wordmark looks the same everywhere.
"""
import json, math, pathlib, re, subprocess, sys
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent.parent
FONT = "/usr/share/fonts/opentype/inter/InterDisplay-ExtraBold.otf"
INK, VIOLET, DARK_VIOLET = "#16152B", "#5B4BF0", "#A48BFF"
LAVENDER, NIGHT = "#F4F3FB", "#13131F"

# ---------------------------------------------------------------- path helpers (absolute M L C Z only)
def parse(d):
    toks = re.findall(r"[MLCZ]|-?\d*\.?\d+", d)
    out, i, cur = [], 0, None
    while i < len(toks):
        t = toks[i]
        if t in "MLCZ":
            cur = t
            i += 1
            if t == "Z":
                out.append(("Z", []))
            continue
        n = {"M": 2, "L": 2, "C": 6}[cur]
        out.append((cur, [float(x) for x in toks[i:i + n]]))
        i += n
    return out

def affine(cmds, a, b, c, d, e, f):
    res = []
    for k, args in cmds:
        pts = []
        for j in range(0, len(args), 2):
            x, y = args[j], args[j + 1]
            pts += [a * x + c * y + e, b * x + d * y + f]
        res.append((k, pts))
    return res

def points(cmds):
    return [(args[j], args[j + 1]) for _, args in cmds for j in range(0, len(args), 2)]

def text(cmds, nd=2):
    f = lambda v: ("%.*f" % (nd, v)).rstrip("0").rstrip(".")
    return "".join(k + " ".join(f(v) for v in args) for k, args in cmds)

def rrect(x, y, w, h, r, rot=0.0):
    k = 0.5523 * r
    d = (f"M{x + r} {y}L{x + w - r} {y}C{x + w - r + k} {y} {x + w} {y + r - k} {x + w} {y + r}L{x + w} {y + h - r}"
         f"C{x + w} {y + h - r + k} {x + w - r + k} {y + h} {x + w - r} {y + h}L{x + r} {y + h}"
         f"C{x + r - k} {y + h} {x} {y + h - r + k} {x} {y + h - r}L{x} {y + r}C{x} {y + r - k} {x + r - k} {y} {x + r} {y}Z")
    cmds = parse(d)
    if rot:
        t = math.radians(rot)
        cx, cy = x + w / 2, y + h / 2
        ca, sa = math.cos(t), math.sin(t)
        cmds = affine(cmds, ca, sa, -sa, ca, cx - ca * cx + sa * cy, cy - sa * cx - ca * cy)
    return cmds

# ---------------------------------------------------------------- the symbol (coordinates of the redrawn concept)
G = (0.64, 0, 0, 0.64, -16, 44.6)  # concept space -> a 512 box, the symbol centred
GRADIENTS = {
    "body": ((0.05, 0.9, 0.95, 0.1), [(0, "#4A35EE"), (0.55, "#6B3CF2"), (1, "#A044F0")]),
    "screen": ((0, 0, 1, 1), [(0, "#1E1486"), (1, "#4128D6")]),
    "fold": ((0, 1, 1, 0), [(0, "#9A60FF"), (1, "#4A38F5")]),
    "tail": ((0, 0, 1, 1), [(0, "#5B1CA8"), (1, "#E042F4")]),
}
SHAPES = [  # drawn in this order
    ("tail", "M440 505C520 460 600 410 665 410C720 450 780 520 795 570C800 610 760 625 700 622C600 615 520 560 440 510Z", "tail"),
    ("body", "M150 610C80 600 40 560 55 480L125 150C140 80 200 40 280 40L560 40C700 40 775 120 775 230C775 330 730 390 660 410C560 440 500 450 420 500C330 555 230 600 150 610Z", "body"),
    ("fold", "M150 610C215 482 325 400 420 390C520 380 600 400 660 410C560 440 500 450 420 500C330 555 230 600 150 610Z", "fold"),
    ("screen", "M335 98C300 112 285 150 285 205L285 360C285 400 330 425 375 400L640 345C700 330 705 290 665 265L405 112C380 97 355 92 335 98Z", "screen"),
    ("play", "M395 182C380 182 368 192 368 208L368 385C368 402 382 410 396 402L560 310C578 299 578 285 560 275L396 184Z", "#FFFFFF"),
]
PERFS = [rrect(160, 195, 75, 60, 16, 8), rrect(130, 310, 75, 58, 16, 8), rrect(105, 425, 75, 60, 16, 8)]

def shapes(perfs=True):
    out = [(n, affine(parse(d), *G), fill) for n, d, fill in SHAPES]
    if perfs:
        out += [(f"perf{i}", affine(p, *G), "#FFFFFF") for i, p in enumerate(PERFS)]
    return out

def bbox(items):
    pts = [p for _, cmds, _ in items for p in points(cmds)]
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    return min(xs), min(ys), max(xs), max(ys)

def place(items, size, width_frac, cx=0.5, cy=0.5):
    """Scales the symbol to `width_frac` of a square canvas of `size` and centres it."""
    x0, y0, x1, y1 = bbox(items)
    s = size * width_frac / (x1 - x0)
    e = size * cx - s * (x0 + x1) / 2
    f = size * cy - s * (y0 + y1) / 2
    return [(n, affine(c, s, 0, 0, s, e, f), fill) for n, c, fill in items]

def defs(prefix):
    out = []
    for name, ((x1, y1, x2, y2), stops) in GRADIENTS.items():
        out.append(f'<linearGradient id="{prefix}{name}" x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}">'
                   + "".join(f'<stop offset="{o}" stop-color="{c}"/>' for o, c in stops) + "</linearGradient>")
    return "<defs>" + "".join(out) + "</defs>"

def body_svg(items, prefix="rs-"):
    out = []
    for _, cmds, fill in items:
        f = f"url(#{prefix}{fill})" if fill in GRADIENTS else fill
        out.append(f'<path fill="{f}" d="{text(cmds)}"/>')
    return "".join(out)

def svg(inner, w, h, vb=None, label="ReelStore", defs_=""):
    vb = vb or f"0 0 {w} {h}"
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}" width="{w}" height="{h}" role="img" aria-label="{label}">{defs_}{inner}</svg>\n'

def mono_paths(items):
    """One colour: the ribbon with the play and the perforations cut out, plus the leg."""
    by = {n: c for n, c, _ in items}
    holes = [c for n, c, _ in items if n == "play" or n.startswith("perf")]
    main = by["body"] + sum(holes, [])
    return main, by["tail"]

# ---------------------------------------------------------------- the wordmark as outlines
def word(s, size, x0, baseline, color_for, font, tracking=-0.02):
    gs, cmap, hmtx, upm = font.getGlyphSet(), font.getBestCmap(), font["hmtx"], font["head"].unitsPerEm
    k, x, out = size / upm, x0, []
    for i, ch in enumerate(s):
        name = cmap[ord(ch)]
        pen = SVGPathPen(gs)
        gs[name].draw(TransformPen(pen, (k, 0, 0, -k, x, baseline)))
        d = pen.getCommands()
        if d:
            out.append(f'<path fill="{color_for(i)}" d="{d}"/>')
        x += hmtx[name][0] * k + tracking * size
    return "".join(out), x - tracking * size

def horizontal(dark=False, perfs=True):
    items = shapes(perfs)
    x0, y0, x1, y1 = bbox(items)
    h = y1 - y0
    pad = h * 0.06
    font = TTFont(FONT)
    size = h * 0.47 / 0.727 * 0.99  # cap height ~ 47% of the symbol
    cap = size * 0.727
    baseline = (y0 + y1) / 2 + cap / 2
    gap = (x1 - x0) * 0.1
    ink, accent = ("#FFFFFF", DARK_VIOLET) if dark else (INK, VIOLET)
    t1, xe = word("Reel", size, x1 + gap, baseline, lambda i: ink, font)
    t2, xe = word("Store", size, xe - size * 0.012, baseline, lambda i: accent, font)
    vb = f"{x0 - pad:.1f} {y0 - pad:.1f} {xe - x0 + 2 * pad:.1f} {h + 2 * pad:.1f}"
    w, hh = xe - x0 + 2 * pad, h + 2 * pad
    return svg(defs("h-") + body_svg(items, "h-") + t1 + t2, round(w), round(hh), vb), (w, hh)

# ---------------------------------------------------------------- Android vector drawables (adaptive icon layers)
def android_mono(items):
    main, tail = mono_paths(place(items, 108, 0.51))
    return ('<?xml version="1.0" encoding="utf-8"?>\n'
            '<!-- Single-colour layer for themed icons (Android 13+). Generated by design/brand/build.py. -->\n'
            '<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="108dp" android:height="108dp" '
            'android:viewportWidth="108" android:viewportHeight="108">\n'
            f'    <path android:fillColor="#FF000000" android:fillType="evenOdd" android:pathData="{text(main, 1)}"/>\n'
            f'    <path android:fillColor="#FF000000" android:pathData="{text(tail, 1)}"/>\n'
            '</vector>\n')

# ---------------------------------------------------------------- build
def main():
    items, small = shapes(True), shapes(False)
    sq = lambda it, prefix: svg(defs(prefix) + body_svg(place(it, 512, 0.94), prefix), 512, 512)
    (HERE / "logo-symbol.svg").write_text(sq(items, "s-"))
    (HERE / "logo-symbol-small.svg").write_text(sq(small, "m-"))
    m, tail = mono_paths(place(items, 512, 0.94))
    (HERE / "logo-mono.svg").write_text(svg(f'<path fill="{INK}" fill-rule="evenodd" d="{text(m)}"/><path fill="{INK}" d="{text(tail)}"/>', 512, 512))
    (HERE / "logo-horizontal.svg").write_text(horizontal(False)[0])
    (HERE / "logo-horizontal-dark.svg").write_text(horizontal(True)[0])
    (HERE / "logo-horizontal-small.svg").write_text(horizontal(False, perfs=False)[0])
    mono_xml = android_mono(items)
    jobs = []
    html = lambda inner, w, h, bg="transparent": f'<body style="margin:0;background:{bg}">{inner}</body>'
    # -- Android launcher: foreground (108 dp, symbol inside the 66 dp safe circle), legacy tiles, round tiles
    fg_items = place(items, 108, 0.51)
    for dens, px in {"mdpi": 108, "hdpi": 162, "xhdpi": 216, "xxhdpi": 324, "xxxhdpi": 432}.items():
        inner = svg(defs("f-") + body_svg(fg_items, "f-"), px, px, "0 0 108 108")
        for proj in ("native/app", "app/android/app"):
            jobs.append({"html": html(inner, px, px), "out": f"{proj}/src/main/res/mipmap-{dens}/ic_launcher_foreground.png", "w": px, "h": px, "transparent": True})
    for dens, px in {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}.items():
        for shape, frac, radius in (("ic_launcher", 0.74, "22%"), ("ic_launcher_round", 0.66, "50%")):
            sym = svg(defs("t-") + body_svg(place(items if px >= 96 else small, 100, frac), "t-"), px, px, "0 0 100 100")
            inner = f'<div style="width:{px}px;height:{px}px;background:{LAVENDER};border-radius:{radius};overflow:hidden">{sym}</div>'
            for proj in ("native/app", "app/android/app"):
                jobs.append({"html": html(inner, px, px), "out": f"{proj}/src/main/res/mipmap-{dens}/{shape}.png", "w": px, "h": px, "transparent": True})
    # -- Android TV banner 320x180 dp (xhdpi: 640x360)
    hsvg, (hw, hh) = horizontal(True)
    inner = (f'<div style="width:640px;height:360px;background:linear-gradient(135deg,{NIGHT} 0%,#241A6B 55%,#3B1E8F 100%);display:flex;align-items:center;justify-content:center">'
             f'<div style="width:400px">{hsvg.replace(f"width=\"{round(hw)}\" height=\"{round(hh)}\"", "width=\"400\" height=\"auto\"")}</div></div>')
    jobs.append({"html": html(inner, 640, 360), "out": "native/app/src/main/res/drawable-xhdpi/tv_banner.png", "w": 640, "h": 360})
    # -- the symbol as a bitmap for the native screensaver (drawn on black)
    jobs.append({"html": html(svg(defs("b-") + body_svg(place(items, 512, 0.94), "b-"), 512, 512), 512, 512), "out": "native/app/src/main/res/drawable-nodpi/logo_symbol.png", "w": 512, "h": 512, "transparent": True})
    # -- the small symbol as a bitmap for the player's play button (no film perforations: it is drawn at ~38 dp)
    jobs.append({"html": html(svg(defs("c-") + body_svg(place(small, 256, 0.96), "c-"), 256, 256), 256, 256), "out": "native/app/src/main/res/drawable-nodpi/logo_symbol_small.png", "w": 256, "h": 256, "transparent": True})
    # -- previews for people (not shipped)
    sheet = (f'<div style="width:1500px;padding:40px;background:{LAVENDER};font:14px sans-serif;color:{INK};display:grid;grid-template-columns:repeat(4,1fr);gap:24px;align-items:center;justify-items:center">'
             f'<div style="grid-column:1/5">{horizontal(False)[0].replace("width=", "style=\"height:150px\" data-w=", 1)}</div>'
             + "".join(f'<div style="background:{bg};border-radius:28px;padding:24px">{sq_}</div>' for bg, sq_ in (
                 ("#fff", sq(items, "p1-").replace('width="512" height="512"', 'width="220" height="220"')),
                 (NIGHT, sq(items, "p2-").replace('width="512" height="512"', 'width="220" height="220"')),
                 ("#fff", (HERE / "logo-mono.svg").read_text().replace('width="512" height="512"', 'width="220" height="220"')),
                 (INK, (HERE / "logo-mono.svg").read_text().replace(INK, "#fff").replace('width="512" height="512"', 'width="220" height="220"'))))
             + "".join(f'<div style="background:#fff;border-radius:16px;padding:14px">{sq(small, f"q{s}-").replace("width=\"512\" height=\"512\"", f"width=\"{s}\" height=\"{s}\"")}</div>' for s in (96, 64, 48, 32))
             + f'<div style="grid-column:1/5;background:{NIGHT};border-radius:24px;padding:30px;width:700px">{horizontal(True)[0].replace("width=", "style=\"height:90px\" data-w=", 1)}</div></div>')
    jobs.append({"html": html(sheet, 1580, 1100), "out": "design/brand/preview.png", "w": 1580, "h": 1100})
    # -- files
    res = ROOT / "native/app/src/main/res/drawable"
    res.mkdir(parents=True, exist_ok=True)
    (res / "ic_launcher_monochrome.xml").write_text(mono_xml)
    (ROOT / "admin/public").mkdir(exist_ok=True)
    (ROOT / "admin/public/favicon.svg").write_text((HERE / "logo-symbol-small.svg").read_text())
    jobs_file = HERE / ".jobs.json"
    jobs_file.write_text(json.dumps([{**j, "out": str(ROOT / j["out"])} for j in jobs]))
    subprocess.run(["node", str(HERE / "render.cjs"), str(jobs_file)], check=True)
    jobs_file.unlink()
    print(f"{len(jobs)} images rendered")

if __name__ == "__main__":
    main()
