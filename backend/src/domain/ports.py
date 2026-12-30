from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Callable, Iterator, Protocol
from uuid import UUID

from domain.models import Job, Segment, TranscriptionInfo, User


class TranscriptionEngine(Protocol):
    def transcribe(
        self,
        audio_path: Path,
        *,
        language: str | None,
        word_timestamps: bool = False,
        vocabulary: list[str] | None = None,
    ) -> tuple[TranscriptionInfo, Iterator[Segment]]: ...


class JobRepository(Protocol):
    def create_job(self, **fields) -> Job: ...
    def get_job(self, job_id: UUID, *, include_segments: bool = True) -> Job | None: ...
    def list_jobs(self, owner_id: UUID, *, limit: int, offset: int) -> list[Job]: ...
    def update_job(self, job_id: UUID, **fields) -> None: ...
    def insert_segments(self, job_id: UUID, segments: list[Segment]) -> None: ...
    def clear_segments(self, job_id: UUID) -> None: ...
    def list_segments(self, job_id: UUID) -> list[Segment]: ...
    def count_active_jobs(self) -> int: ...
    def list_finished_jobs_before(self, cutoff: datetime) -> list[Job]: ...
    def delete_job(self, job_id: UUID) -> None: ...
    def mark_stuck_processing_as_error(self, message: str) -> int: ...


class UserRepository(Protocol):
    def get_by_email(self, email: str) -> User | None: ...
    def get_by_id(self, user_id: UUID) -> User | None: ...
    def upsert_user(self, *, email: str, password_hash: str, display_name: str) -> User: ...


@dataclass
class AudioInfo:
    duration_seconds: float
    has_audio_stream: bool


class AudioProbe(Protocol):
    def probe(self, path: Path) -> AudioInfo: ...


@dataclass
class SpeakerTurn:
    start_seconds: float
    end_seconds: float
    speaker: str


class Diarizer(Protocol):
    def diarize(
        self,
        path: Path,
        *,
        num_speakers: int | None = None,
        on_progress: Callable[[float], None] | None = None,
    ) -> list[SpeakerTurn]: ...
