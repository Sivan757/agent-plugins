# Video Processing

Probe inputs with `ffprobe` first and verify outputs afterward. For audio extraction see [audio.md](audio.md); for frame/cover extraction see [image.md](image.md).

Compress for web-compatible MP4:

```bash
ffmpeg -hide_banner -loglevel error -nostats -i input.mp4 -map 0:v:0 -map 0:a? -c:v libx264 -crf 23 -preset medium -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart output.mp4
```

Transcode video codec while preserving optional audio:

```bash
ffmpeg -hide_banner -loglevel error -nostats -i input.mov -map 0:v:0 -map 0:a? -c:v libx265 -crf 28 -preset medium -c:a copy output.mp4
```

Remux without re-encoding:

```bash
ffmpeg -hide_banner -loglevel error -nostats -i input.mkv -map 0 -c copy output.mp4
```

Trim or clip (fast keyframe copy vs. frame-accurate re-encode):

```bash
ffmpeg -hide_banner -loglevel error -nostats -ss 00:00:10 -to 00:00:30 -i input.mp4 -map 0 -c copy clip.mp4
ffmpeg -hide_banner -loglevel error -nostats -i input.mp4 -ss 00:00:10 -to 00:00:30 -map 0:v:0 -map 0:a? -c:v libx264 -c:a aac precise-clip.mp4
```

Scale (even dimensions via `-2`) and crop:

```bash
ffmpeg -hide_banner -loglevel error -nostats -i input.mp4 -vf "scale=1280:-2" -c:v libx264 -crf 23 -c:a copy output.mp4
ffmpeg -hide_banner -loglevel error -nostats -i input.mp4 -vf "crop=1080:1080:420:0" -c:v libx264 -crf 23 -c:a copy output.mp4
```

Add watermark:

```bash
ffmpeg -hide_banner -loglevel error -nostats -i input.mp4 -i watermark.png -filter_complex "overlay=W-w-24:H-h-24" -c:v libx264 -crf 23 -c:a copy output.mp4
```

Concatenate matching files (concat demuxer) vs. mismatched files (re-encode):

```bash
printf "file '%s'\n" part1.mp4 part2.mp4 > concat.txt
ffmpeg -hide_banner -loglevel error -nostats -f concat -safe 0 -i concat.txt -c copy merged.mp4

ffmpeg -hide_banner -loglevel error -nostats -i part1.mp4 -i part2.mp4 -filter_complex "[0:v][0:a][1:v][1:a]concat=n=2:v=1:a=1[v][a]" -map "[v]" -map "[a]" -c:v libx264 -c:a aac merged.mp4
```

Create HLS VOD:

```bash
mkdir -p hls
ffmpeg -hide_banner -loglevel error -nostats -i input.mp4 -map 0:v:0 -map 0:a? -c:v libx264 -crf 23 -c:a aac -hls_time 6 -hls_playlist_type vod -hls_segment_filename "hls/segment-%03d.ts" hls/index.m3u8
```

Remove audio:

```bash
ffmpeg -hide_banner -loglevel error -nostats -i input.mp4 -map 0:v:0 -c:v copy -an silent.mp4
```

View or edit metadata:

```bash
ffprobe -v error -show_format -show_streams input.mp4
ffmpeg -hide_banner -loglevel error -nostats -i input.mp4 -map 0 -c copy -metadata title="New title" output.mp4
ffmpeg -hide_banner -loglevel error -nostats -i input.mp4 -map 0 -c copy -map_metadata -1 clean.mp4
```
