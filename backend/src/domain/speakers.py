"""Merges a transcript with diarization output: decides who said what.

Pure domain logic (no I/O). Whisper segments often span a change of
speaker, so when word timings are available each word is attributed on its
own and segments are split at speaker changes; without them (re-diarizing an
old transcript) each segment goes whole to its dominant speaker.
"""

from domain.models import Segment, Word
from domain.ports import SpeakerTurn

SPEAKER_LABEL = "Hablante {n}"

# A run of words shorter than this is treated as diarization noise (a
# backchannel or a misattributed word mid-sentence) and absorbed by the
# surrounding speaker instead of becoming its own one-word segment.
MIN_RUN_WORDS = 3
MIN_RUN_SECONDS = 1.0


def _overlap(a0: float, a1: float, b0: float, b1: float) -> float:
    return max(0.0, min(a1, b1) - max(a0, b0))


def _speaker_for(start: float, end: float, turns: list[SpeakerTurn]) -> str | None:
    """Speaker with the most overlap with [start, end]; if none overlaps
    (e.g. a word inside a pause), the speaker of the nearest turn."""
    if not turns:
        return None
    best, best_overlap = None, 0.0
    for t in turns:
        if t.start_seconds > end:
            break
        ov = _overlap(start, end, t.start_seconds, t.end_seconds)
        if ov > best_overlap:
            best, best_overlap = t.speaker, ov
    if best is not None:
        return best
    mid = (start + end) / 2
    nearest = min(
        turns,
        key=lambda t: 0.0 if t.start_seconds <= mid <= t.end_seconds
        else min(abs(mid - t.start_seconds), abs(mid - t.end_seconds)),
    )
    return nearest.speaker


def _smooth(runs: list[tuple[str | None, list[Word]]]) -> list[tuple[str | None, list[Word]]]:
    changed = True
    while changed and len(runs) > 1:
        changed = False
        for i, (spk, words) in enumerate(runs):
            duration = words[-1].end_seconds - words[0].start_seconds
            if len(words) >= MIN_RUN_WORDS or duration >= MIN_RUN_SECONDS:
                continue
            # merge into the longer neighbour
            prev = runs[i - 1] if i > 0 else None
            nxt = runs[i + 1] if i + 1 < len(runs) else None
            target = i - 1 if prev and (not nxt or len(prev[1]) >= len(nxt[1])) else i + 1
            if target < i:
                runs[target] = (runs[target][0], runs[target][1] + words)
            else:
                runs[target] = (runs[target][0], words + runs[target][1])
            del runs[i]
            changed = True
            break
    # adjacent runs that ended up with the same speaker become one
    merged: list[tuple[str | None, list[Word]]] = []
    for spk, words in runs:
        if merged and merged[-1][0] == spk:
            merged[-1] = (spk, merged[-1][1] + words)
        else:
            merged.append((spk, words))
    return merged


def _relabel(segments: list[Segment]) -> list[Segment]:
    """Raw cluster ids → "Hablante 1", "Hablante 2"... in order of first
    appearance, so the first person to speak is always Hablante 1."""
    names: dict[str, str] = {}
    for s in segments:
        if s.speaker is not None and s.speaker not in names:
            names[s.speaker] = SPEAKER_LABEL.format(n=len(names) + 1)
    for i, s in enumerate(segments):
        s.idx = i
        s.speaker = names.get(s.speaker) if s.speaker is not None else None
    return segments


def assign_speakers(segments: list[Segment], turns: list[SpeakerTurn]) -> list[Segment]:
    turns = sorted(turns, key=lambda t: t.start_seconds)
    out: list[Segment] = []
    for seg in segments:
        if not seg.words:
            out.append(Segment(
                idx=0, start_seconds=seg.start_seconds, end_seconds=seg.end_seconds,
                text=seg.text, speaker=_speaker_for(seg.start_seconds, seg.end_seconds, turns),
            ))
            continue
        runs: list[tuple[str | None, list[Word]]] = []
        for w in seg.words:
            spk = _speaker_for(w.start_seconds, w.end_seconds, turns)
            if runs and runs[-1][0] == spk:
                runs[-1][1].append(w)
            else:
                runs.append((spk, [w]))
        for spk, words in _smooth(runs):
            text = "".join(w.text for w in words).strip()
            if not text:
                continue
            out.append(Segment(
                idx=0, start_seconds=words[0].start_seconds, end_seconds=words[-1].end_seconds,
                text=text, speaker=spk,
            ))
    # Whisper segments split mid-turn are stitched back when the same person
    # keeps talking without a long pause, so turns read as paragraphs.
    stitched: list[Segment] = []
    for s in out:
        prev = stitched[-1] if stitched else None
        if (
            prev and prev.speaker == s.speaker and s.speaker is not None
            and s.start_seconds - prev.end_seconds < 1.5
            and len(prev.text) + len(s.text) < 600
        ):
            prev.end_seconds = s.end_seconds
            prev.text = f"{prev.text} {s.text}"
        else:
            stitched.append(s)
    return _relabel(stitched)


def speaker_count(segments: list[Segment]) -> int:
    return len({s.speaker for s in segments if s.speaker})
