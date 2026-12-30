import sys
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))

from adapters.whisper_engine import WhisperEngine
from domain.vocabulary import build_prompt, parse_vocabulary
from worker.tasks import _load_vocabulary


def _count(text):
    return len(text.split())


def test_parse_skips_comments_blanks_and_repeats():
    text = "# título\nSAP\n\n  try   catch  \nsap\nQA # calidad\n"
    assert parse_vocabulary(text) == ["SAP", "try catch", "QA"]


def test_prompt_is_a_punctuated_sentence_with_every_term():
    prompt, dropped = build_prompt(["SAP", "QA"], _count, 100)
    assert "SAP, QA." in prompt and prompt.endswith(".")
    assert dropped == []


def test_prompt_drops_last_terms_but_keeps_closing_sentence():
    full, _ = build_prompt(["a", "b", "c"], _count, 100)
    prompt, dropped = build_prompt(["a", "b", "c"], _count, _count(full) - 1)
    assert dropped == ["c"]
    assert prompt.endswith("revisión.")
    assert build_prompt(["a"], _count, 1) == (None, ["a"])


class _FakeModel:
    max_length = 448
    hf_tokenizer = SimpleNamespace(
        encode=lambda text, add_special_tokens: SimpleNamespace(ids=text.split())
    )

    def transcribe(self, path, **kwargs):
        self.kwargs = kwargs
        return iter(()), SimpleNamespace(language="es", duration=1.0)


def _options(model_size, language, vocabulary):
    engine = WhisperEngine(model_size=model_size)
    engine._model = _FakeModel()
    engine.transcribe(Path("x.wav"), language=language, vocabulary=vocabulary)
    return engine._model.kwargs


def test_vocabulary_reaches_medium_and_turbo():
    for model in ("medium", "large-v3-turbo"):
        for language in ("es", None):
            kwargs = _options(model, language, ["SAP"])
            assert "SAP" in kwargs["hotwords"]
            assert kwargs["condition_on_previous_text"] is False


def test_vocabulary_is_left_out_elsewhere():
    for args in (("small", "es", ["SAP"]), ("medium", "en", ["SAP"]), ("medium", "es", [])):
        kwargs = _options(*args)
        assert "hotwords" not in kwargs and "condition_on_previous_text" not in kwargs


def test_load_vocabulary_reads_edits_and_survives_bad_files(tmp_path, monkeypatch):
    path = tmp_path / "vocabulary.txt"
    monkeypatch.setenv("VOCABULARY_FILE", str(path))
    assert _load_vocabulary() == []
    path.write_text("SAP\n", encoding="utf-8")
    assert _load_vocabulary() == ["SAP"]
    path.write_text("SAP\nQA\n", encoding="utf-8")
    assert _load_vocabulary() == ["SAP", "QA"]
    path.write_bytes(b"\xff\xfe\xfa")
    assert _load_vocabulary() == []
    monkeypatch.delenv("VOCABULARY_FILE")
    assert _load_vocabulary() == []
