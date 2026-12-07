#!/usr/bin/env python3
"""Makes the web fonts of the dashboard's terminal, in src/fonts/terminal.

The terminal's font is FiraMono Nerd Font Mono: Fira Mono with the Nerd
Fonts icons that shell prompts and programs such as btop draw with. As it
comes, one weight of it is 2.7 MB as a web font, nearly all of it icons. This
splits it in three:

  Text-Regular, Text-Bold   the letters, 50 KB each
  Icons                     every icon, once, 900 KB

A browser fetches the icons only when an icon is on screen (see
terminalFont.css). They are also given TrueType outlines in place of the
font's own, which WOFF2 packs to a third of the size and which look the same.

    python3 -m venv /tmp/fontenv && /tmp/fontenv/bin/pip install fonttools brotli
    /tmp/fontenv/bin/python scripts/terminal-font.py <folder with the .otf files>

The .otf files are FiraMonoNerdFontMono-Regular.otf and -Bold.otf from
FiraMono.zip of a Nerd Fonts release:
https://github.com/ryanoasis/nerd-fonts/releases
"""

import os
import sys

from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont, newTable

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src", "fonts", "terminal")


def is_icon(codepoint):
    """The private use areas, which is where Nerd Fonts puts its icons."""
    return 0xE000 <= codepoint <= 0xF8FF or codepoint >= 0xF0000


def part(source, keep):
    font = TTFont(source)
    options = Options()
    options.layout_features = ["*"]
    options.name_IDs = ["*"]
    options.notdef_outline = True
    options.glyph_names = False
    options.hinting = False
    options.desubroutinize = True
    subsetter = Subsetter(options)
    subsetter.populate(unicodes=[cp for cp in font.getBestCmap() if keep(cp)])
    subsetter.subset(font)
    return font


def with_truetype_outlines(font):
    glyphs = font.getGlyphSet()
    order = font.getGlyphOrder()
    glyf = newTable("glyf")
    glyf.glyphs = {}
    glyf.glyphOrder = order
    for name in order:
        pen = TTGlyphPen(glyphs)
        glyphs[name].draw(Cu2QuPen(pen, max_err=1.0, reverse_direction=True))
        glyf.glyphs[name] = pen.glyph()
    font["glyf"] = glyf
    font["loca"] = newTable("loca")
    del font["CFF "]
    if "VORG" in font:
        del font["VORG"]
    maxp = font["maxp"]
    maxp.tableVersion = 0x00010000
    maxp.maxZones = 1
    for field in (
        "maxTwilightPoints", "maxStorage", "maxFunctionDefs", "maxInstructionDefs", "maxStackElements",
        "maxSizeOfInstructions", "maxComponentElements", "maxComponentDepth", "maxPoints", "maxContours",
        "maxCompositePoints", "maxCompositeContours",
    ):
        setattr(maxp, field, 0)
    font["head"].glyphDataFormat = 0
    font["head"].indexToLocFormat = 0
    post = font["post"]
    post.formatType = 3.0
    post.extraNames = []
    post.mapping = {}
    post.glyphOrder = None
    font.sfntVersion = "\x00\x01\x00\x00"
    return font


def save(font, name):
    path = os.path.join(OUT, f"FiraMonoNerdFontMono-{name}.woff2")
    font.flavor = "woff2"
    font.save(path)
    print(f"{name:14s} {len(font.getBestCmap()):6d} characters {os.path.getsize(path) / 1024:7.0f} KB")


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    source = lambda weight: os.path.join(sys.argv[1], f"FiraMonoNerdFontMono-{weight}.otf")
    os.makedirs(OUT, exist_ok=True)
    save(part(source("Regular"), lambda cp: not is_icon(cp)), "Text-Regular")
    save(part(source("Bold"), lambda cp: not is_icon(cp)), "Text-Bold")
    save(with_truetype_outlines(part(source("Regular"), is_icon)), "Icons")


if __name__ == "__main__":
    main()
