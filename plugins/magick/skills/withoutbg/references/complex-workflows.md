# Complex Workflows

## Strategy Selection

- **Local open-source**: default for privacy, zero cost, offline repeatability, and large batches (model loads once via `--batch` or Python).
- **API mode (`--use-api`)**: only when the user supplies `WITHOUTBG_API_KEY` or explicitly requests Pro quality for hard production cases.
- **Separate work dirs**: keep `inputs/`, `normalized/`, `cutouts/`, `final/`, `preview/`, and `logs/` separate so re-runs never clobber sources.

## Ecommerce Product Flow

1. Normalize mixed sources to sRGB PNG:
   ```bash
   for f in inputs/*; do
     stem=$(basename "$f"); stem=${stem%.*}
     magick "$f" -auto-orient -colorspace sRGB "normalized/${stem}.png"
   done
   ```
2. Batch-run `withoutbg normalized/ --batch --output-dir cutouts --format png --verbose 2>&1 | tee logs/withoutbg.log`.
3. Check alpha min/max and generate checkerboard/white QA previews using [alpha QA loop](../../magick/references/complex-workflows.md#alpha-and-composition-preview-loop) + contact sheet:
   ```bash
   magick montage preview/*-checker.png -geometry 260x260+10+10 -tile 4x preview/contact-sheet.png
   ```
4. Post-process only after preview review (e.g., trim and center on a 2000x2000 canvas with 8% padding):
   ```bash
   for f in cutouts/*.png; do
     magick "$f" -trim +repage -resize 1800x1800\> -background none -gravity center -extent 2000x2000 "final/$(basename "$f" .png)-2000.png"
   done
   ```

## Apparel, Stickers & Hard Cases

- **Apparel/mockups**: remove only the surrounding photo background; never use background removal to reverse-extract a print from a flattened mockup when the original print PNG exists. Inspect sleeves, hairline, hands, and logos on white, black, and checkerboard.
- **White-background stickers/graphics**: semantic models often delete intentional white foreground ink (balls, stars, text) or make distressed textures semi-transparent. Use deterministic `magick` thresholding/chroma-key instead, or diagnose internal holes with a contrast-stretched alpha mask:
  ```bash
  magick cutout.png -alpha extract -auto-level alpha-mask-contrast.png
  ```

## Comparison Tests & Reporting

Keep `normalized/` identical across tools (`withoutbg/` vs. `other/`), verify identical dimensions, `channels=srgba`, `alpha_min=0`, and inspect edge haloing/missing details on checkerboard before claiming success. Report output paths, local vs. API mode, counts passing alpha QA, any `HF_HUB_DISABLE_XET=1` / ONNX override used, and hard cases needing manual review.
