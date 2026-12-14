"""Allow jobs.status = 'pending': audio uploaded, waiting for the user to
pick a model and start the transcription."""
from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint("jobs_status_check", "jobs", type_="check")
    op.create_check_constraint(
        "jobs_status_check",
        "jobs",
        "status IN ('pending','queued','processing','done','error')",
    )


def downgrade() -> None:
    # Pending jobs never started; mark them as errors so the old constraint holds.
    op.execute(
        "UPDATE jobs SET status = 'error', error_message = 'Sin transcribir' "
        "WHERE status = 'pending'"
    )
    op.drop_constraint("jobs_status_check", "jobs", type_="check")
    op.create_check_constraint(
        "jobs_status_check",
        "jobs",
        "status IN ('queued','processing','done','error')",
    )
