"""jobs.num_speakers: how many people the user said are talking (NULL =
estimate automatically). Only meaningful when jobs.diarize is true."""
import sqlalchemy as sa
from alembic import op

revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("jobs", sa.Column("num_speakers", sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column("jobs", "num_speakers")
