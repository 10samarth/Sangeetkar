import re

LRC_TAG = re.compile(r"\[(\d{1,4}):(\d{2}(?:[.,]\d{1,3})?)\]")
OFFSET = re.compile(r"\[offset:([+-]?\d+)\]", re.I)
CUE = re.compile(r"(?m)^(\d+:\d{2}(?::\d{2})?[.,]\d{1,3})\s+-->\s+(\d+:\d{2}(?::\d{2})?[.,]\d{1,3}).*$")


def seconds(text):
    total = 0.0
    for part in text.replace(",", ".").split(":"):
        total = total * 60 + float(part)
    return total


def parse_lyrics(raw, duration):
    text = raw.replace("\r\n", "\n").replace("\r", "\n")
    cues = list(CUE.finditer(text))
    if cues:
        entries = []
        for index, cue in enumerate(cues):
            boundary = cues[index + 1].start() if index + 1 < len(cues) else len(text)
            content = text[cue.end():boundary].lstrip("\n")
            body = re.split(r"\n[ \t]*\n", content, maxsplit=1)[0].strip()
            body = re.sub(r"<[^>]+>", "", body)
            if body:
                entries.append((seconds(cue[1]), seconds(cue[2]), body))
    else:
        offset_tag = OFFSET.search(text)
        offset = int(offset_tag[1]) / 1000 if offset_tag else 0
        lines = {}
        for line in text.splitlines():
            words = LRC_TAG.sub("", line).strip()
            for tag in LRC_TAG.finditer(line):
                start = max(0, seconds(f"{tag[1]}:{tag[2]}") + offset)
                if start < duration:
                    if start in lines and lines[start] and words:
                        lines[start] += "\n" + words
                    else:
                        lines[start] = words
        starts = sorted(lines)
        entries = [
            (start, starts[index + 1] if index + 1 < len(starts) else min(duration, start + 12), lines[start])
            for index, start in enumerate(starts)
        ]
    cleaned = [
        {"start": round(start, 3), "end": round(min(end, duration), 3), "text": words[:600]}
        for start, end, words in sorted(entries) if words and 0 <= start < min(end, duration)
    ][:3000]
    if not cleaned:
        raise ValueError("No lyrics with valid timestamps were found in this LRC, SRT or VTT file.")
    for current, following in zip(cleaned, cleaned[1:]):
        current["end"] = min(current["end"], following["start"])
    return [entry for entry in cleaned if entry["start"] < entry["end"]]
