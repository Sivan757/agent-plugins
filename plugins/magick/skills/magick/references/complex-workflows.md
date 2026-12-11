# Complex ImageMagick Workflows

Patterns for visual QA, multi-pass composition, chroma-key cutouts, apparel mockups, and delegate troubleshooting.

## Alpha And Composition Preview Loop

Verify both mechanical alpha bounds (`channels=srgba` and `alpha_min=0` — an alpha channel alone does not prove any pixel is transparent) and visual appearance on checkerboard and white:

```bash
magick output.png -alpha extract -format 'alpha_min=%[fx:minima] alpha_max=%[fx:maxima]\n' info:
read w h < <(magick identify -format '%w %h' output.png)
magick -size "${w}x${h}" pattern:checkerboard output.png -compose over -composite preview-checker.png
magick output.png -background white -alpha remove -alpha off preview-white.jpg
```

## Chroma-Key Cutout & Edge-Defringe Pattern

For flat-background graphic sheets (e.g., pure magenta `#FF00FF` key, optional `#00FF00` grid dividers), prefer deterministic RGB keying over semantic AI removal, which can erase distressed ink or letter counters.

1. **Crop out grid dividers first** (e.g., split multi-panel sheets with `-crop <w>x<h>+<x>+<y> +repage` minus a few pixels of margin).
2. **Build alpha directly from RGB** rather than plain `-fuzz` or stale saved masks: compressed edges contain dark/near-key fringe pixels. Match key-dominant channels via `-alpha set -channel A -fx "<key_expr>" +channel` (e.g., high R & B over G for magenta, high G over R & B for green), then `-trim +repage -bordercolor none -border 24`.
3. **Defringe residual key halo on the edge band**:
   - Extract alpha (`-alpha extract`), dilate the background mask (`-negate -morphology Dilate Disk:2`), and intersect with foreground alpha to isolate only the ~2px edge zone.
   - Mask to pixels in that edge zone still matching residual key color.
   - Sample clean neighbor RGB (`-alpha off -statistic median 5x5 -blur 0x1.2`), composite only onto those edge-zone key pixels, and soften their alpha (e.g., `0.55`) before re-attaching with `-compose CopyOpacity`.
4. **Verify**: inspect `preview-checker.png` and count any remaining visible key-colored pixels (`u.a>0` matching key predicate) before delivery; tune thresholds conservatively if the artwork contains reds/purples/navy.

## Clothing Print Overlay Workflow

1. Normalize blank garment and print PNG (preserve the original print PNG rather than reverse-extracting from a flattened photo).
2. Position and blend (`over` for opaque prints, `multiply` for dark line art on light fabric):
   ```bash
   magick blank-shirt.png \( print.png -resize 360x360 \) \
     -geometry +320+410 -compose multiply -composite mockup.png
   ```
3. For realistic fabric folds, perspective, or displacement maps, use a dedicated mockup/PSD workflow rather than a single ImageMagick command.

## Validation & Troubleshooting

- **Before delivery**: `test -s output.png`, check `identify -format 'format=%m size=%wx%h channels=%[channels] colorspace=%[colorspace] bytes=%b\n'`, and run `magick compare -metric RMSE before.png after.png diff.png` when comparing passes.
- **PDF blocked/fails**: check Ghostscript delegate and `policy.xml` (PDF reads are often disabled by policy); rasterize single pages with `input.pdf[0]`.
- **SVG mismatch**: renderer depends on build (`rsvg`, `cairo`, or internal); rasterize at higher `-density` before `-resize` down.
- **HEIC/AVIF/WebP/JXL fails**: verify read/write support in `magick -list format`.
- **Unexpected format**: ImageMagick infers format from the extension; prefix with `png:` or `jpg:` when needed.
- **Large images / OOM**: resize early, drop `-verbose` in batches, and bound resources with `-limit memory` / `-limit map`.
