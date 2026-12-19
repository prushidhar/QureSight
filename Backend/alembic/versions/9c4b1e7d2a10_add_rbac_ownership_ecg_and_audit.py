"""add rbac ownership, ecg analyses, and privacy audit logs

Revision ID: 9c4b1e7d2a10
Revises: 5eb94593c18f
Create Date: 2026-12-19 18:05:00.000000

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "9c4b1e7d2a10"
down_revision: Union[str, Sequence[str], None] = "5eb94593c18f"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _has_column(inspector: sa.Inspector, table: str, column: str) -> bool:
    return any(col["name"] == column for col in inspector.get_columns(table))


def upgrade() -> None:
    """Add RBAC organization columns, ECG analysis storage, and audit trail."""
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    if "users" in tables and not _has_column(inspector, "users", "organization_id"):
        op.add_column(
            "users",
            sa.Column("organization_id", sa.String(length=64), nullable=True, server_default="org-default"),
        )

    if "screenings" in tables and not _has_column(inspector, "screenings", "organization_id"):
        op.add_column(
            "screenings",
            sa.Column("organization_id", sa.String(length=64), nullable=True, server_default="org-default"),
        )

    if "datasets" in tables:
        if not _has_column(inspector, "datasets", "user_id"):
            op.add_column("datasets", sa.Column("user_id", sa.Integer(), nullable=True))
        if not _has_column(inspector, "datasets", "organization_id"):
            op.add_column(
                "datasets",
                sa.Column("organization_id", sa.String(length=64), nullable=True, server_default="org-default"),
            )
        if not _has_column(inspector, "datasets", "is_public"):
            op.add_column(
                "datasets",
                sa.Column("is_public", sa.Boolean(), nullable=False, server_default=sa.false()),
            )

    if "ecg_analyses" not in tables:
        op.create_table(
            "ecg_analyses",
            sa.Column("id", sa.String(length=64), primary_key=True, nullable=False),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("organization_id", sa.String(length=64), nullable=True, server_default="org-default"),
            sa.Column("record_id", sa.String(length=64), nullable=False),
            sa.Column("source_type", sa.String(length=32), nullable=False, server_default="physionet_mitdb"),
            sa.Column("lead_name", sa.String(length=32), nullable=False, server_default="MLII"),
            sa.Column("sampling_rate_hz", sa.Float(), nullable=False, server_default="360"),
            sa.Column("duration_sec", sa.Float(), nullable=False, server_default="10"),
            sa.Column("predicted_rhythm", sa.String(length=64), nullable=False),
            sa.Column("is_abnormal", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("risk_score", sa.Numeric(precision=5, scale=2), nullable=False, server_default="0"),
            sa.Column("confidence_pct", sa.Numeric(precision=5, scale=2), nullable=False, server_default="50"),
            sa.Column("total_beats", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("normal_beats", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("abnormal_beats", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("heart_rate_bpm", sa.Float(), nullable=False, server_default="0"),
            sa.Column("model_version", sa.String(length=64), nullable=False, server_default="mitdb-rf-v1.0.0"),
            sa.Column("summary_json", sa.JSON(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        )
        op.create_index(op.f("ix_ecg_analyses_user_id"), "ecg_analyses", ["user_id"], unique=False)
        op.create_index(op.f("ix_ecg_analyses_record_id"), "ecg_analyses", ["record_id"], unique=False)

    if "audit_logs" not in tables:
        op.create_table(
            "audit_logs",
            sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True, nullable=False),
            sa.Column("event_type", sa.String(length=64), nullable=False),
            sa.Column("actor_user_id", sa.Integer(), nullable=True),
            sa.Column("actor_role", sa.String(length=32), nullable=False, server_default="UNKNOWN"),
            sa.Column("organization_id", sa.String(length=64), nullable=True),
            sa.Column("resource_type", sa.String(length=64), nullable=False),
            sa.Column("resource_id", sa.String(length=128), nullable=True),
            sa.Column("outcome", sa.String(length=24), nullable=False, server_default="allowed"),
            sa.Column("status_code", sa.Integer(), nullable=False, server_default="200"),
            sa.Column("ip_address", sa.String(length=64), nullable=True),
            sa.Column("detail_summary", sa.String(length=255), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        )
        op.create_index(op.f("ix_audit_logs_event_type"), "audit_logs", ["event_type"], unique=False)
        op.create_index(op.f("ix_audit_logs_actor_user_id"), "audit_logs", ["actor_user_id"], unique=False)


def downgrade() -> None:
    """Revert RBAC, ECG analysis, and audit trail additions."""
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    if "audit_logs" in tables:
        op.drop_table("audit_logs")
    if "ecg_analyses" in tables:
        op.drop_table("ecg_analyses")
