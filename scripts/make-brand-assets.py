#!/usr/bin/env python3
"""Generate every Quipulo brand asset from one source of truth.

Brand mark: "Tied Q" — a rounded-square task card whose loop pulls out into a
Q-shaped cord tail. The mark is red #DB4C3F, ink is #1F2328, paper is #FFFFFF.

Generated outputs:
  docs/assets/brand/quipulo-*.svg        logo kit (lockups, marks, wordmark, app icon)
  docs/assets/brand/quipulo-app-icon-512.png
  apps/plugin/icon.png                   SiYuan plugin icon
  apps/plugin/src/plugin/iconMark.ts     inline SVG paths for the SiYuan dock/tab/menu icon
  apps/app/assets/{icon,android-icon-*,splash-icon}.png

Usage:
  python3 scripts/make-brand-assets.py

Requirements: Python 3, fontTools, rsvg-convert, and Noto Sans Medium
(SIL OFL 1.1) at /usr/share/fonts/noto/NotoSans-Medium.ttf.
"""

from __future__ import annotations

import math
from pathlib import Path
import re
import subprocess

from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parent.parent
BRAND = "#DB4C3F"
INK = "#1F2328"
WHITE = "#FFFFFF"
FONT = "/usr/share/fonts/noto/NotoSans-Medium.ttf"

# Canonical symbol geometry in a 256 x 256 viewBox.
# Rounded-square loop: outer 168 x 168 at (35, 26), inner counter 104 x 104 at (67, 58).
RING_PATH = (
    "M 95 26 H 143 A 60 60 0 0 1 203 86 V 134 A 60 60 0 0 1 143 194 H 95 "
    "A 60 60 0 0 1 35 134 V 86 A 60 60 0 0 1 95 26 Z "
    "M 95 58 H 143 A 28 28 0 0 1 171 86 V 134 A 28 28 0 0 1 143 162 H 95 "
    "A 28 28 0 0 1 67 134 V 86 A 28 28 0 0 1 95 58 Z"
)


def capsule_path(p1: tuple[float, float], p2: tuple[float, float], radius: float) -> str:
    """Filled capsule outline between two centre-line points."""
    dx = p2[0] - p1[0]
    dy = p2[1] - p1[1]
    length = math.hypot(dx, dy)
    ux, uy = dx / length, dy / length
    nx, ny = -uy, ux

    def pt(p: tuple[float, float], side: float) -> tuple[float, float]:
        return (p[0] + side * radius * nx, p[1] + side * radius * ny)

    a1, b1 = pt(p1, 1), pt(p2, 1)
    b2, a2 = pt(p2, -1), pt(p1, -1)
    return (
        f"M {a1[0]:.2f} {a1[1]:.2f} L {b1[0]:.2f} {b1[1]:.2f} "
        f"A {radius} {radius} 0 0 0 {b2[0]:.2f} {b2[1]:.2f} "
        f"L {a2[0]:.2f} {a2[1]:.2f} "
        f"A {radius} {radius} 0 0 0 {a1[0]:.2f} {a1[1]:.2f} Z"
    )


# Cord tail: 60-degree straight pull from the lower-right loop edge.
TAIL_PATH = capsule_path((179.0, 158.0), (205.0, 203.0), 16.0)

# Visual bounds of the canonical mark inside the 256 viewBox.
MARK_BOUNDS = (35.0, 26.0, 221.0, 219.0)


def mark_group(fill: str) -> str:
    return (
        f'<path fill="{fill}" fill-rule="evenodd" d="{RING_PATH}"/>'
        f'<path fill="{fill}" d="{TAIL_PATH}"/>'
    )


def mark_svg(fill: str, title: str) -> str:
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256" '
        'role="img" aria-labelledby="title">\n'
        f'  <title id="title">{title}</title>\n'
        f'  {mark_group(fill)}\n'
        "</svg>\n"
    )


def mark_transform(cx: float, cy: float, target_height: float) -> str:
    """Transform placing the mark's visual bbox centre at (cx, cy) with the requested visual height."""
    x0, y0, x1, y1 = MARK_BOUNDS
    scale = target_height / (y1 - y0)
    mx, my = (x0 + x1) / 2, (y0 + y1) / 2
    tx, ty = cx - mx * scale, cy - my * scale
    return f"translate({tx:.2f} {ty:.2f}) scale({scale:.5f})"


def outlined_word(text: str, font_path: str, target_height: float, tracking: float) -> tuple[str, float, float]:
    """Outline a wordmark with the glyph bounds normalized to x=0..W, y=0..H."""
    font = TTFont(font_path)
    glyph_set = font.getGlyphSet()
    cmap = font.getBestCmap()
    hmtx = font["hmtx"]
    x = 0.0
    items = []
    bbox = None
    for ch in text:
        name = cmap[ord(ch)]
        glyph = glyph_set[name]
        pen = BoundsPen(glyph_set)
        glyph.draw(pen)
        if pen.bounds:
            b = pen.bounds
            box = [b[0] + x, b[1], b[2] + x, b[3]]
            bbox = box if bbox is None else [
                min(bbox[0], box[0]), min(bbox[1], box[1]),
                max(bbox[2], box[2]), max(bbox[3], box[3]),
            ]
        items.append((glyph, x))
        x += hmtx[name][0] + tracking
    if bbox is None:
        raise ValueError("wordmark has no glyph outlines")
    xmin, ymin, xmax, ymax = bbox
    scale = target_height / (ymax - ymin)
    width = (xmax - xmin) * scale
    parts = []
    for glyph, dx in items:
        pen = SVGPathPen(None)
        glyph.draw(TransformPen(
            pen,
            (scale, 0, 0, -scale, -(xmin - dx) * scale, ymax * scale),
        ))
        parts.append(pen.getCommands())
    def rounded(match: re.Match[str]) -> str:
        value = round(float(match.group()), 2)
        text = f"{value:.2f}".rstrip("0").rstrip(".")
        return "0" if text in ("", "-0") else text

    path = re.sub(r"-?\d+\.\d+", rounded, " ".join(parts))
    return path, width, target_height


WORD_D, WORD_W, WORD_H = outlined_word("quipulo", FONT, 108.0, 8.0)


def horizontal_lockup(symbol_fill: str, word_fill: str, title: str) -> str:
    margin = 24.0
    symbol_height = 164.0
    x0, y0, x1, y1 = MARK_BOUNDS
    symbol_scale = symbol_height / (y1 - y0)
    symbol_width = (x1 - x0) * symbol_scale
    symbol_tx = margin - x0 * symbol_scale
    symbol_ty = (256.0 - symbol_height) / 2 - 2.0 - y0 * symbol_scale
    gap = 36.0
    word_x = margin + symbol_width + gap
    word_y = (256.0 - WORD_H) / 2
    width = math.ceil(word_x + WORD_W + margin)
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {width} 256" '
        f'width="{width}" height="256" role="img" aria-labelledby="title">\n'
        f'  <title id="title">{title}</title>\n'
        f'  <g transform="translate({symbol_tx:.2f} {symbol_ty:.2f}) scale({symbol_scale:.5f})">{mark_group(symbol_fill)}</g>\n'
        f'  <g transform="translate({word_x:.2f} {word_y:.2f})"><path fill="{word_fill}" d="{WORD_D}"/></g>\n'
        "</svg>\n"
    )


def stacked_lockup(symbol_fill: str, word_fill: str, title: str) -> str:
    scale = 0.8125
    symbol_tx, symbol_ty = 180.0 - 128.0 * scale, 121.0 - 122.5 * scale
    word_h = 76.0
    word_scale = word_h / WORD_H
    word_w = WORD_W * word_scale
    word_x = (360.0 - word_w) / 2
    word_y = 224.0
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 336" width="360" height="336" '
        'role="img" aria-labelledby="title">\n'
        f'  <title id="title">{title}</title>\n'
        f'  <g transform="translate({symbol_tx:.2f} {symbol_ty:.2f}) scale({scale})">{mark_group(symbol_fill)}</g>\n'
        f'  <g transform="translate({word_x:.2f} {word_y:.2f}) scale({word_scale:.5f})">'
        f'<path fill="{word_fill}" d="{WORD_D}"/></g>\n'
        "</svg>\n"
    )


def wordmark_svg(fill: str, title: str) -> str:
    margin = 24.0
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {WORD_W + 2 * margin:.1f} {WORD_H + 2 * margin:.1f}" '
        f'width="{WORD_W + 2 * margin:.1f}" height="{WORD_H + 2 * margin:.1f}" role="img" aria-labelledby="title">\n'
        f'  <title id="title">{title}</title>\n'
        f'  <g transform="translate({margin:.1f} {margin:.1f})"><path fill="{fill}" d="{WORD_D}"/></g>\n'
        "</svg>\n"
    )


def app_icon_svg() -> str:
    transform = mark_transform(128.0, 128.0, 142.0)
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256" '
        'role="img" aria-labelledby="title">\n'
        '  <title id="title">Quipulo app icon</title>\n'
        f'  <rect width="256" height="256" rx="56" fill="{BRAND}"/>\n'
        f'  <g transform="{transform}">{mark_group(WHITE)}</g>\n'
        "</svg>\n"
    )


def white_mark_svg(size: int, target_height: float) -> str:
    transform = mark_transform(size / 2, size / 2, target_height)
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" width="{size}" height="{size}">\n'
        f'  <g transform="{transform}">{mark_group(WHITE)}</g>\n'
        "</svg>\n"
    )


def write(path: str, content: str) -> None:
    target = ROOT / path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(content, encoding="utf-8")
    print(f"  svg     {path}")


def render_png(svg_text: str, path: str, width: int, height: int) -> None:
    target = ROOT / path
    target.parent.mkdir(parents=True, exist_ok=True)
    result = subprocess.run(
        ["rsvg-convert", "-w", str(width), "-h", str(height), "-o", str(target), "-"],
        input=svg_text.encode("utf-8"),
        check=True,
        capture_output=True,
    )
    if result.stderr:
        print(result.stderr.decode("utf-8", "replace").strip())
    print(f"  png     {path}")


def main() -> None:
    print("Generating brand assets for Tied Q:")

    write("docs/assets/brand/quipulo-logo-horizontal-color.svg",
          horizontal_lockup(BRAND, INK, "Quipulo logo"))
    write("docs/assets/brand/quipulo-logo-horizontal-mono.svg",
          horizontal_lockup(INK, INK, "Quipulo logo — monochrome"))
    write("docs/assets/brand/quipulo-logo-horizontal-white.svg",
          horizontal_lockup(WHITE, WHITE, "Quipulo logo — white"))
    write("docs/assets/brand/quipulo-logo-stacked-color.svg",
          stacked_lockup(BRAND, INK, "Quipulo stacked logo"))
    write("docs/assets/brand/quipulo-logo-stacked-mono.svg",
          stacked_lockup(INK, INK, "Quipulo stacked logo — monochrome"))
    write("docs/assets/brand/quipulo-mark-color.svg",
          mark_svg(BRAND, "Quipulo mark"))
    write("docs/assets/brand/quipulo-mark-mono.svg",
          mark_svg(INK, "Quipulo mark — monochrome"))
    write("docs/assets/brand/quipulo-mark-white.svg",
          mark_svg(WHITE, "Quipulo mark — white"))
    write("docs/assets/brand/quipulo-wordmark-ink.svg",
          wordmark_svg(INK, "Quipulo wordmark"))
    write("docs/assets/brand/quipulo-wordmark-mono.svg",
          wordmark_svg(INK, "Quipulo wordmark — monochrome"))
    write("docs/assets/brand/quipulo-app-icon.svg", app_icon_svg())
    render_png(app_icon_svg(), "docs/assets/brand/quipulo-app-icon-512.png", 512, 512)

    icon_mark = (
        "/** Generated by scripts/make-brand-assets.py — Tied Q inline symbol paths. */\n"
        f'export const QUIPULO_ICON_RING_PATH = "{RING_PATH}";\n'
        f'export const QUIPULO_ICON_TAIL_PATH = "{TAIL_PATH}";\n'
    )
    target = ROOT / "apps/plugin/src/plugin/iconMark.ts"
    target.write_text(icon_mark, encoding="utf-8")
    print("  source  apps/plugin/src/plugin/iconMark.ts")

    icon = app_icon_svg()
    render_png(icon, "apps/app/assets/icon.png", 1024, 1024)
    render_png(icon, "apps/plugin/icon.png", 160, 160)

    foreground = white_mark_svg(1024, 500.0)
    render_png(foreground, "apps/app/assets/android-icon-foreground.png", 1024, 1024)
    render_png(foreground, "apps/app/assets/android-icon-monochrome.png", 1024, 1024)
    render_png(white_mark_svg(1024, 620.0), "apps/app/assets/splash-icon.png", 1024, 1024)


if __name__ == "__main__":
    main()
