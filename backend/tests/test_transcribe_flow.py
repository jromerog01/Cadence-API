import sys
from datetime import datetime, timezone
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi import HTTPException

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))

from api import job_creation
from domain.models import Job, Segment


class FakeRepo:
    def __init__(self, job=None):
        self.job = job
        self.active = 0
        self.cleared = False

    def create_job(self, **fields):
        self.job = Job(created_at=datetime.now(timezone.utc), **fields)
        return self.job

    def get_job(self, job_id, include_segments=True):
        return self.job

    def update_job(self, job_id, **fields):
        for k, v in fields.items():
            setattr(self.job, k, v)

    def clear_segments(self, job_id):
        self.cleared = True
        self.job.segments = []

    def count_active_jobs(self):
        return self.active


class FakeQueue:
    connection = None

    def __init__(self):
        self.enqueued = []

    def enqueue(self, fn, *args, **kwargs):
        self.enqueued.append((args, kwargs))


class FakeProbe:
    def probe(self, path):
        class Info:
            has_audio_stream = True
            duration_seconds = 12.0
        return Info()


@pytest.fixture(autouse=True)
def _no_rq_fetch(monkeypatch):
    monkeypatch.setattr(job_creation.RQJob, "fetch", lambda *a, **k: (_ for _ in ()).throw(LookupError()))


def _finalize(tmp_path, repo, queue, start, model="medium"):
    dest = tmp_path / "a.m4a"
    dest.write_bytes(b"x")
    return job_creation.finalize_job(
        job_id=uuid4(), owner_id=uuid4(), original_filename="a.m4a", dest=dest,
        mime_type=None, size_bytes=1, model=model, language=None,
        repo=repo, queue=queue, probe=FakeProbe(), start=start,
    )


def test_upload_without_start_stays_pending(tmp_path):
    repo, queue = FakeRepo(), FakeQueue()
    out = _finalize(tmp_path, repo, queue, start=False)
    assert out.status == "pending"
    assert queue.enqueued == []


def test_upload_with_start_enqueues_like_before(tmp_path):
    repo, queue = FakeRepo(), FakeQueue()
    out = _finalize(tmp_path, repo, queue, start=True)
    assert out.status == "queued"
    assert len(queue.enqueued) == 1


def test_start_pending_job_with_chosen_model(tmp_path):
    repo, queue = FakeRepo(), FakeQueue()
    _finalize(tmp_path, repo, queue, start=False, model="small")
    out = job_creation.start_transcription(
        job=repo.job, model="large-v3-turbo", language="es", repo=repo, queue=queue
    )
    assert out.status == "queued" and out.model == "large-v3-turbo" and out.language == "es"
    assert queue.enqueued[0][1]["job_timeout"] >= 3600


def test_retranscribe_done_job_clears_previous_result(tmp_path):
    repo, queue = FakeRepo(), FakeQueue()
    _finalize(tmp_path, repo, queue, start=False)
    repo.job.status, repo.job.word_count = "done", 10
    repo.job.segments = [Segment(0, 0.0, 1.0, "hola")]
    out = job_creation.start_transcription(job=repo.job, model="small", language=None, repo=repo, queue=queue)
    assert repo.cleared and out.word_count is None and out.status == "queued"


def test_start_rejections(tmp_path):
    repo, queue = FakeRepo(), FakeQueue()
    _finalize(tmp_path, repo, queue, start=False)

    with pytest.raises(HTTPException) as exc:
        job_creation.start_transcription(job=repo.job, model="nope", language=None, repo=repo, queue=queue)
    assert exc.value.status_code == 400

    repo.active = job_creation.MAX_CONCURRENT_JOBS
    with pytest.raises(HTTPException) as exc:
        job_creation.start_transcription(job=repo.job, model="small", language=None, repo=repo, queue=queue)
    assert exc.value.status_code == 429
    repo.active = 0

    repo.job.status = "processing"
    with pytest.raises(HTTPException) as exc:
        job_creation.start_transcription(job=repo.job, model="small", language=None, repo=repo, queue=queue)
    assert exc.value.status_code == 409

    repo.job.status = "pending"
    Path(repo.job.stored_path).unlink()
    with pytest.raises(HTTPException) as exc:
        job_creation.start_transcription(job=repo.job, model="small", language=None, repo=repo, queue=queue)
    assert exc.value.status_code == 409
    assert queue.enqueued == []
