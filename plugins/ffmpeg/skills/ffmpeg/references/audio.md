# Audio Processing

Probe inputs with `ffprobe` before choosing stream copy vs. transcode, and verify outputs afterward.

Extract audio from video (check `codec_name` first — `.m4a` copy requires AAC/ALAC):

```bash
ffmpeg -hide_banner -loglevel error -nostats -i input.mp4 -vn -c:a copy audio.m4a
ffmpeg -hide_banner -loglevel error -nostats -i input.mp4 -vn -c:a libmp3lame -b:a 192k audio.mp3
```

Convert format:

```bash
ffmpeg -hide_banner -loglevel error -nostats -i input.wav -c:a libmp3lame -b:a 192k output.mp3
ffmpeg -hide_banner -loglevel error -nostats -i input.mp3 -c:a flac output.flac
```

Denoise:

```bash
ffmpeg -hide_banner -loglevel error -nostats -i input.wav -af "afftdn" output.wav
```

Normalize loudness:

```bash
ffmpeg -hide_banner -loglevel error -nostats -i input.wav -af "loudnorm=I=-16:LRA=11:TP=-1.5" output.wav
```

Trim:

```bash
ffmpeg -hide_banner -loglevel error -nostats -ss 00:00:05 -to 00:00:20 -i input.wav output.wav
```

Concatenate matching audio files:

```bash
printf "file '%s'\n" a.wav b.wav > concat.txt
ffmpeg -hide_banner -loglevel error -nostats -f concat -safe 0 -i concat.txt -c copy merged.wav
```

Mix multiple tracks (`normalize=0` preserves original gain instead of dividing by input count):

```bash
ffmpeg -hide_banner -loglevel error -nostats -i voice.wav -i music.wav -filter_complex "[0:a][1:a]amix=inputs=2:duration=longest:normalize=0" mixed.wav
```

Transcode sample rate and channels:

```bash
ffmpeg -hide_banner -loglevel error -nostats -i input.wav -ar 48000 -ac 2 -c:a aac -b:a 160k output.m4a
```

View or edit metadata:

```bash
ffprobe -v error -show_format -show_streams input.mp3
ffmpeg -hide_banner -loglevel error -nostats -i input.mp3 -c copy -metadata artist="Artist" -metadata title="Track title" output.mp3
ffmpeg -hide_banner -loglevel error -nostats -i input.mp3 -c copy -map_metadata -1 clean.mp3
```
