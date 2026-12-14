import json
import mimetypes
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator, Literal
from urllib.parse import quote
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, Response, StreamingResponse
from rq import Queue
from rq.job import Job as RQJob

from adapters.db import new_session
from adapters.ffmpeg_probe import FfmpegAudioProbe, probe_media_details
from adapters.pdf_exporter import to_pdf
from adapters.postgres_repo import PostgresJobRepository
from api.deps import get_audio_probe, get_current_user, get_queue, get_repo
from api.job_creation import (
    ALLOWED_EXTENSIONS,
    MAX_UPLOAD_BYTES,
    check_concurrency_limit,
    finalize_job,
    start_diarization,
    start_transcription,
    storage_dir,
)
from api.schemas import (
    DiarizeIn,
    ImportJobIn,
    JobOut,
    MediaDetailsOut,
    RenameSpeakerIn,
    TranscribeIn,
)
from domain.exporters import TEXT_EXPORTERS
from domain.models import Segment, User

ExportFormat = Literal["txt", "md", "json", "srt", "vtt", "pdf"]

EXPORT_MIME_TYPES: dict[str, str] = {
    "txt": "text/plain; charset=utf-8",
    "md": "text/markdown; charset=utf-8",
    "json": "application/json",
    "srt": "application/x-subrip",
    "vtt": "text/vtt",
    "pdf": "application/pdf",
}

router = APIRouter()

SSE_POLL_INTERVAL_SECONDS = 1.0
CHUNK_SIZE = 1024 * 1024


def _save_upload(file: UploadFile, dest: Path) -> int:
    size = 0
    with dest.open("wb") as out:
        while chunk := file.file.read(CHUNK_SIZE):
            size += len(chunk)
            if size > MAX_UPLOAD_BYTES:
                out.close()
                dest.unlink(missing_ok=True)
                raise HTTPException(
                    413, f"El archivo supera el límite de {MAX_UPLOAD_BYTES // (1024 * 1024)} MB"
                )
            out.write(chunk)
    return size


@router.post("", status_code=201, response_model=JobOut)
def create_job(
    file: UploadFile = File(...),
    model: str | None = Form(default=None),
    language: str | None = Form(default=None),
    current_user: User = Depends(get_current_user),
    repo: PostgresJobRepository = Depends(get_repo),
    queue: Queue = Depends(get_queue),
    probe: FfmpegAudioProbe = Depends(get_audio_probe),
):
    if not file.filename:
        raise HTTPException(400, "Falta el nombre de archivo")

    ext = Path(file.filename).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(400, f"Formato no soportado: {ext or 'desconocido'}")

    check_concurrency_limit(repo)

    job_id = uuid4()
    dest = storage_dir() / f"{job_id}{ext}"
    size_bytes = _save_upload(file, dest)

    return finalize_job(
        job_id=job_id,
        owner_id=current_user.id,
        original_filename=file.filename,
        dest=dest,
        mime_type=file.content_type,
        size_bytes=size_bytes,
        model=model,
        language=language,
        repo=repo,
        queue=queue,
        probe=probe,
    )


@router.get("", response_model=list[JobOut])
def list_jobs(
    current_user: User = Depends(get_current_user),
    repo: PostgresJobRepository = Depends(get_repo),
):
    jobs = repo.list_jobs(current_user.id, limit=100, offset=0)
    return [JobOut.from_domain(j) for j in jobs]


@router.post("/import", status_code=201, response_model=JobOut)
def import_job(
    payload: ImportJobIn,
    current_user: User = Depends(get_current_user),
    repo: PostgresJobRepository = Depends(get_repo),
):
    segments = [Segment(**segment.model_dump()) for segment in payload.segments]
    job = repo.import_completed_job(
        segments=segments, id=uuid4(), owner_id=current_user.id,
        original_filename=payload.original_filename, stored_path=None, mime_type=None,
        size_bytes=None, duration_seconds=payload.duration_seconds, model=payload.model,
        language=payload.language, detected_language=payload.language, status="done",
        progress=1.0, stage=None, word_count=sum(len(s.text.split()) for s in segments),
        finished_at=datetime.now(timezone.utc),
    )
    return JobOut.from_domain(job)


@router.get("/{job_id}", response_model=JobOut)
def get_job(
    job_id: UUID,
    current_user: User = Depends(get_current_user),
    repo: PostgresJobRepository = Depends(get_repo),
):
    job = repo.get_job(job_id)
    if job is None or job.owner_id != current_user.id:
        raise HTTPException(404, "Job not found")
    return JobOut.from_domain(job)


@router.delete("/{job_id}", status_code=204)
def delete_job(
    job_id: UUID,
    current_user: User = Depends(get_current_user),
    repo: PostgresJobRepository = Depends(get_repo),
    queue: Queue = Depends(get_queue),
):
    job = repo.get_job(job_id, include_segments=False)
    if job is None or job.owner_id != current_user.id:
        raise HTTPException(404, "Job not found")

    try:
        RQJob.fetch(str(job_id), connection=queue.connection).cancel()
    except Exception:
        pass  # already started, already finished, or never queued — fine either way

    if job.stored_path:
        Path(job.stored_path).unlink(missing_ok=True)
    repo.delete_job(job_id)


@router.post("/{job_id}/transcribe", response_model=JobOut)
def transcribe(
    job_id: UUID,
    payload: TranscribeIn,
    current_user: User = Depends(get_current_user),
    repo: PostgresJobRepository = Depends(get_repo),
    queue: Queue = Depends(get_queue),
):
    job = repo.get_job(job_id, include_segments=False)
    if job is None or job.owner_id != current_user.id:
        raise HTTPException(404, "Job not found")
    return start_transcription(
        job=job, model=payload.model, language=payload.language, repo=repo, queue=queue,
        diarize=payload.diarize, num_speakers=payload.num_speakers,
    )


@router.post("/{job_id}/diarize", response_model=JobOut)
def diarize(
    job_id: UUID,
    payload: DiarizeIn,
    current_user: User = Depends(get_current_user),
    repo: PostgresJobRepository = Depends(get_repo),
    queue: Queue = Depends(get_queue),
):
    job = repo.get_job(job_id, include_segments=False)
    if job is None or job.owner_id != current_user.id:
        raise HTTPException(404, "Job not found")
    return start_diarization(job=job, num_speakers=payload.num_speakers, repo=repo, queue=queue)


@router.post("/{job_id}/speakers/rename", response_model=JobOut)
def rename_speaker(
    job_id: UUID,
    payload: RenameSpeakerIn,
    current_user: User = Depends(get_current_user),
    repo: PostgresJobRepository = Depends(get_repo),
):
    """Renames a speaker throughout the transcript ("Hablante 1" → "Dani"),
    so exports carry real names."""
    job = repo.get_job(job_id, include_segments=False)
    if job is None or job.owner_id != current_user.id:
        raise HTTPException(404, "Job not found")
    new = payload.new.strip()
    if not new:
        raise HTTPException(400, "El nombre no puede estar vacío")
    if repo.rename_speaker(job_id, payload.old, new) == 0:
        raise HTTPException(404, "Ese hablante no existe en esta transcripción")
    return JobOut.from_domain(repo.get_job(job_id))


@router.get("/{job_id}/export")
def export_job(
    job_id: UUID,
    format: ExportFormat,
    current_user: User = Depends(get_current_user),
    repo: PostgresJobRepository = Depends(get_repo),
):
    job = repo.get_job(job_id)
    if job is None or job.owner_id != current_user.id:
        raise HTTPException(404, "Job not found")
    if job.status != "done":
        raise HTTPException(409, "El trabajo todavía no tiene una transcripción lista")

    content: bytes
    if format == "pdf":
        content = to_pdf(job)
    else:
        content = TEXT_EXPORTERS[format](job).encode("utf-8")

    base_name = Path(job.original_filename).stem
    filename = f"{base_name}.{format}"
    # Content-Disposition headers are latin-1 only; a tilde or ñ in the
    # original filename raises UnicodeEncodeError unless it's RFC 5987
    # percent-encoded in a filename* fallback.
    ascii_filename = filename.encode("ascii", "replace").decode("ascii").replace("?", "_")
    return Response(
        content=content,
        media_type=EXPORT_MIME_TYPES[format],
        headers={
            "Content-Disposition": (
                f'attachment; filename="{ascii_filename}"; '
                f"filename*=UTF-8''{quote(filename)}"
            )
        },
    )


@router.get("/{job_id}/media", response_model=MediaDetailsOut)
def get_job_media(
    job_id: UUID,
    current_user: User = Depends(get_current_user),
    repo: PostgresJobRepository = Depends(get_repo),
):
    """Technical details of the original audio (ffprobe), for the
    transcript page. 404 when the audio is gone (imported/purged)."""
    job = repo.get_job(job_id, include_segments=False)
    if job is None or job.owner_id != current_user.id:
        raise HTTPException(404, "Job not found")
    if not job.stored_path or not Path(job.stored_path).is_file():
        raise HTTPException(404, "El audio de esta transcripción ya no está disponible")
    try:
        return MediaDetailsOut(**probe_media_details(Path(job.stored_path)))
    except ValueError:
        raise HTTPException(422, "No se pudo leer la información del audio")


# Python's mimetypes table misses or mislabels several common audio
# extensions (e.g. .m4a, .opus), and browsers refuse to play <audio> served
# with a wrong type.
AUDIO_MIME_TYPES: dict[str, str] = {
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".mp4": "audio/mp4",
    ".aac": "audio/aac",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".oga": "audio/ogg",
    ".opus": "audio/ogg",
    ".flac": "audio/flac",
    ".webm": "audio/webm",
}


@router.get("/{job_id}/audio")
def get_job_audio(
    job_id: UUID,
    download: bool = False,
    current_user: User = Depends(get_current_user),
    repo: PostgresJobRepository = Depends(get_repo),
):
    """Serves the original uploaded audio: inline for the in-page player
    (FileResponse handles Range requests, so seeking works) or as an
    attachment with ?download=true."""
    job = repo.get_job(job_id, include_segments=False)
    if job is None or job.owner_id != current_user.id:
        raise HTTPException(404, "Job not found")
    if not job.stored_path or not Path(job.stored_path).is_file():
        raise HTTPException(404, "El audio de esta transcripción ya no está disponible")

    path = Path(job.stored_path)
    ext = path.suffix.lower()
    media_type = (
        AUDIO_MIME_TYPES.get(ext)
        or mimetypes.guess_type(job.original_filename)[0]
        or job.mime_type
        or "application/octet-stream"
    )
    filename = job.original_filename
    if Path(filename).suffix.lower() != ext:
        filename = f"{Path(filename).stem}{ext}"
    return FileResponse(
        path,
        media_type=media_type,
        filename=filename,
        content_disposition_type="attachment" if download else "inline",
    )


def _sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


def _stream_job_events(job_id: UUID) -> Iterator[str]:
    while True:
        session = new_session()
        try:
            repo = PostgresJobRepository(session)
            job = repo.get_job(job_id, include_segments=False)
        finally:
            session.close()

        if job is None:
            yield _sse("error", {"status": "error", "message": "Job not found"})
            return

        if job.status == "error":
            yield _sse("error", {"status": "error", "message": job.error_message or ""})
            return

        if job.status == "done":
            session = new_session()
            try:
                full_job = PostgresJobRepository(session).get_job(job_id, include_segments=True)
            finally:
                session.close()
            segment_count = len(full_job.segments) if full_job else 0
            yield _sse(
                "done",
                {
                    "status": "done",
                    "segment_count": segment_count,
                    "detected_language": job.detected_language,
                },
            )
            return

        elapsed_seconds = 0.0
        if job.started_at is not None:
            elapsed_seconds = (datetime.now(timezone.utc) - job.started_at).total_seconds()

        yield _sse(
            "progress",
            {
                "progress": job.progress,
                "status": job.status,
                "stage": job.stage,
                "elapsed_seconds": elapsed_seconds,
            },
        )
        time.sleep(SSE_POLL_INTERVAL_SECONDS)


@router.get("/{job_id}/events")
def job_events(
    job_id: UUID,
    current_user: User = Depends(get_current_user),
    repo: PostgresJobRepository = Depends(get_repo),
):
    job = repo.get_job(job_id, include_segments=False)
    if job is None or job.owner_id != current_user.id:
        raise HTTPException(404, "Job not found")
    return StreamingResponse(
        _stream_job_events(job_id),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
