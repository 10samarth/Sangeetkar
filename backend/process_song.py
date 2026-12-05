import argparse
import os
import shutil
from pathlib import Path
from tempfile import TemporaryDirectory

from .media import MAX_DURATION, SAMPLE_RATE, ffmpeg, probe
from .storage import CACHE, SONGS, set_status, write_json


def process(song_id):
    import numpy as np
    import soundfile as sf

    folder = SONGS / song_id
    original = folder / "original.mp3"
    set_status(song_id, "decoding")
    title, artist, _ = probe(original)
    for previous in folder.glob(".processing-*"):
        if previous.is_dir():
            shutil.rmtree(previous)
    with TemporaryDirectory(dir=folder, prefix=".processing-") as name:
        work = Path(name)
        wav = work / "mix.wav"
        ffmpeg("-f", "mp3", "-i", original, "-map", "0:a:0", "-t", MAX_DURATION + 1, "-vn", "-ac", 2,
               "-ar", SAMPLE_RATE, "-c:a", "pcm_f32le", wav)
        info = sf.info(wav)
        duration = info.frames / info.samplerate
        if not 0.25 <= duration <= MAX_DURATION:
            raise ValueError("Decoded audio must be between 0.25 seconds and 12 minutes.")
        set_status(song_id, "separating", metadata=(title, artist, duration))

        import mlx.core as mx
        from demucs_mlx import Separator

        mx.set_cache_limit(256 * 1024 * 1024)
        with Separator(model="htdemucs", batch_size=1, shifts=1, seed=0) as separator:
            mix, stems = separator.separate_audio_file(wav)
        vocal = stems["vocals"]
        backing = stems["drums"] + stems["bass"] + stems["other"]
        peak = max(float(np.max(np.abs(vocal))), float(np.max(np.abs(backing))),
                   float(np.max(np.abs(vocal + backing))), 1.0)
        sf.write(work / "vocals.flac", (vocal / peak).T, SAMPLE_RATE, subtype="PCM_16")
        sf.write(work / "backing.flac", (backing / peak).T, SAMPLE_RATE, subtype="PCM_16")
        mono = np.max(np.abs(mix), axis=0)
        wave = np.maximum.reduceat(mono, np.linspace(0, len(mono) - 1, 128, dtype=int))
        wave = np.clip(wave / max(float(wave.max()), 1e-5), 0, 1)
        del mono, backing, mix, stems, separator
        mx.clear_cache()

        set_status(song_id, "analyzing")
        from .melody import HOP, extract_pitch, phrase_sections, timed_notes

        pitch = extract_pitch(vocal, SAMPLE_RATE, CACHE / "models/rmvpe.onnx")
        write_json(work / "melody.json", {
            "duration": duration,
            "hop": HOP,
            "pitch": [round(float(value), 3) if np.isfinite(value) else None for value in pitch],
            "notes": timed_notes(pitch, duration),
            "sections": phrase_sections(pitch, duration),
            "waveform": wave.round(3).tolist(),
        })
        for asset in ("vocals.flac", "backing.flac", "melody.json"):
            (work / asset).replace(folder / asset)
    set_status(song_id, "ready")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("song_id")
    arguments = parser.parse_args()
    os.environ.setdefault("VECLIB_MAXIMUM_THREADS", "4")
    process(arguments.song_id)
