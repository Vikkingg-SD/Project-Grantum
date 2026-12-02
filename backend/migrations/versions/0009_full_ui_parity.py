"""Add full pre-backend UI parity schema columns and nullable attempt grant_id."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0009"
down_revision = "0008"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "accounts",
        sa.Column("digest_enabled", sa.Boolean(), server_default=sa.text("true"), nullable=False),
    )
    op.add_column(
        "accounts",
        sa.Column(
            "preferences",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
    )

    op.alter_column(
        "projects",
        "region",
        existing_type=sa.String(length=120),
        type_=sa.String(length=500),
        existing_nullable=False,
    )
    op.alter_column(
        "projects",
        "project_type",
        existing_type=sa.String(length=12),
        type_=sa.String(length=24),
        existing_nullable=True,
    )
    op.add_column(
        "projects",
        sa.Column(
            "dossier",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
    )
    op.add_column(
        "projects",
        sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "projects",
        sa.Column("profile_audit", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )

    op.add_column(
        "opportunities",
        sa.Column("stage", sa.String(length=48), server_default="", nullable=False),
    )
    op.add_column(
        "opportunities",
        sa.Column("participation", sa.String(length=48), server_default="", nullable=False),
    )
    op.add_column(
        "opportunities",
        sa.Column("team_size", sa.String(length=32), server_default="", nullable=False),
    )
    op.add_column(
        "opportunities",
        sa.Column(
            "eligibility_criteria",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
    )

    op.alter_column(
        "attempts",
        "grant_id",
        existing_type=sa.String(length=64),
        nullable=True,
    )
    op.add_column(
        "attempts",
        sa.Column("template_kind", sa.String(length=24), server_default="grant", nullable=False),
    )
    op.add_column(
        "attempts",
        sa.Column(
            "template_applied", sa.Boolean(), server_default=sa.text("false"), nullable=False
        ),
    )
    op.add_column(
        "attempts",
        sa.Column(
            "removed_catalog_sections",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
    )
    op.add_column(
        "attempts",
        sa.Column(
            "workbench_meta",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'{}'::jsonb"),
            nullable=False,
        ),
    )

    op.add_column(
        "attempt_revisions",
        sa.Column("summary", sa.String(length=240), server_default="", nullable=False),
    )
    op.add_column(
        "attempt_revisions",
        sa.Column("author_name", sa.String(length=120), server_default="", nullable=False),
    )

    op.add_column(
        "bounties",
        sa.Column("link_confirmed", sa.Boolean(), server_default=sa.text("false"), nullable=False),
    )
    op.add_column(
        "bounties",
        sa.Column(
            "priority_tag", sa.String(length=32), server_default="#medium-priority", nullable=False
        ),
    )
    op.add_column(
        "bounties",
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
    )
    op.add_column(
        "bounties",
        sa.Column("submitted_at", sa.DateTime(timezone=True), nullable=True),
    )

    op.add_column(
        "notices",
        sa.Column("destination", sa.String(length=240), nullable=True),
    )


def downgrade():
    op.drop_column("notices", "destination")

    op.drop_column("bounties", "submitted_at")
    op.drop_column("bounties", "created_at")
    op.drop_column("bounties", "priority_tag")
    op.drop_column("bounties", "link_confirmed")

    op.drop_column("attempt_revisions", "author_name")
    op.drop_column("attempt_revisions", "summary")

    op.drop_column("attempts", "workbench_meta")
    op.drop_column("attempts", "removed_catalog_sections")
    op.drop_column("attempts", "template_applied")
    op.drop_column("attempts", "template_kind")
    op.execute(
        "DELETE FROM attempt_tasks WHERE attempt_id IN (SELECT id FROM attempts WHERE grant_id IS NULL)"
    )
    op.execute(
        "DELETE FROM attempt_audits WHERE attempt_id IN (SELECT id FROM attempts WHERE grant_id IS NULL)"
    )
    op.execute(
        "DELETE FROM attempt_revisions WHERE attempt_id IN (SELECT id FROM attempts WHERE grant_id IS NULL)"
    )
    op.execute("DELETE FROM attempts WHERE grant_id IS NULL")
    op.alter_column(
        "attempts",
        "grant_id",
        existing_type=sa.String(length=64),
        nullable=False,
    )

    op.drop_column("opportunities", "eligibility_criteria")
    op.drop_column("opportunities", "team_size")
    op.drop_column("opportunities", "participation")
    op.drop_column("opportunities", "stage")

    op.drop_column("projects", "profile_audit")
    op.drop_column("projects", "archived_at")
    op.drop_column("projects", "dossier")
    op.alter_column(
        "projects",
        "project_type",
        existing_type=sa.String(length=24),
        type_=sa.String(length=12),
        existing_nullable=True,
        postgresql_using="LEFT(project_type, 12)",
    )
    op.alter_column(
        "projects",
        "region",
        existing_type=sa.String(length=500),
        type_=sa.String(length=120),
        existing_nullable=False,
        postgresql_using="LEFT(region, 120)",
    )

    op.drop_column("accounts", "preferences")
    op.drop_column("accounts", "digest_enabled")
