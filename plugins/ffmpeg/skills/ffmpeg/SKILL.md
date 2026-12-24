---
name: ffmpeg
description: >-
  Generate, execute, and verify FFmpeg and ffprobe commands for video, audio,
  and image processing (transcode, trim, crop, scale, filtergraphs, concat,
  HLS, audio extraction/mixing, GIF/WebP/APNG, metadata). Use when the user
  asks to convert, compress, trim, extract, or inspect media files, or to edit
  video, audio, or images with FFmpeg.
---

# FFmpeg

Prefer small, verified passes over a single fragile mega-command for multi-stage media pipelines.

## Route By Domain

- **Video**: [references/video.md](references/video.md) — compression, transcoding, trimming, scaling, cropping, watermarks, concat, HLS, removing audio, metadata.
- **Audio**: [references/audio.md](references/audio.md) — extracting audio from video, format conversion, denoising, loudness normalization, trimming, merging, mixing, metadata.
- **Image & sequences**: [references/image.md](references/image.md) — frame/cover extraction, image-to-video, resize/crop/convert, palette GIF, animated WebP/APNG, metadata.

## Standard Workflow

1. **Probe inputs** before choosing codecs or filters:

   ```bash
   ffprobe -v error -show_format -show_streams -print_format json input.mp4
   ```

2. **Copy vs. transcode**: use `-c copy` (or `-c:a copy`) for container remuxing, stream extraction, or keyframe-aligned cuts; transcode whenever applying filters, changing dimensions/sample rate, or fixing player compatibility.
3. **Map & filter intentionally** using the rules below.
4. **Verify output** (non-empty file, stream count, codecs, dimensions, duration, orientation):

   ```bash
   test -s output.mp4 && ffprobe -v error -show_format -show_streams -print_format json output.mp4
   ```

## FFmpeg Gotchas

- **Suppress noisy banners/progress**: always pass `-hide_banner -loglevel error -nostats` (or `-loglevel warning`) to `ffmpeg` and `-v error` to `ffprobe` so stderr stays clean instead of dumping build configuration banners.

- **Input vs. output `-ss`**: `-ss` *before* `-i` seeks fast by keyframe (with `-c copy`, cuts snap to keyframes; with re-encoding, fast-seeks then decodes accurately). `-ss` *after* `-i` decodes from frame 0 (frame-accurate, much slower).
- **Option placement**: input options apply only to the immediately following `-i`; output options go after all `-i` inputs and before the output path; filtergraphs precede codec options that consume them.
- **Explicit `-map`**: implicit selection picks only one "best" stream per type and drops extra audio/subtitle tracks. Use `-map 0:v:0 -map 0:a?` (`?` avoids failing on silent video) or `-map 0` to keep all streams; use `-vn`/`-an`/`-sn` to drop stream types.
- **Rotation metadata**: `-c copy` preserves display-matrix rotation tags; transcoding auto-rotates pixels and strips the tag (verify orientation afterward; pass `-noautorotate` before `-i` to disable).
- **Web/QuickTime MP4 compatibility**: pass `-pix_fmt yuv420p` (PNG/RGB or 10-bit sources otherwise encode to `yuv444p`/`yuv420p10le`, rejected by browsers/QuickTime) and `-movflags +faststart` (moves `moov` atom to file start).
- **Even dimensions for H.264/H.265**: `yuv420p` fails on odd width/height; use `scale=1280:-2` (divisible by 2) instead of `-1`.
- **Concat demuxer vs. filter**: `-f concat -safe 0 -c copy` requires identical codec, resolution, fps, and timebase; mismatched inputs require `filter_complex` normalization (`scale`, `fps=`, `pix_fmt`, `setpts=PTS-STARTPTS`) + `concat=`.
- **Audio mixing & loudness**: `amix` defaults to `normalize=1` (dividing gain by input count); pass `normalize=0` to preserve track levels.
- **CRF vs. bitrate**: default to CRF (`-crf 23` `libx264`, `28` `libx265`); use constrained/2-pass bitrate only for strict file-size caps or ABR ladders.
- **Filtergraph escaping**: inside `-vf`/`-filter_complex`, colons, commas, and single quotes in `drawtext` text or `subtitles=` paths must be escaped (or read text via `textfile=`).

## Multi-Pass Composition

For multi-input layouts or timed overlays, split into verifiable passes (`probe -> normalize inputs -> compose partials -> encode -> verify`) and test expressions on short clips (`-t 3`) before rendering the full timeline.

## Boundaries

Keep FFmpeg for deterministic stream ops, batch processing, and mathematical filtergraph motion/overlays; switch to a dedicated compositor or NLE when the task needs interactive keyframes, rotoscoped masks, or subjective design iteration.
