from datetime import datetime, timezone

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, JSON, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base

GenericJSON = JSON().with_variant(JSONB, "postgresql")


class LabRequest(Base):
    """
    Laboratory request & report workflow entity connecting ordering doctors,
    assigned lab technicians, validated lab results, and patient-approved release.
    """

    __tablename__ = "lab_requests"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, index=True)
    organization_id: Mapped[str | None] = mapped_column(
        String(64), nullable=True, index=True, default="org-default"
    )
    patient_id: Mapped[str] = mapped_column(String(128), nullable=False, index=True)
    patient_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    test_type: Mapped[str] = mapped_column(String(128), nullable=False)
    status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="assigned", index=True
    )  # assigned | in_progress | validated | submitted_to_doctor | reviewed
    assigned_lab_tech_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    ordering_doctor_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    assigned_by_user_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    lab_results_json: Mapped[dict | None] = mapped_column(GenericJSON, nullable=True)
    validation_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="pending"
    )  # pending | valid | flagged
    validation_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    technician_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    doctor_review_notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    dataset_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("datasets.id", ondelete="SET NULL"), nullable=True
    )
    ecg_analysis_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    doctor_approved: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, index=True
    )
    approved_by_user_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    submitted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        server_default=func.now(),
        nullable=False,
        index=True,
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        server_default=func.now(),
        onupdate=lambda: datetime.now(timezone.utc),
        nullable=False,
    )
