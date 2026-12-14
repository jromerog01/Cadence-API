import sys
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi import HTTPException

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))

from api.routes import jobs
from api.schemas import JobOut
from domain.models import Job, User


class FakeRepo:
    def __init__(self, job):
        self.job = job

    def get_job(self, job_id, include_segments=True):
        return self.job if self.job and self.job.id == job_id else None


def _job(owner, stored_path, filename="Reunión.m4a"):
    return Job(
        id=uuid4(), owner_id=owner.id, original_filename=filename,
        stored_path=str(stored_path) if stored_path else None,
        mime_type="application/octet-stream", size_bytes=4, model="small",
        created_at=datetime.now(timezone.utc),
    )


def test_audio_served_to_owner_with_correct_type(tmp_path):
    owner = User(uuid4(), "owner@example.com", None, "Owner")
    audio = tmp_path / "abc.m4a"
    audio.write_bytes(b"fake")
    job = _job(owner, audio)

    res = jobs.get_job_audio(job.id, download=True, current_user=owner, repo=FakeRepo(job))
    assert res.media_type == "audio/mp4"
    assert res.headers["content-disposition"].startswith("attachment;")
    assert "Reuni%C3%B3n.m4a" in res.headers["content-disposition"]

    inline = jobs.get_job_audio(job.id, download=False, current_user=owner, repo=FakeRepo(job))
    assert inline.headers["content-disposition"].startswith("inline;")
    assert JobOut.from_domain(job).has_audio is True


def test_audio_hidden_from_other_users_and_missing_files(tmp_path):
    owner = User(uuid4(), "owner@example.com", None, "Owner")
    other = User(uuid4(), "other@example.com", None, "Other")
    audio = tmp_path / "abc.wav"
    audio.write_bytes(b"fake")
    job = _job(owner, audio, "nota.wav")

    with pytest.raises(HTTPException) as exc:
        jobs.get_job_audio(job.id, current_user=other, repo=FakeRepo(job))
    assert exc.value.status_code == 404

    audio.unlink()  # e.g. purged by retention
    with pytest.raises(HTTPException) as exc:
        jobs.get_job_audio(job.id, current_user=owner, repo=FakeRepo(job))
    assert exc.value.status_code == 404
    assert JobOut.from_domain(job).has_audio is False

    imported = _job(owner, None)
    assert JobOut.from_domain(imported).has_audio is False
