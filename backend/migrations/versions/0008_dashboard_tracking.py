"""Add saved and visited grant tracking plus query/FK indexes."""

import sqlalchemy as sa
from alembic import op

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "account_saved_grants",
        sa.Column("account_id", sa.String(length=36), nullable=False),
        sa.Column("grant_id", sa.String(length=64), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["account_id"], ["accounts.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["grant_id"], ["opportunities.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("account_id", "grant_id"),
    )
    op.create_index(
        "ix_account_saved_grants_account_created",
        "account_saved_grants",
        ["account_id", "created_at"],
    )

    op.create_table(
        "account_visited_grants",
        sa.Column("account_id", sa.String(length=36), nullable=False),
        sa.Column("grant_id", sa.String(length=64), nullable=False),
        sa.Column("match_pct", sa.Integer(), server_default="0", nullable=False),
        sa.Column(
            "visited_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("match_pct BETWEEN 0 AND 100", name="ck_visited_grants_match_pct"),
        sa.ForeignKeyConstraint(["account_id"], ["accounts.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["grant_id"], ["opportunities.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("account_id", "grant_id"),
    )
    op.create_index(
        "ix_account_visited_grants_account_match",
        "account_visited_grants",
        ["account_id", "match_pct"],
    )

    op.create_index(
        "ix_attempts_project_updated",
        "attempts",
        ["project_id", "updated_at"],
    )
    op.create_index("ix_attempts_grant_id", "attempts", ["grant_id"])
    op.create_index("ix_bounties_status", "bounties", ["status"])


def downgrade():
    op.drop_index("ix_bounties_status", table_name="bounties")
    op.drop_index("ix_attempts_grant_id", table_name="attempts")
    op.drop_index("ix_attempts_project_updated", table_name="attempts")

    op.drop_index("ix_account_visited_grants_account_match", table_name="account_visited_grants")
    op.drop_table("account_visited_grants")

    op.drop_index("ix_account_saved_grants_account_created", table_name="account_saved_grants")
    op.drop_table("account_saved_grants")
