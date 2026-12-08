#!/usr/bin/env python3
"""Generate the MaskForge brand lockup as a transparent SVG with outlined text.

The Space Grotesk variable font is downloaded by the temporary GitHub Actions
workflow. The output contains paths, not live text, so no font is needed to view it.
"""
from pathlib import Path
import html

import uharfbuzz as hb
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[1]
FONT_PATH = ROOT / "SpaceGrotesk.ttf"
OUTPUT_PATH = ROOT / "generated" / "maskforge-brand-lockup.svg"

FONT_SIZE = 20.0
LETTER_SPACING = -0.9
TEXT_X = 36.0
BASELINE_Y = 21.5
BONE = "#e9e5dc"
ORANGE = "#ff7048"
FORGE = "#a6a29b"


def outline_word(font_bytes: bytes, font: TTFont, word: str, weight: float, start_x: float):
    units_per_em = font["head"].unitsPerEm
    face = hb.Face(font_bytes)
    hb_font = hb.Font(face)
    hb_font.scale = (units_per_em, units_per_em)
    hb_font.set_variations({"wght": weight})

    buffer = hb.Buffer()
    buffer.add_str(word)
    buffer.guess_segment_properties()
    hb.shape(hb_font, buffer, {"kern": True})

    glyph_set = font.getGlyphSet(location={"wght": weight})
    glyph_order = font.getGlyphOrder()
    scale = FONT_SIZE / units_per_em
    cursor_x = start_x
    paths = []

    for index, (info, position) in enumerate(zip(buffer.glyph_infos, buffer.glyph_positions)):
        glyph_name = glyph_order[info.codepoint]
        pen = SVGPathPen(glyph_set)
        glyph_set[glyph_name].draw(pen)
        path_data = pen.getCommands()

        glyph_x = cursor_x + position.x_offset * scale
        glyph_y = BASELINE_Y - position.y_offset * scale
        if path_data:
            paths.append(
                f'<path d="{html.escape(path_data, quote=True)}" '
                f'transform="translate({glyph_x:.5f} {glyph_y:.5f}) '
                f'scale({scale:.9f} {-scale:.9f})"/>'
            )

        cursor_x += position.x_advance * scale
        if index < len(buffer.glyph_infos) - 1:
            cursor_x += LETTER_SPACING

    return paths, cursor_x


def main():
    if not FONT_PATH.is_file():
        raise SystemExit(f"Missing variable font: {FONT_PATH}")

    font_bytes = FONT_PATH.read_bytes()
    font = TTFont(FONT_PATH)

    mask_paths, split_x = outline_word(font_bytes, font, "mask", 600, TEXT_X)
    forge_paths, end_x = outline_word(font_bytes, font, "forge", 400, split_x)
    width = end_x + 1.0

    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" width="{width:.2f}" height="31" viewBox="0 0 {width:.2f} 31">
  <title>maskforge</title>
  <g transform="rotate(-8 12.5 12.5)">
    <rect x="0" y="0" width="11" height="11" rx="2" fill="{ORANGE}"/>
    <rect x="14" y="3" width="11" height="11" rx="2" fill="{ORANGE}" opacity=".52"/>
    <rect x="3" y="14" width="11" height="11" rx="2" fill="{ORANGE}" opacity=".72"/>
    <rect x="14" y="14" width="11" height="11" rx="2" fill="{BONE}" opacity=".9"/>
  </g>
  <g fill="{BONE}">
    {''.join(mask_paths)}
  </g>
  <g fill="{FORGE}">
    {''.join(forge_paths)}
  </g>
</svg>
'''

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(svg, encoding="utf-8")
    print(f"Generated {OUTPUT_PATH}")
    print(f"Canvas: {width:.2f} x 31")
    print("Wordmark: Space Grotesk variable font, mask=600, forge=400, letter-spacing=-0.9px")
    print("Text has been converted to SVG paths; the SVG is transparent and self-contained.")


if __name__ == "__main__":
    main()
