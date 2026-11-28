"""Persist onboarding profile completion and project presets."""

import sqlalchemy as sa
from alembic import op

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "accounts",
        sa.Column("profile_completed", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.add_column("projects", sa.Column("project_type", sa.String(12), nullable=True))
    op.add_column("memberships", sa.Column("project_role", sa.String(12), nullable=True))


def downgrade():
    op.drop_column("memberships", "project_role")
    op.drop_column("projects", "project_type")
    op.drop_column("accounts", "profile_completed")
