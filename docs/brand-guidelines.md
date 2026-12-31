# Quipulo brand guidelines

## Logo

The Quipulo mark is **Tied Q**: a rounded-square task card whose loop pulls out into a Q-shaped cord tail.

| File | Use |
| --- | --- |
| `docs/assets/brand/quipulo-logo-horizontal-color.svg` | Primary horizontal lockup: red mark + ink wordmark on light backgrounds (website, light surfaces; the README header uses the mark-only SVG) |
| `docs/assets/brand/quipulo-logo-horizontal-mono.svg` | One-colour lockup for documents, embossing, single-ink print |
| `docs/assets/brand/quipulo-logo-horizontal-white.svg` | Reversed lockup on dark or brand-red backgrounds |
| `docs/assets/brand/quipulo-logo-stacked-color.svg` · `-mono.svg` | Square / stacked layouts |
| `docs/assets/brand/quipulo-mark-color.svg` · `-mono.svg` · `-white.svg` | Symbol only: README header, dock icon, avatar |
| `docs/assets/brand/quipulo-wordmark-ink.svg` · `quipulo-wordmark-mono.svg` | Wordmark only |
| `docs/assets/brand/quipulo-app-icon.svg` · `quipulo-app-icon-512.png` | App icon / social avatar |
| `apps/plugin/icon.png`, `apps/app/assets/icon.png` | Runtime plugin / app raster icons |

All logo assets are outlined vector paths with no text, filters, or gradients. Regenerate the full set with:

```bash
python3 scripts/make-brand-assets.py
```

The generator needs `fontTools`, `rsvg-convert`, and Noto Sans Medium (SIL OFL 1.1). The wordmark is outlined from Noto Sans Medium; runtime assets have no font dependency.

## Colour

| Token | HEX | RGB | Use |
| --- | --- | --- | --- |
| Brand Red | `#DB4C3F` | 219 76 63 | Mark on light, app-icon tile, primary accent |
| Ink | `#1F2328` | 31 35 40 | Wordmark, monochrome logo, dark text |
| Paper | `#FFFFFF` | 255 255 255 | Backgrounds, reversed mark on Brand Red |

The logo uses at most two colours: Brand Red and Ink (or white when reversed). Contrast against white: Brand Red **4.1 : 1**, Ink **15.8 : 1**. Do not rely on colour alone: the mono variants must remain legible.

## Clear space and minimum size

- **Clear space:** keep at least **x** clear on all sides of the logo, where **x** is the width of the cord tail (32 units in the 256-unit symbol viewBox, about 1/6 of the mark's visual width).
- **Minimum sizes:**
  - Symbol: **16 px** height on screen, **6 mm** in print.
  - Horizontal lockup: **120 px** wide on screen, **24 mm** in print.
  - Stacked lockup: **80 px** wide on screen, **16 mm** in print.
- The symbol must remain a near-square footprint; do not crop the tail or stretch the loop.

## Misuse

Do not:
- recolour parts of the mark or wordmark outside Brand Red / Ink / white;
- add gradients, shadows, outlines, glow, bevels, or extra geometry inside the loop;
- rotate, skew, condense, or rearrange the mark relative to the wordmark;
- place Brand Red on low-contrast mid-tone backgrounds without switching to a white or ink variant;
- replace the outlined wordmark with live type in production files;
- reuse the retired character-glyph tile.

## Typography

- Wordmark: Noto Sans Medium outlines, tightened tracking; shown at the exact proportions in the SVG kit. Noto Sans is licensed under the SIL Open Font License 1.1.
- Product UI typography follows SiYuan themes rather than bundling a second brand font.
