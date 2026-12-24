---
name: withoutbg
description: >-
  Run and verify withoutbg AI background removal (local open-source or Pro API)
  for transparent PNG/WebP cutouts of photos, products, people, and apparel,
  with alpha and visual QA. Use when the user asks to remove an image background
  or make a transparent cutout of a photo, product, person, or apparel.
---

# withoutbg

Use `withoutbg` for semantic foreground extraction. Prefer transparent PNG output unless the user explicitly asks to flatten onto a background.

## Route By Task

- **Common commands**: [references/common-commands.md](references/common-commands.md) — install, input normalization, single/batch CLI, Python API, `HF_HUB_DISABLE_XET=1` / local ONNX paths, API mode.
- **Complex workflows**: [references/complex-workflows.md](references/complex-workflows.md) — local vs. API strategy, ecommerce/apparel/sticker flows, internal-alpha heatmaps, comparisons.

## Standard Workflow

1. **Probe & normalize inputs**: CLI accepts `.jpg`, `.jpeg`, `.png`, `.bmp`, `.tiff`, `.webp`; convert AVIF/HEIC/EXIF-rotated files to sRGB PNG with `magick` first:

   ```bash
   magick input.avif -auto-orient -colorspace sRGB -alpha off normalized.png
   ```

2. **Run background removal** (use `--batch` or Python API for folders so ONNX weights load once):

   ```bash
   withoutbg input.jpg --output output.png --format png --verbose
   ```

3. **Verify real transparency & visual QA**: check both `channels=srgba` and `alpha_min=0`, then preview on checkerboard and white (see [alpha QA loop](../magick/references/complex-workflows.md#alpha-and-composition-preview-loop)):

   ```bash
   magick identify -format 'format=%m size=%wx%h channels=%[channels]\n' output.png
   magick output.png -alpha extract -format 'alpha_min=%[fx:minima] alpha_max=%[fx:maxima]\n' info:
   ```

## withoutbg Gotchas

- **JPG output destroys alpha**: `--format jpg` flattens transparency onto white; always pass `--format png` (or `webp`) when cutouts need alpha.
- **`srgba` does not prove transparency**: an opaque image can still carry an alpha channel (`alpha_min=1`); confirm `alpha_min=0` and visually spot-check halos/edges.
- **Hugging Face download hangs**: local mode pulls weights on first run; if it stalls, retry with `HF_HUB_DISABLE_XET=1`, set `HF_HOME`, or pass pre-downloaded `WITHOUTBG_*_MODEL_PATH` env vars.
- **API mode**: use `--use-api` with `WITHOUTBG_API_KEY` only when the user explicitly requests Pro quality or supplies credentials (never inline `--api-key`).

## Boundaries

- Use **`withoutbg`** for photos, products, people, and apparel.
- Switch to **`magick`** chroma-key/thresholding for flat-key POD/sticker graphics, distressed ink, or white-on-white art where semantic removal erodes foreground detail; hand off glass, smoke, or damaged fine hair to manual/alternate review.
