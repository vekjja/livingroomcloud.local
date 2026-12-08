#!/usr/bin/env python3
"""Draws the logo and everything that shows it.

    python3 scripts/brand.py                    # this repository
    python3 scripts/brand.py --site ../livingroom.cloud

The logo is a cloud with a couch cut out of it. It is drawn here once, as
numbers, and every picture is made from that: change it here and run this
again, and the icons, the screen the Pi starts with and the one the TV rests
on follow.

Needs rsvg-convert (brew install librsvg) and the Python packages fonttools,
numpy and pillow. The lettering is Roboto, as in the dashboard, under the SIL
Open Font License. It is downloaded the first time and ends up in the pictures
as outlines.
"""

import argparse
import io
import math
import pathlib
import subprocess
import tempfile
import urllib.request

import numpy as np
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
FONT_URL = "https://github.com/google/fonts/raw/main/ofl/roboto/Roboto%5Bwdth%2Cwght%5D.ttf"


# --- Colors ----------------------------------------------------------------

# The primary and the accent color of the dashboard's own theme
# (src/theme/colors.js), which livingroom.cloud shares.
PRIMARY = (0x47, 0xFF, 0xF0)
ACCENT = (0x8C, 0x00, 0xFF)


def toward(color, end, share):
    """A color some of the way to white (255) or black (0), as a theme has it."""
    return tuple(round(c + (end - c) * share) for c in color)


def hexed(color):
    return "#{:02X}{:02X}{:02X}".format(*color)


# The logo goes from a tint of the primary color through it to a shade of it.
# The dashboard (common/Logo.js) and livingroom.cloud (three/coin.ts) make the
# same three from their theme.
TINT, SHADE = toward(PRIMARY, 255, 0.65), toward(PRIMARY, 0, 0.35)

# --- The mark, in a square of 512 ------------------------------------------

# The four circles of the cloud, left to right: x, y, radius. The outer two
# stand on its flat bottom.
BASE = 392
CLOUD = [(104, BASE - 72, 72), (216, 220, 118), (346, 240, 70), (408, BASE - 72, 72)]
MIDDLE = 247  # halfway up the cloud


def meet(a, b):
    """The upper of the two points where two circles cross."""
    (x0, y0, r0), (x1, y1, r1) = a, b
    d = math.hypot(x1 - x0, y1 - y0)
    k = (r0 * r0 - r1 * r1 + d * d) / (2 * d)
    h = math.sqrt(r0 * r0 - k * k)
    mx, my = x0 + k * (x1 - x0) / d, y0 + k * (y1 - y0) / d
    points = [(mx + s * h * (y1 - y0) / d, my - s * h * (x1 - x0) / d) for s in (1, -1)]
    return min(points, key=lambda p: p[1])


def cloud():
    stops = [meet(a, b) for a, b in zip(CLOUD, CLOUD[1:])]
    stops = [(CLOUD[0][0], BASE)] + stops + [(CLOUD[-1][0], BASE)]
    d = f"M{stops[0][0]} {BASE}"
    for (x, y, r), start, end in zip(CLOUD, stops, stops[1:]):
        turn = (math.atan2(end[1] - y, end[0] - x) - math.atan2(start[1] - y, start[0] - x)) % (2 * math.pi)
        d += "A{0} {0} 0 {1} 1 {2:.1f} {3:.1f}".format(r, int(turn > math.pi), *end)
    return d + "Z"


def couch(arm, reach, arm_top, seat, floor, corner, back, back_top, back_corner, gap, bend=14, cushions=False, feet=False):
    """The holes that make the couch: its back, and the seat with the arms.

    arm is half as wide as an arm, reach how far the middle of one is from the
    middle of the couch, and back half as wide as the back. gap is the strip
    of cloud between the two. With cushions the back is in two parts, so it is
    plain that there is room for two.
    """
    middle = 256
    left, right, wide = middle - reach, middle + reach, 2 * arm
    d = f"M{left - arm} {arm_top}a{arm} {arm} 0 0 1 {wide} 0V{seat - bend}a{bend} {bend} 0 0 0 {bend} {bend}"
    d += f"H{right - arm - bend}a{bend} {bend} 0 0 0 {bend} {-bend}V{arm_top}a{arm} {arm} 0 0 1 {wide} 0"
    d += f"V{floor - corner}a{corner} {corner} 0 0 1 {-corner} {corner}"
    if feet:
        # They stand on the straight part of the floor, clear of its corners.
        for x in (right - 8, left + 24):
            d += f"H{x}v6a8 8 0 0 1 -16 0v-6"
    d += f"H{left - arm + corner}a{corner} {corner} 0 0 1 {-corner} {-corner}Z"

    # The back ends where the gap around the arms and the seat begins.
    edge, side, low, turn = arm + gap, reach - back, seat - gap, max(bend - gap, 2)
    meets = arm_top - math.sqrt(edge * edge - side * side)

    def half(way, inner):
        """The back from its outer side to inner, on the left or the right."""
        out, sweep = middle + way * back, int(way < 0)
        top, foot = 16, 6  # the corners between the two cushions
        h = f"M{out} {meets:.1f}V{back_top + back_corner}a{back_corner} {back_corner} 0 0 {sweep} {-way * back_corner} {-back_corner}"
        h += f"H{inner + way * top}a{top} {top} 0 0 {sweep} {-way * top} {top}V{low - foot}a{foot} {foot} 0 0 {sweep} {way * foot} {foot}"
        h += f"H{middle + way * (reach - edge - turn)}a{turn} {turn} 0 0 {sweep} {way * turn} {-turn}V{arm_top}"
        return h + f"A{edge} {edge} 0 0 {1 - sweep} {out} {meets:.1f}Z"

    if cushions:
        return d + half(-1, middle - gap / 2) + half(1, middle + gap / 2)
    d += f"M{middle - back} {meets:.1f}V{back_top + back_corner}a{back_corner} {back_corner} 0 0 1 {back_corner} {-back_corner}"
    d += f"H{middle + back - back_corner}a{back_corner} {back_corner} 0 0 1 {back_corner} {back_corner}V{meets:.1f}"
    d += f"A{edge} {edge} 0 0 0 {right - edge} {arm_top}V{low - turn}a{turn} {turn} 0 0 1 {-turn} {turn}"
    d += f"H{left + edge + turn}a{turn} {turn} 0 0 1 {-turn} {-turn}V{arm_top}A{edge} {edge} 0 0 0 {middle - back} {meets:.1f}Z"
    return d


LOGO = cloud() + couch(22, 112, 272, 310, 350, 26, 92, 200, 32, 11, cushions=True, feet=True)
# For a browser tab and the like: a wider gap, one back, and no feet.
SMALL = cloud() + couch(27, 108, 268, 314, 360, 30, 86, 184, 38, 18)

GRADIENT = (
    '<linearGradient id="cloud" x1="180" y1="100" x2="300" y2="400" gradientUnits="userSpaceOnUse">'
    f'<stop stop-color="{hexed(TINT)}"/><stop offset=".45" stop-color="{hexed(PRIMARY)}"/>'
    f'<stop offset="1" stop-color="{hexed(SHADE)}"/></linearGradient>'
)


def mark(path):
    return f'<path fill="url(#cloud)" fill-rule="evenodd" d="{path}"/>'


def svg(width, height, body, defs=GRADIENT):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} {height}"><defs>{defs}</defs>{body}</svg>\n'


def icon(path):
    """The logo alone. It fills its square: a tab has no pixels to spare."""
    return svg(512, 512, f'<g transform="translate(-24.1 -14.2) scale(1.094)">{mark(path)}</g>')


def tile(corner):
    """The logo on a dark tile, for where the ground behind it is not ours."""
    defs = GRADIENT + (
        '<linearGradient id="tile" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#213636"/><stop offset="1" stop-color="#0B1313"/></linearGradient>'
        f'<radialGradient id="glow" cx=".5" cy=".46" r=".5"><stop stop-color="{hexed(PRIMARY)}" stop-opacity=".2"/><stop offset="1" stop-color="{hexed(PRIMARY)}" stop-opacity="0"/></radialGradient>'
    )
    body = f'<rect width="512" height="512" rx="{corner}" fill="url(#tile)"/><rect width="512" height="512" rx="{corner}" fill="url(#glow)"/>'
    return svg(512, 512, body + f'<g transform="translate(46.1 {256 - MIDDLE * 0.82:.1f}) scale(.82)">{mark(LOGO)}</g>', defs)


# --- Pictures --------------------------------------------------------------


def render(source, width):
    """An SVG as a picture of that width."""
    done = subprocess.run(["rsvg-convert", "-w", str(width)], input=source.encode(), capture_output=True, check=True)
    return Image.open(io.BytesIO(done.stdout)).convert("RGBA")


def font_file():
    kept = pathlib.Path(tempfile.gettempdir()) / "livingroom-roboto.ttf"
    if not kept.exists():
        kept.write_bytes(urllib.request.urlopen(FONT_URL, timeout=60).read())
    return kept


class Lettering:
    def __init__(self, weight):
        self.font = instantiateVariableFont(TTFont(font_file()), {"wght": weight, "wdth": 100})
        self.glyphs, self.names = self.font.getGlyphSet(), self.font.getBestCmap()
        self.em = self.font["head"].unitsPerEm

    def line(self, text, size, spacing=0.0):
        """One line of text as outlines from 0, 0, and how wide it is."""
        scale, x, d = size / self.em, 0.0, ""
        for char in text:
            glyph = self.glyphs[self.names[ord(char)]]
            pen = SVGPathPen(self.glyphs, ntos=lambda v: f"{v:.2f}".rstrip("0").rstrip("."))
            glyph.draw(TransformPen(pen, (scale, 0, 0, -scale, x, 0)))
            d += pen.getCommands()
            x += glyph.width * scale + spacing
        return d, x - spacing


def ground(width, height):
    """The dark behind the TV screens: light from above, a little violet below.

    The shades are so close together that they would show as bands. A grain
    of less than one step of colour hides them.
    """
    y, x = np.mgrid[0:height, 0:width]
    x, y = (x + 0.5) / width, (y + 0.5) / height
    shade = np.array([10.0, 14.0, 14.0]) + (1 - y)[..., None] * np.array([5.0, 9.0, 9.0])
    for cx, cy, rx, ry, colour, strength in (
        (0.5, 0.40, 0.42, 0.62, PRIMARY, 0.085),
        (0.10, 0.0, 0.50, 0.75, SHADE, 0.10),
        (0.92, 1.05, 0.50, 0.70, ACCENT, 0.085),
    ):
        far = np.clip(np.hypot((x - cx) / rx, (y - cy) / ry), 0, 1)
        light = (0.5 + 0.5 * np.cos(np.pi * far))[..., None] * strength
        shade = shade * (1 - light) + np.array(colour, float) * light
    grain = np.random.default_rng(7).random((height, width, 1)) - 0.5
    return Image.fromarray(np.clip(np.round(shade + grain), 0, 255).astype("uint8"), "RGB")


# Both TV screens are laid out on 1920 by 1080, with the logo and the name in
# the same place, so that one turns into the other.
WIDE, HIGH = 1920, 1080
STATUS_Y = 798


def lockup():
    """The logo with the name under it."""
    name, wide = Lettering(700).line("Living Room Cloud", 88)
    logo = f'<g transform="translate({WIDE / 2 - 256 * 0.96:.1f} {404 - MIDDLE * 0.96:.1f}) scale(.96)">{mark(LOGO)}</g>'
    return logo + f'<path fill="#fff" transform="translate({(WIDE - wide) / 2:.1f} 688)" d="{name}"/>'


def status(text, colour="#9DB0B8"):
    words, wide = Lettering(400).line(text, 36, 0.4)
    return f'<path fill="{colour}" transform="translate({(WIDE - wide) / 2:.1f} {STATUS_Y})" d="{words}"/>'


def ready():
    """What the TV shows while nothing plays."""
    words, wide = Lettering(500).line("Ready to play", 36, 0.3)
    pad, icon, between, tall = 34, 22, 18, 76
    full = pad * 2 + icon + between + wide
    left, top = (WIDE - full) / 2, STATUS_Y - 12 - tall / 2
    play = f'<path fill="{hexed(PRIMARY)}" stroke="{hexed(PRIMARY)}" stroke-width="5" stroke-linejoin="round" d="M{left + pad + 3:.1f} {top + tall / 2 - 10}v20l16-10Z"/>'
    pill = f'<rect x="{left:.1f}" y="{top}" width="{full:.1f}" height="{tall}" rx="{tall / 2}" fill="#fff" fill-opacity=".07" stroke="#fff" stroke-opacity=".13" stroke-width="1.5"/>'
    text = f'<path fill="#E6F1F3" transform="translate({left + pad + icon + between:.1f} {STATUS_Y})" d="{words}"/>'
    picture = ground(WIDE, HIGH).convert("RGBA")
    picture.alpha_composite(render(svg(WIDE, HIGH, lockup() + pill + play + text), WIDE))
    return picture.convert("RGB")


def cropped(body, box):
    """Part of the 1920 by 1080 screen, on nothing, for the boot screen. It is
    drawn at twice the size, so that it is sharp on a 4K TV."""
    return render(svg(WIDE, HIGH, body), WIDE * 2).crop([2 * edge for edge in box])


def save_png(picture, path):
    picture.save(path, optimize=True)


def device():
    public, boot = ROOT / "public", ROOT / "ansible/roles/livingroomcloud/files/boot"
    boot.mkdir(parents=True, exist_ok=True)
    (public / "favicon.svg").write_text(icon(SMALL))
    save_icon(public / "favicon.ico")
    save_png(render(tile(0), 180).convert("RGB"), public / "apple-touch-icon.png")
    (ROOT / ".github/logo.svg").write_text(tile(116))
    ready().save(ROOT / "server/internal/tv/splash.jpg", quality=92, subsampling=0, optimize=True)

    # Plymouth puts these together: see boot/pix.script there. The ground is
    # small because it lives in the start-up image, and is stretched to fit.
    save_png(ground(480, 270), boot / "ground.png")
    save_png(cropped(lockup(), (560, 250, 1360, 730)), boot / "splash.png")
    strip = (760, 756, 1160, 816)
    save_png(cropped(status("Starting up"), strip), boot / "starting.png")
    save_png(cropped(status("Back in a moment"), strip), boot / "restarting.png")
    save_png(cropped(status("See you soon"), strip), boot / "goodbye.png")
    save_png(render(svg(16, 16, f'<circle cx="8" cy="8" r="7" fill="{hexed(PRIMARY)}"/>'), 32), boot / "dot.png")

    # The same outlines for the dashboard, which draws them itself.
    (ROOT / "src/components/common/logoPaths.js").write_text(paths("scripts/brand.py"))


def paths(made_by):
    return (
        f"// Made by {made_by}. The logo in a square of 512, and the\n"
        "// simpler one for small sizes. Both are filled by the even-odd rule.\n\n"
        f'export const LOGO =\n  "{LOGO}";\nexport const LOGO_SMALL =\n  "{SMALL}";\n'
    )


def save_icon(path):
    sizes = [16, 32, 48, 64, 256]
    pictures = [render(icon(LOGO if size > 64 else SMALL), size) for size in sizes]
    pictures[-1].save(path, format="ICO", sizes=[(s, s) for s in sizes], append_images=pictures[:-1])


def site(root):
    (root / "src/app/icon.svg").write_text(icon(SMALL))
    save_icon(root / "src/app/favicon.ico")
    save_png(render(tile(0), 180).convert("RGB"), root / "src/app/apple-icon.png")
    save_png(render(tile(116), 512), root / "public/livingroom-cloud.png")
    (root / "src/app/logoPaths.ts").write_text(paths("scripts/brand.py in livingroomcloud.local"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Draw the logo and everything that shows it.")
    parser.add_argument("--site", type=pathlib.Path, help="also draw the pictures of a livingroom.cloud checkout")
    args = parser.parse_args()
    device()
    if args.site:
        site(args.site.resolve())
