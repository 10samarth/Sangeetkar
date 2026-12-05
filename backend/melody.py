import numpy as np

HOP = 0.01


def timed_notes(pitch, duration):
    """Describe stable notes while leaving slides and vibrato in the scoreable contour."""
    raw = np.where(np.isfinite(pitch), np.rint(pitch), -1).astype(int)
    if len(raw) == 0:
        return []
    edges = np.r_[0, np.flatnonzero(np.diff(raw)) + 1, len(raw)]
    # Brief excursions during vibrato belong to the surrounding note.
    for index in range(1, len(edges) - 2):
        a, b = edges[index:index + 2]
        before, middle, after = raw[a - 1], raw[a], raw[b]
        if b - a <= (3 if middle == -1 else 9) and before == after and before >= 0:
            raw[a:b] = before
    edges = np.r_[0, np.flatnonzero(np.diff(raw)) + 1, len(raw)]
    return [
        {"start": round(a * HOP, 3), "end": round(min(b * HOP, duration), 3),
         "duration": round(min(b * HOP, duration) - a * HOP, 3), "midi": int(raw[a])}
        for a, b in zip(edges, edges[1:]) if raw[a] >= 0 and b - a >= 6 and a * HOP < duration
    ]


def phrase_sections(pitch, duration):
    voiced = np.isfinite(pitch)
    edges = np.r_[0, np.flatnonzero(np.diff(voiced)) + 1, len(voiced)]
    gaps = [
        (a + b) / 2 * HOP for a, b in zip(edges, edges[1:])
        if not voiced[a] and (b - a) * HOP >= 0.25
    ]
    points = [0.0]
    while duration - points[-1] > 21:
        goal = points[-1] + 15
        options = [gap for gap in gaps if abs(gap - goal) <= 5 and gap < duration - 4]
        points.append(min(options, key=lambda gap: abs(gap - goal)) if options else goal)
    points.append(duration)
    return [
        {"label": f"Section {i}", "start": round(a, 3), "end": round(b, 3)}
        for i, (a, b) in enumerate(zip(points, points[1:]), 1)
    ]


def extract_pitch(vocal, rate, model_path):
    import librosa
    from rmvpe_onnx import RMVPE

    voice = librosa.resample(vocal.mean(axis=0), orig_sr=rate, target_sr=16000)
    model = RMVPE(model_path, device="cpu")
    hop_samples = 160
    frames = (len(voice) + hop_samples - 1) // hop_samples
    result = np.full(frames, np.nan, dtype=np.float32)
    padded = np.pad(voice, (160, 160))
    rms = np.sqrt(np.mean(np.lib.stride_tricks.sliding_window_view(padded, 320)[::160] ** 2, axis=1))[:frames]
    gate = max(0.0006, np.percentile(rms, 95) * 0.025)

    # Use overlapped 12-second windows so ONNX's peak memory is independent of song length.
    for start in range(0, frames, 1200):
        stop = min(frames, start + 1200)
        left = max(0, start - 64)
        right = min(frames, stop + 64)
        _, hz, confidence, _ = model.predict(voice[left * hop_samples:right * hop_samples], 16000)
        selected = slice(start - left, stop - left)
        hz = hz[selected]
        valid = (confidence[selected] >= 0.13) & (rms[start:stop] >= gate) & (hz >= 50) & (hz <= 1500)
        result[start:stop] = np.where(valid, librosa.hz_to_midi(np.maximum(hz, 1)), np.nan)

    # Remove isolated detections and single-frame octave jumps without quantizing ornaments.
    if len(result) >= 3:
        before, center, after = result[:-2], result[1:-1], result[2:]
        reference = (before + after) / 2
        step = center - reference
        octave = (np.abs(before - after) < 1.2) & (np.abs(np.abs(step) - 12) < 1.3)
        center[octave] -= 12 * np.sign(step[octave])
        center[~np.isfinite(before) & ~np.isfinite(after)] = np.nan
    return result
