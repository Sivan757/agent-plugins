# Common Commands

## Environment

```bash
uv venv .venv --python 3.12 && uv pip install --python .venv/bin/python withoutbg pillow
.venv/bin/withoutbg --help
```

## Normalize & Probe

CLI supports `.jpg`, `.jpeg`, `.png`, `.bmp`, `.tiff`, and `.webp`. Download remote URLs and convert AVIF/HEIC/EXIF-rotated inputs first:

```bash
magick input.avif -auto-orient -colorspace sRGB -alpha off normalized.png
magick identify -format '%f format=%m size=%wx%h channels=%[channels] colorspace=%[colorspace]\n' normalized.png
```

## Single Image & Batch Folder

```bash
# Single file (omitting --output writes <stem>-withoutbg.png)
withoutbg input.jpg --output output.png --format png --verbose

# Batch folder (loads model once)
mkdir -p out
withoutbg inputs/ --batch --output-dir out --format png --verbose
```

## Python API

Use Python for custom naming, mixed extensions, or reusing one `WithoutBG.opensource()` instance across custom loops:

```python
from pathlib import Path
from withoutbg import WithoutBG

model = WithoutBG.opensource()
for src in sorted(Path("inputs").glob("*")):
    if src.suffix.lower() not in {".jpg", ".jpeg", ".png", ".bmp", ".tiff", ".webp"}:
        continue
    model.remove_background(src).convert("RGBA").save(Path("out") / f"{src.stem}-withoutbg.png")
```

## Download Reliability & Local ONNX Paths

If Hugging Face weight downloads hang or fail:

```bash
export HF_HOME=/abs/path/to/task-cache/huggingface
export HF_HUB_DISABLE_XET=1
withoutbg input.jpg --output output.png --format png --verbose
```

Or point directly to downloaded `withoutbg/focus` ONNX weights:

```bash
export WITHOUTBG_DEPTH_MODEL_PATH=/path/to/depth_anything_v2_vits_slim.onnx
export WITHOUTBG_ISNET_MODEL_PATH=/path/to/isnet.onnx
export WITHOUTBG_MATTING_MODEL_PATH=/path/to/focus_matting_1.0.0.onnx
export WITHOUTBG_REFINER_MODEL_PATH=/path/to/focus_refiner_1.0.0.onnx
```

## API Mode

Only when Pro quality is requested and credentials are provided (prefer env var over `--api-key`):

```bash
export WITHOUTBG_API_KEY='<your-api-key>'
withoutbg input.jpg --use-api --output output.png --format png --verbose
```

## Alpha & Preview QA

```bash
for f in out/*.png; do
  stats=$(magick "$f" -alpha extract -format 'alpha_min=%[fx:minima] alpha_max=%[fx:maxima]' info:)
  echo "$(basename "$f") $stats"
done
```

- `alpha_min=0` and `alpha_max` near `1` confirm real transparent and opaque regions (`alpha_min=1 alpha_max=1` means effectively opaque).
- For checkerboard, white-background previews, and contact sheets, see [alpha & preview QA](../../magick/references/complex-workflows.md#alpha-and-composition-preview-loop) and `magick montage`.
