import json
import math
import os
import shutil
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

SAMPLE_RATE = 44100
MAX_DURATION = 12 * 60
SPEEDS = (0.5, 0.65, 0.75, 0.9, 1.0, 1.1, 1.25)


def run(args, timeout=180):
    try:
        return subprocess.run(args, capture_output=True, check=True, timeout=timeout).stdout
    except subprocess.CalledProcessError as exc:
        message = exc.stderr.decode(errors="replace").strip()
        raise ValueError(message.splitlines()[-1] if message else "Audio conversion failed.") from exc
    except subprocess.TimeoutExpired as exc:
        raise ValueError("Audio conversion took too long.") from exc


def ffmpeg(*args):
    return run(["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y", *map(str, args)])


def probe(path):
    output = run([
        "ffprobe", "-v", "error", "-select_streams", "a:0", "-show_format",
        "-show_streams", "-of", "json", "-f", "mp3", str(path),
    ], 30)
    data = json.loads(output)
    if not data.get("streams") or data["streams"][0]["codec_name"] != "mp3":
        raise ValueError("Choose a valid MP3 audio file.")
    info = data["format"]
    duration = float(info.get("duration", 0))
    if not math.isfinite(duration) or not 0.25 <= duration <= MAX_DURATION:
        raise ValueError("Choose a song between 0.25 seconds and 12 minutes long.")
    tags = {key.lower(): str(value).strip()[:200] for key, value in info.get("tags", {}).items()}
    return tags.get("title") or None, tags.get("artist") or "", duration


def variant_key(speed, key):
    return f"v1-{round(speed * 100)}-{key:+d}"


def prepare_variant(folder: Path, duration: float, speed: float, key: int):
    if speed == 1 and key == 0:
        return "base"
    variants = folder / "variants"
    variants.mkdir(exist_ok=True)
    name = variant_key(speed, key)
    target = variants / name
    if target.exists():
        os.utime(target)
        return name

    rate = round(SAMPLE_RATE * 2 ** (key / 12))
    tempo = speed * SAMPLE_RATE / rate
    chain = []
    if key:
        chain.extend((f"asetrate={rate}", f"aresample={SAMPLE_RATE}"))
    while tempo < 0.5:
        chain.append("atempo=0.5")
        tempo *= 2
    if abs(tempo - 1) > 1e-7:
        chain.append(f"atempo={tempo:.9f}")
    chain.extend(("apad", f"atrim=end_sample={round(duration * SAMPLE_RATE / speed)}"))
    # Warp both stems through a single four-channel time stretcher. Its alignment
    # decisions then apply at the same samples to the backing and guide stems.
    graph = (
        "[0:a][1:a]join=inputs=2:channel_layout=quad:map=0.FL-FL|0.FR-FR|1.FL-BL|1.FR-BR,"
        + ",".join(chain)
        + ",asplit=2[back][voice];[back]pan=stereo|c0=c0|c1=c1[i];[voice]pan=stereo|c0=c2|c1=c3[v]"
    )
    with TemporaryDirectory(dir=variants) as tmp:
        output = Path(tmp) / name
        output.mkdir()
        ffmpeg(
            "-i", folder / "backing.flac", "-i", folder / "vocals.flac", "-filter_complex", graph,
            "-map", "[i]", "-compression_level", 3, output / "backing.flac",
            "-map", "[v]", "-compression_level", 3, output / "vocals.flac",
        )
        output.rename(target)

    # Keep disk use bounded per song. Recent transfers get time to complete.
    candidates = sorted(
        (entry for entry in variants.glob("v1-*") if entry.is_dir()),
        key=lambda entry: entry.stat().st_mtime, reverse=True,
    )
    import time
    for old in candidates[5:]:
        if time.time() - old.stat().st_mtime > 60:
            shutil.rmtree(old)
    return name
