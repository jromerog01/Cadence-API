import os
from pathlib import Path
from uuid import UUID

from fastapi import HTTPException
from rq import Queue, Retry
from rq.job import Job as RQJob

from adapters.ffmpeg_probe import FfmpegAudioProbe
from adapters.model_catalog import get_enabled_models
from adapters.postgres_repo import PostgresJobRepository
from api.schemas import JobOut
from domain.models import Job
from worker.tasks import diarize_job, transcribe_job

ALLOWED_EXTENSIONS = {".mp3", ".m4a", ".ogg", ".opus", ".flac", ".wav", ".webm", ".mp4"}
MAX_UPLOAD_BYTES = int(os.environ.get("AUDIO_MAX_SIZE_BYTES", str(500 * 1024 * 1024)))
MAX_CONCURRENT_JOBS = int(os.environ.get("MAX_CONCURRENT_JOBS", "5"))


def storage_dir() -> Path:
    path = Path(os.environ.get("AUDIO_STORAGE_DIR", "/data/audio"))
    path.mkdir(parents=True, exist_ok=True)
    return path


def check_concurrency_limit(repo: PostgresJobRepository) -> None:
    if repo.count_active_jobs() >= MAX_CONCURRENT_JOBS:
        raise HTTPException(
            429,
            f"Ya hay {MAX_CONCURRENT_JOBS} trabajos en cola o procesando; espera a que terminen",
        )


def finalize_job(
    *,
    job_id: UUID,
    owner_id: UUID,
    original_filename: str,
    dest: Path,
    mime_type: str | None,
    size_bytes: int,
    model: str | None,
    language: str | None,
    repo: PostgresJobRepository,
    queue: Queue,
    probe: FfmpegAudioProbe,
    start: bool = True,
) -> JobOut:
    """Registers an uploaded file as a job. With start=False the job stays
    'pending' until the user picks a model and calls start_transcription
    (the web flow); start=True keeps the old upload-and-go behaviour that
    the iOS app and API clients rely on."""
    chosen_model = model or default_model()
    if chosen_model not in enabled_model_names():
        dest.unlink(missing_ok=True)
        raise HTTPException(400, f"Modelo no disponible: {chosen_model}")

    try:
        audio_info = probe.probe(dest)
    except ValueError:
        dest.unlink(missing_ok=True)
        raise HTTPException(400, "No se pudo leer el archivo como audio")

    if not audio_info.has_audio_stream:
        dest.unlink(missing_ok=True)
        raise HTTPException(400, "El archivo no contiene una pista de audio")

    job = repo.create_job(
        id=job_id,
        owner_id=owner_id,
        original_filename=original_filename,
        stored_path=str(dest),
        mime_type=mime_type,
        size_bytes=size_bytes,
        duration_seconds=audio_info.duration_seconds,
        model=chosen_model,
        language=language or None,
        status="queued" if start else "pending",
    )
    if start:
        enqueue_transcription(queue, job.id)
    return JobOut.from_domain(job)


def default_model() -> str:
    return os.environ.get("WHISPER_MODEL", "small")


def enabled_model_names() -> set[str]:
    return {m.name for m in get_enabled_models()}


def enqueue_transcription(queue: Queue, job_id: UUID) -> None:
    # A re-transcription reuses the job id as the RQ id; drop the previous
    # RQ job (finished/failed, kept in its registry) so the new one is clean.
    try:
        RQJob.fetch(str(job_id), connection=queue.connection).delete()
    except Exception:
        pass
    queue.enqueue(
        transcribe_job,
        str(job_id),
        job_id=str(job_id),
        # Long audio on the bigger models (large-v3 is ~5x audio duration on
        # this CPU) easily exceeds an hour.
        job_timeout=6 * 3600,
        retry=Retry(max=2, interval=[10, 60]),
    )


STARTABLE_STATUSES = ("pending", "done", "error")


def start_transcription(
    *,
    job: Job,
    model: str | None,
    language: str | None,
    repo: PostgresJobRepository,
    queue: Queue,
    diarize: bool = False,
    num_speakers: int | None = None,
) -> JobOut:
    """Starts (or restarts, with another model) the transcription of a job
    whose audio is still stored. Re-running a finished job replaces its
    transcript."""
    if job.status not in STARTABLE_STATUSES:
        raise HTTPException(409, "Esta transcripción ya está en cola o procesándose")
    if not job.stored_path or not Path(job.stored_path).is_file():
        raise HTTPException(409, "El audio original ya no está disponible")

    chosen_model = model or job.model or default_model()
    if chosen_model not in enabled_model_names():
        raise HTTPException(400, f"Modelo no disponible: {chosen_model}")

    check_concurrency_limit(repo)

    repo.clear_segments(job.id)
    repo.update_job(
        job.id,
        model=chosen_model,
        language=language or None,
        diarize=diarize,
        num_speakers=num_speakers if diarize else None,
        status="queued",
        stage=None,
        progress=0.0,
        error_message=None,
        detected_language=None,
        word_count=None,
        started_at=None,
        finished_at=None,
    )
    enqueue_transcription(queue, job.id)
    updated = repo.get_job(job.id, include_segments=False)
    return JobOut.from_domain(updated)


def start_diarization(
    *, job: Job, num_speakers: int | None, repo: PostgresJobRepository, queue: Queue
) -> JobOut:
    """Identifies speakers in a finished transcript without re-transcribing."""
    if job.status != "done":
        raise HTTPException(409, "Solo se pueden identificar hablantes en transcripciones terminadas")
    if not job.stored_path or not Path(job.stored_path).is_file():
        raise HTTPException(409, "El audio original ya no está disponible")
    check_concurrency_limit(repo)
    repo.update_job(
        job.id, diarize=True, num_speakers=num_speakers, status="processing",
        stage="diarizing", progress=0.0, error_message=None,
    )
    try:
        RQJob.fetch(str(job.id), connection=queue.connection).delete()
    except Exception:
        pass
    # Diarization runs ~0.2x the audio duration on this CPU.
    queue.enqueue(diarize_job, str(job.id), job_id=str(job.id), job_timeout=3 * 3600)
    return JobOut.from_domain(repo.get_job(job.id, include_segments=False))
