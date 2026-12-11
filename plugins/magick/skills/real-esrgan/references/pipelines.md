# Real-ESRGAN Pipelines

## Small Cutout To Print Canvas

When a 300 DPI print canvas was built by enlarging a small cutout, enhance the cutout first, then place it into the target canvas (`<W>x<H>`, bbox `<bbox_w>x<bbox_h>+<x>+<y>`):

```bash
# 1. Inspect bbox on existing print canvas (if matching an existing layout)
magick print-300dpi/item.png -alpha extract -threshold 0 -format 'bbox=%@ full=%wx%h\n' info:

# 2. Upscale cutout folder
realesrgan-ncnn-vulkan -i cutouts -o cutouts-x4 -n realesrgan-x4plus -s 4 -f png -j 1:2:2

# 3. Place onto transparent print canvas
magick -size <W>x<H> canvas:none \
  \( cutouts-x4/item.png -trim +repage -resize <bbox_w>x<bbox_h>! \) \
  -geometry +<x>+<y> -compose over -composite \
  -units PixelsPerInch -density 300 item-cutout-x4-print.png

# 4. Optional: restore exact original print alpha
magick \( item-cutout-x4-print.png -alpha off \) \( print-300dpi/item.png -alpha extract \) \
  -compose CopyOpacity -composite -units PixelsPerInch -density 300 item-cutout-x4-alpha.png
```

## Direct Print-Canvas Clarity

Use only when the full-size raster already carries fine detail worth enhancing:

1. `realesrgan-ncnn-vulkan -i print.png -o print-x4.png -n realesrgan-x4plus -s 4 -f png -t 512 -j 1:2:2`
2. Downsample back to `<W>x<H>!` with `-units PixelsPerInch -density 300` and optionally restore original alpha via `-compose CopyOpacity`.

## Comparison Matrix & QA

Compare candidates at **identical final dimensions and alpha boundary**:
- `A`: original cutout -> deterministic `magick` resize
- `B`: cutout -> Real-ESRGAN x4 -> print canvas
- `C`: print canvas -> Real-ESRGAN x4 -> downsample to `<W>x<H>`
- `D`: print canvas -> deterministic unsharp only

Inspect crops on: small text/numbers, logos/badges, transparent halos (see [checkerboard QA](../../magick/references/complex-workflows.md#alpha-and-composition-preview-loop)), high-contrast outlines, and flat regions where synthetic texture appears.

## Failure Modes & Batch Discipline

- Changing DPI alone does not add detail.
- Enhancing an already-upscaled canvas often sharpens interpolation artifacts and takes minutes per file.
- `-s 2` may still run an x4 model internally; benchmark 1–2 files (recording dimensions, tile, `-j`, elapsed seconds) before launching a full folder.
- Keep outputs in separate named directories (`cutouts-x4/`, `print-x4/`, `final-300dpi/`, `logs/`).
