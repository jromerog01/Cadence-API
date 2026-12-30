import logging
import os
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator
from uuid import UUID

from adapters.db import new_session
from adapters.ffmpeg_probe import normalize_to_wav
from adapters.postgres_repo import PostgresJobRepository
from adapters.sherpa_diarizer import SherpaDiarizer
from adapters.whisper_engine import WhisperEngine
from domain.models import Job, Segment
from domain.speakers import assign_speakers
from domain.vocabulary import parse_vocabulary

logger = logging.getLogger("cadence.worker")

BATCH_SIZE = 20

_engine_cache: WhisperEngine | None = None


def _get_engine(model_size: str) -> WhisperEngine:
    global _engine_cache
    if _engine_cache is None or _engine_cache.model_size != model_size:
        _engine_cache = WhisperEngine(
            model_size=model_size,
            cpu_threads=int(os.environ.get("WHISPER_CPU_THREADS", "4")),
            download_root=os.environ.get("WHISPER_MODEL_CACHE_DIR", "/models"),
        )
    return _engine_cache


def _load_vocabulary() -> list[str]:
    # Read on every job so that edits apply without restarting the worker.
    # It only improves the result: a missing or unreadable file must never
    # cost the user the transcription.
    path = os.environ.get("VOCABULARY_FILE")
    if not path:
        return []
    try:
        return parse_vocabulary(Path(path).read_text(encoding="utf-8-sig"))
    except FileNotFoundError:
        return []
    except (OSError, UnicodeDecodeError):
        logger.warning("could not read vocabulary file %s", path, exc_info=True)
        return []


def _get_diarizer() -> SherpaDiarizer:
    # Not cached: its models load in well under a second, and keeping them
    # resident would sit next to a multi-GB Whisper model for nothing.
    return SherpaDiarizer(
        models_dir=os.environ.get(
            "DIARIZATION_MODELS_DIR",
            os.path.join(os.environ.get("WHISPER_MODEL_CACHE_DIR", "/models"), "diarization"),
        ),
        num_threads=int(os.environ.get("WHISPER_CPU_THREADS", "4")),
    )


def _diarize_into(
    repo: PostgresJobRepository, job: Job, wav_path: Path, segments: list[Segment]
) -> str | None:
    """Runs diarization and rewrites the job's segments with speakers.
    Returns an error message instead of raising: failing to tell speakers
    apart must never cost the user the transcript itself."""
    repo.update_job(job.id, stage="diarizing", progress=0.0)
    last = [0.0]

    def on_progress(p: float) -> None:
        # sherpa reports per audio chunk; one DB commit per 2% is plenty.
        if p - last[0] >= 0.02 or p >= 1.0:
            last[0] = p
            repo.update_job(job.id, progress=round(p, 3))

    try:
        turns = _get_diarizer().diarize(
            wav_path, num_speakers=job.num_speakers, on_progress=on_progress
        )
        repo.replace_segments(job.id, assign_speakers(segments, turns))
        return None
    except Exception as exc:
        logger.exception("diarization failed", extra={"job_id": str(job.id)})
        repo.rollback()
        return f"No se pudieron identificar los hablantes: {exc}"


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _consume_segments(
    repo: PostgresJobRepository,
    job_id: UUID,
    segments: Iterator[Segment],
    duration_seconds: float,
    collected: list[Segment],
) -> int:
    # segments is faster-whisper's lazy generator: the actual transcription
    # work happens as this loop advances, which is why it must run while the
    # normalized audio file (and its temp directory) still exists.
    batch: list[Segment] = []
    word_count = 0
    for seg in segments:
        collected.append(seg)
        batch.append(seg)
        word_count += len(seg.text.split())
        if len(batch) >= BATCH_SIZE:
            repo.insert_segments(job_id, batch)
            if duration_seconds:
                progress = min(batch[-1].end_seconds / duration_seconds, 1.0)
                repo.update_job(job_id, progress=progress)
            batch = []
    if batch:
        repo.insert_segments(job_id, batch)
    return word_count


def transcribe_job(job_id: str) -> None:
    session = new_session()
    repo = PostgresJobRepository(session)
    job = repo.get_job(UUID(job_id))
    if job is None or not job.stored_path:
        session.close()
        return

    logger.info("job started", extra={"job_id": job_id, "model": job.model})
    # A retry (RQ Retry, see job_creation.py) re-runs this from scratch on
    # the same job_id, so clear whatever a previous attempt already wrote.
    repo.clear_segments(job.id)
    repo.update_job(
        job.id, status="processing", stage="normalizing", progress=0.0, started_at=_utcnow()
    )
    try:
        with tempfile.TemporaryDirectory() as tmp_dir:
            normalized_path = Path(tmp_dir) / "normalized.wav"
            normalize_to_wav(Path(job.stored_path), normalized_path)

            repo.update_job(job.id, stage="transcribing")
            engine = _get_engine(job.model)
            info, segments = engine.transcribe(
                normalized_path,
                language=job.language,
                word_timestamps=job.diarize,
                vocabulary=_load_vocabulary(),
            )
            repo.update_job(job.id, duration_seconds=info.duration_seconds)
            collected: list[Segment] = []
            word_count = _consume_segments(
                repo, job.id, segments, info.duration_seconds, collected
            )
            # Saved before diarizing so that a crash there still leaves a
            # complete, recoverable transcript (see mark_stuck_processing_as_error).
            repo.update_job(
                job.id, detected_language=info.detected_language, word_count=word_count
            )

            warning = None
            if job.diarize and collected:
                warning = _diarize_into(repo, job, normalized_path, collected)

            repo.update_job(
                job.id,
                status="done",
                stage=None,
                progress=1.0,
                error_message=warning,
                finished_at=_utcnow(),
            )
            logger.info("job done", extra={"job_id": job_id})
    except Exception as exc:
        logger.exception("job failed", extra={"job_id": job_id})
        # The exception may have left the transaction aborted (e.g. a failed
        # insert), which would make this same update_job call fail too and
        # leave the job stuck in "processing" forever.
        session.rollback()
        repo.update_job(job.id, status="error", error_message=str(exc), finished_at=_utcnow())
        raise
    finally:
        session.close()


def diarize_job(job_id: str) -> None:
    """Identifies speakers in an already finished transcript without
    re-transcribing it (segment-level, since old transcripts have no word
    timings). The job stays 'done'-equivalent on failure."""
    session = new_session()
    repo = PostgresJobRepository(session)
    job = repo.get_job(UUID(job_id))
    if job is None or not job.stored_path:
        session.close()
        return
    logger.info("rediarization started", extra={"job_id": job_id})
    try:
        warning = None
        with tempfile.TemporaryDirectory() as tmp_dir:
            normalized_path = Path(tmp_dir) / "normalized.wav"
            try:
                normalize_to_wav(Path(job.stored_path), normalized_path)
            except Exception as exc:
                warning = f"No se pudieron identificar los hablantes: {exc}"
            else:
                segments = [
                    Segment(s.idx, s.start_seconds, s.end_seconds, s.text) for s in job.segments
                ]
                warning = _diarize_into(repo, job, normalized_path, segments)
        # finished_at stays the transcription's: together with started_at it
        # is what the transcript page reports as processing time.
        repo.update_job(job.id, status="done", stage=None, progress=1.0, error_message=warning)
        logger.info("rediarization done", extra={"job_id": job_id})
    finally:
        session.close()
