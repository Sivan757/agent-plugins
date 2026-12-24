# Real-ESRGAN CLI Reference

## Install Or Locate

If `command -v realesrgan-ncnn-vulkan` fails, download the portable archive for the current OS from the [official Real-ESRGAN releases](https://github.com/xinntao/Real-ESRGAN/releases) (for example, `realesrgan-ncnn-vulkan-<date>-macos.zip`), unzip it, and keep the executable beside its `models/` folder. Run it from that directory, or pass `-m <models-dir>`.

## Discovery & Input Probe

Run a portable binary from its `models/` directory or pass `-m /path/to/models`:

```bash
command -v realesrgan-ncnn-vulkan
realesrgan-ncnn-vulkan -h
magick identify -format '%f | %wx%h | res=%x,%y %[units] | channels=%[channels] | bytes=%b\n' input_dir/*.png
magick input.png -alpha extract -threshold 0 -format 'alpha-bbox=%@ full=%wx%h\n' info:
```

## Model Selection

Verify weights present before naming a model (`ls /path/to/models`):

- `realesrgan-x4plus`: default for photos, product images, print artwork, and mixed raster graphics.
- `realesrgan-x4plus-anime`: illustrations, anime, and flat color art.
- `realesr-animevideov3`: video frames / lightweight anime when bundled.
- `realesrnet-x4plus`: lower hallucination / gentler sharpening when available.

Test multiple models on a representative crop before batching if text or logos are present.

## Single Image & Batch Folder

```bash
# Single file
realesrgan-ncnn-vulkan -i input.png -o output-x4.png -n realesrgan-x4plus -s 4 -f png -j 1:2:2

# Batch folder (one process avoids GPU contention)
mkdir -p out-x4
realesrgan-ncnn-vulkan -i input_dir -o out-x4 -n realesrgan-x4plus -s 4 -f png -j 1:2:2
```

Tune `-j load:proc:save` after a baseline (`-j 4:4:4` for many small files, `-j 1:2:2` or `-j 1:1:1` for large images).

## Tile Size & Memory

Omit `-t` or pass `-t 0` for auto tiling. Reduce tile size on large canvases to prevent OOM; increase only after benchmarking:

```bash
realesrgan-ncnn-vulkan -i large.png -o large-x4.png -n realesrgan-x4plus -s 4 -f png -t 256 -j 1:1:1
```

## Same-Size Clarity, Alpha & DPI Restoration

To sharpen at original print dimensions (`<W>x<H>`) without altering the cutout boundary:

```bash
realesrgan-ncnn-vulkan -i print.png -o print-x4.png -n realesrgan-x4plus -s 4 -f png -t 512 -j 1:2:2
magick print-x4.png -resize <W>x<H>! -units PixelsPerInch -density 300 print-clarity.png

# Copy exact original alpha back
magick \( print-clarity.png -alpha off \) \( print.png -alpha extract \) \
  -compose CopyOpacity -composite -units PixelsPerInch -density 300 print-clarity-alpha.png
```

Verify alpha equality (`0 (0)` = identical) and benchmark one file before full batch:

```bash
compare -metric AE \( original.png -alpha extract \) \( output.png -alpha extract \) null:
/usr/bin/time -p realesrgan-ncnn-vulkan -i sample.png -o sample-x4.png -n realesrgan-x4plus -s 4 -f png -j 1:2:2
```
