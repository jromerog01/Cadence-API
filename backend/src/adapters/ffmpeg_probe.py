import json
import subprocess
from pathlib import Path

from domain.ports import AudioInfo


def _ffprobe_json(path: Path) -> dict:
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)],
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        raise ValueError(f"ffprobe failed: {result.stderr.strip()}")
    return json.loads(result.stdout)


def _num(value, cast=float):
    try:
        return cast(value) if value not in (None, "", "N/A") else None
    except (TypeError, ValueError):
        return None


def probe_media_details(path: Path) -> dict:
    """Technical details of the stored audio for the transcript page:
    container, codec, bitrate, sample rate, channels."""
    data = _ffprobe_json(path)
    fmt = data.get("format", {})
    audio = next((s for s in data.get("streams", []) if s.get("codec_type") == "audio"), {})
    return {
        "container": fmt.get("format_long_name") or fmt.get("format_name"),
        "codec": audio.get("codec_long_name") or audio.get("codec_name"),
        "codec_name": audio.get("codec_name"),
        "bit_rate": _num(audio.get("bit_rate"), int) or _num(fmt.get("bit_rate"), int),
        "sample_rate": _num(audio.get("sample_rate"), int),
        "channels": _num(audio.get("channels"), int),
        "channel_layout": audio.get("channel_layout"),
        "duration_seconds": _num(fmt.get("duration")),
        "size_bytes": _num(fmt.get("size"), int),
    }


class FfmpegAudioProbe:
    """Validates uploads and reports duration via ffprobe, independent of
    container format (mp3/m4a/ogg/opus/flac/wav/webm/mp4)."""

    def probe(self, path: Path) -> AudioInfo:
        result = subprocess.run(
            [
                "ffprobe",
                "-v", "error",
                "-print_format", "json",
                "-show_format",
                "-show_streams",
                str(path),
            ],
            capture_output=True,
            text=True,
        )
        if result.returncode != 0:
            raise ValueError(f"ffprobe failed: {result.stderr.strip()}")

        data = json.loads(result.stdout)
        streams = data.get("streams", [])
        has_audio_stream = any(s.get("codec_type") == "audio" for s in streams)

        duration_str = data.get("format", {}).get("duration")
        duration_seconds = float(duration_str) if duration_str else 0.0

        return AudioInfo(duration_seconds=duration_seconds, has_audio_stream=has_audio_stream)


def normalize_to_wav(input_path: Path, output_path: Path) -> None:
    """Normalizes any input format to mono 16kHz PCM WAV, the format
    faster-whisper expects. -vn drops any video stream present (mp4/webm)."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    result = subprocess.run(
        [
            "ffmpeg", "-y",
            "-i", str(input_path),
            "-vn",
            "-ac", "1",
            "-ar", "16000",
            "-c:a", "pcm_s16le",
            str(output_path),
        ],
        capture_output=True,
        text=True,
    )
    if result.returncode != 0:
        raise ValueError(f"ffmpeg normalization failed: {result.stderr.strip()}")
