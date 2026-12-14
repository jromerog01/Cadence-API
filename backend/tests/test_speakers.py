import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))

from adapters.sherpa_diarizer import choose_clusters
from domain.models import Segment, Word
from domain.ports import SpeakerTurn
from domain.speakers import assign_speakers, speaker_count


def _words(text, start, step=0.4):
    return [Word(start + i * step, start + (i + 1) * step, f" {w}") for i, w in enumerate(text.split())]


def test_segment_split_where_speaker_changes():
    # Whisper put a question and its answer in one segment.
    words = _words("ya tienes los cambios listos", 0.0) + _words("sí ya los subí ayer", 2.0)
    seg = Segment(0, 0.0, 4.0, "ya tienes los cambios listos sí ya los subí ayer", words=words)
    turns = [SpeakerTurn(0.0, 2.0, "7"), SpeakerTurn(2.0, 4.0, "3")]
    out = assign_speakers([seg], turns)
    assert [(s.speaker, s.text) for s in out] == [
        ("Hablante 1", "ya tienes los cambios listos"),
        ("Hablante 2", "sí ya los subí ayer"),
    ]
    assert [s.idx for s in out] == [0, 1]


def test_single_stray_word_is_absorbed():
    words = _words("entonces lo que hay que hacer es validar", 0.0)
    seg = Segment(0, 0.0, 3.2, "x", words=words)
    # diarization flips one word in the middle to another speaker
    turns = [SpeakerTurn(0.0, 1.6, "a"), SpeakerTurn(1.6, 2.0, "b"), SpeakerTurn(2.0, 3.2, "a")]
    out = assign_speakers([seg], turns)
    assert len(out) == 1 and out[0].speaker == "Hablante 1"
    assert out[0].text == "entonces lo que hay que hacer es validar"


def test_segment_level_fallback_and_stitching():
    segs = [
        Segment(0, 0.0, 2.0, "hola"), Segment(1, 2.2, 4.0, "qué tal"),
        Segment(2, 4.5, 6.0, "bien y tú"),
    ]
    turns = [SpeakerTurn(0.0, 4.1, "x"), SpeakerTurn(4.3, 6.0, "y")]
    out = assign_speakers(segs, turns)
    assert [(s.speaker, s.text) for s in out] == [
        ("Hablante 1", "hola qué tal"), ("Hablante 2", "bien y tú"),
    ]
    assert speaker_count(out) == 2


def test_word_in_pause_goes_to_nearest_turn():
    seg = Segment(0, 10.0, 10.5, "ok", words=[Word(10.0, 10.5, " ok")])
    out = assign_speakers([seg], [SpeakerTurn(0.0, 5.0, "a"), SpeakerTurn(11.0, 12.0, "b")])
    assert out[0].speaker == "Hablante 1" and out[0].text == "ok"


def _voices(centers, per, noise, rng):
    return np.concatenate([c + noise * rng.standard_normal((per, len(c))) for c in centers])


def test_choose_clusters_estimates_speaker_count():
    rng = np.random.default_rng(0)
    dim = 256
    centers = [rng.standard_normal(dim) for _ in range(3)]
    emb = _voices(centers, 6, 0.35, rng)
    labels = choose_clusters(emb, np.ones(len(emb)))
    assert len(set(labels)) == 3
    # each true speaker maps to exactly one label
    for i in range(3):
        assert len(set(labels[i * 6:(i + 1) * 6])) == 1


def test_choose_clusters_one_voice():
    rng = np.random.default_rng(1)
    emb = _voices([rng.standard_normal(256)], 8, 0.35, rng)
    assert len(set(choose_clusters(emb, np.ones(len(emb))))) == 1
