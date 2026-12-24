---
name: real-esrgan
description: >-
  Run and verify local Real-ESRGAN super-resolution and clarity enhancement via
  realesrgan-ncnn-vulkan paired with ImageMagick for alpha, DPI metadata,
  canvas placement, and visual QA. Use when the user asks to upscale, enlarge,
  or enhance the clarity of photos, illustrations, product art, or cutouts.
---

# Real-ESRGAN

Use `realesrgan-ncnn-vulkan` for perceptual super-resolution of photos, illustrations, product art, AI images, and cutouts. It synthesizes texture and is **not** mathematically lossless.

## Route By Task

- **CLI & flags**: [references/cli.md](references/cli.md) — binary/model discovery, tiling, thread tuning, alpha comparison, speed benchmarks.
- **Pipelines**: [references/pipelines.md](references/pipelines.md) — cutout-to-canvas vs. direct-canvas flows, alpha/DPI restoration, comparison matrix, QA.

## Standard Workflow

1. **Probe binary, models, and input** (dimensions, density, alpha):

   ```bash
   command -v realesrgan-ncnn-vulkan && realesrgan-ncnn-vulkan -h
   magick identify -format 'format=%m size=%wx%h res=%x,%y %[units] channels=%[channels] bytes=%b\n' input.png
   ```

   If `realesrgan-ncnn-vulkan` is missing, follow [Install Or Locate](references/cli.md#install-or-locate) before claiming upscaled output.
2. **Choose target & model**: for a large print canvas built from a small cutout, upscale the **cutout first** and place it via `magick`, rather than upscaling the enlarged canvas.
3. **Run to a new path**:

   ```bash
   realesrgan-ncnn-vulkan -i input.png -o output-x4.png -n realesrgan-x4plus -s 4 -f png -j 1:2:2
   ```
4. **Restore DPI/alpha & verify**: reapply `-units PixelsPerInch -density 300` (and copy original alpha if exact cutout bounds matter), then verify dimensions, alpha diff, and sample crops:

   ```bash
   test -s output-x4.png && magick identify -format 'format=%m size=%wx%h res=%x,%y %[units] channels=%[channels]\n' output-x4.png
   ```

## Real-ESRGAN Gotchas

- **Model & scale selection**: `realesrgan-x4plus` for photos/print; `realesrgan-x4plus-anime` for flat illustrations/anime; `realesrnet-x4plus` (when bundled) for less aggressive sharpening. `-s 2` may still execute an x4 model internally depending on the weights — benchmark before assuming 2x is faster.
- **Portable `models/` path**: run from the directory containing `models/` or pass `-m /path/to/models`.
- **Tiling & GPU memory**: 4x scale = 16x pixels. Large images can OOM; pass `-t 256 -j 1:1:1` to reduce VRAM pressure, and run one directory batch (`-i in_dir -o out_dir`) instead of competing GPU processes.
- **Alpha & DPI loss**: Real-ESRGAN drops DPI metadata and can alter semi-transparent edges; restore density with `magick` and copy original alpha via `-compose CopyOpacity` when cutout edges must stay exact.

## Boundaries

- Use **ImageMagick** instead for DPI-only changes, format conversion, deterministic resizing, pixel art, QR codes, barcodes, masks, or technical line work.
- Require manual/alternate handling when small text, logos, product labels, legal marks, or faces must stay faithful without AI hallucination.
