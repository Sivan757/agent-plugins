---
name: magick
description: >-
  Generate, execute, and verify ImageMagick workflows (conversion, resizing,
  normalization, compositing, mockups, watermarks, chroma-key cutouts, montage,
  PDF/SVG rasterization, and alpha/visual QA). Use when the user asks to resize,
  crop, composite, watermark, annotate, or rasterize images and PDF/SVG files
  with ImageMagick.
---

# Magick

Use ImageMagick for deterministic geometry, color, compositing, metadata, and rasterization. Prefer small verified passes over one fragile command when composing or normalizing assets.

## Route By Task

- **Common operations**: [references/common-commands.md](references/common-commands.md) — probe, convert, resize, normalize, flatten, watermark, montage, compare, PDF/SVG, metadata.
- **Complex workflows**: [references/complex-workflows.md](references/complex-workflows.md) — alpha/checkerboard QA, chroma-key cutouts & defringing, apparel mockups, delegate/policy troubleshooting.

## Standard Workflow

1. **Check version, delegates, and inputs** first:

   ```bash
   magick -version
   magick -list format | grep -E 'WEBP|AVIF|HEIC|PDF|SVG|JXL'
   magick identify -format 'format=%m size=%wx%h channels=%[channels] colorspace=%[colorspace] bytes=%b\n' input.png
   ```
2. **Process** (respect left-to-right operation order; write to a new path or `mogrify -path out/`):

   ```bash
   magick input.jpg -auto-orient -strip -quality 85 output.webp
   ```
3. **Verify** dimensions, channels, alpha bounds, and visual previews (checkerboard + white for transparency):

   ```bash
   test -s output.png && magick identify -format 'format=%m size=%wx%h channels=%[channels] colorspace=%[colorspace] bytes=%b\n' output.png
   magick output.png -alpha extract -format 'alpha_min=%[fx:minima] alpha_max=%[fx:maxima]\n' info:
   ```

## ImageMagick Gotchas

- **IM7 vs. IM6 binaries**: ImageMagick 7 unifies tools under `magick` (`magick identify`, `magick compare`, `magick montage`, `magick mogrify`); IM6 uses standalone `convert`/`identify` and lacks the `magick` wrapper. Check `magick -version` before scripting.
- **Operation order matters**: read inputs before operators; run `-auto-orient` *before* `-resize`/`-crop`; use `-density 300` *before* reading PDF/SVG inputs.
- **Shell & geometry escaping**: escape sub-pipelines `\( ... \)` and shrink-only `>` (`1200x1200\>` or quoted `'1200x1200>'`) so the shell does not treat `>` as file redirection.
- **Flattening alpha for JPEG**: JPEG cannot store alpha; always pass `-background white -alpha remove -alpha off` before saving `.jpg` to avoid black or undefined backgrounds.
- **Delegate & policy blocks**: PDF/SVG/HEIC/AVIF/JXL failures usually mean a missing delegate (`magick -list configure`) or Ghostscript/PDF restrictions in `policy.xml`, not bad syntax.
- **`mogrify` in-place hazard**: `magick mogrify` overwrites input files by default; always pass `-path out/` unless in-place modification is intended.
- **DPI vs. pixels**: `-units PixelsPerInch -density 300` only updates metadata; combine with `-resize` or `real-esrgan` when pixel count must increase.

## Boundaries

- Use **ImageMagick** for deterministic transforms, padding, resizing, compositing, metadata, and flat chroma-key cutouts (where semantic AI removal would erode distressed ink or letter counters).
- Use `withoutbg` for semantic foreground removal (photos, people, apparel, products) and `real-esrgan` for neural super-resolution; chain `magick` around them for normalization, alpha restoration, and QA.
