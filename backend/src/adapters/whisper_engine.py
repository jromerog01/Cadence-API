import logging
from pathlib import Path
from typing import Iterator

from faster_whisper import WhisperModel

from domain.models import Segment, TranscriptionInfo, Word
from domain.vocabulary import build_prompt

logger = logging.getLogger("cadence.whisper")

# Models the vocabulary was measured with. Smaller ones are left alone: they
# follow a prompt less reliably.
VOCABULARY_MODELS = {"medium", "large-v3-turbo"}


class WhisperEngine:
    """Wraps faster-whisper. Caches the loaded model in memory across jobs
    handled by the same worker process, since loading from a mechanical disk
    is expensive (see plan section 1)."""

    def __init__(
        self,
        model_size: str = "tiny",
        device: str = "cpu",
        compute_type: str = "int8",
        cpu_threads: int = 4,
        download_root: str | None = None,
    ):
        self.model_size = model_size
        self._device = device
        self._compute_type = compute_type
        self._cpu_threads = cpu_threads
        self._download_root = download_root
        self._model: WhisperModel | None = None

    def _get_model(self) -> WhisperModel:
        if self._model is None:
            self._model = WhisperModel(
                self.model_size,
                device=self._device,
                compute_type=self._compute_type,
                cpu_threads=self._cpu_threads,
                download_root=self._download_root,
            )
        return self._model

    def _vocabulary_options(
        self, model: WhisperModel, language: str | None, vocabulary: list[str] | None
    ) -> dict:
        # The prompt is a Spanish sentence, so it stays out of audio the user
        # marked as another language.
        if (
            not vocabulary
            or self.model_size not in VOCABULARY_MODELS
            or language not in (None, "es")
        ):
            return {}
        prompt, dropped = build_prompt(
            vocabulary,
            lambda text: len(model.hf_tokenizer.encode(" " + text, add_special_tokens=False).ids),
            # faster-whisper cuts hotwords at half the decoder context.
            max_tokens=model.max_length // 2 - 1,
        )
        if dropped:
            logger.warning("vocabulary too long, ignoring: %s", ", ".join(dropped))
        if prompt is None:
            return {}
        # hotwords reach every 30 s window (initial_prompt only the first).
        # Not conditioning on the previous text keeps one bad window from
        # spreading its loops and lost punctuation to the following ones.
        return {"hotwords": prompt, "condition_on_previous_text": False}

    def transcribe(
        self,
        audio_path: Path,
        *,
        language: str | None,
        word_timestamps: bool = False,
        vocabulary: list[str] | None = None,
    ) -> tuple[TranscriptionInfo, Iterator[Segment]]:
        model = self._get_model()
        # Word timings (only requested for diarization) let a segment be
        # split exactly where the speaker changes.
        raw_segments, info = model.transcribe(
            str(audio_path), language=language, vad_filter=True,
            word_timestamps=word_timestamps,
            **self._vocabulary_options(model, language, vocabulary),
        )
        domain_info = TranscriptionInfo(
            detected_language=info.language, duration_seconds=info.duration
        )

        def _iter_segments() -> Iterator[Segment]:
            # faster-whisper's generator is lazy: the actual transcription
            # work happens as this loop advances, not when transcribe() is
            # called. This is what makes real progress reporting possible.
            for i, raw in enumerate(raw_segments):
                yield Segment(
                    idx=i,
                    start_seconds=raw.start,
                    end_seconds=raw.end,
                    text=raw.text.strip(),
                    speaker=None,
                    words=[
                        Word(w.start, w.end, w.word) for w in (raw.words or [])
                    ],
                )

        return domain_info, _iter_segments()
