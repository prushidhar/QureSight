from datetime import datetime
from sqlalchemy import JSON, Boolean, DateTime, Float, ForeignKey, Integer, Numeric, String, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base

GenericJSON = JSON().with_variant(JSONB, "postgresql")


class EcgAnalysisRecord(Base):
    """Stores ownership-scoped ECG signal classification summaries without leaking across users."""

    __tablename__ = "ecg_analyses"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, index=True)
    user_id: Mapped[int] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    organization_id: Mapped[str | None] = mapped_column(
        String(64), nullable=True, index=True, default="org-default"
    )
    patient_id: Mapped[str | None] = mapped_column(String(128), nullable=True, index=True)
    record_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    source_type: Mapped[str] = mapped_column(String(32), nullable=False, default="physionet_mitdb")
    lead_name: Mapped[str] = mapped_column(String(32), nullable=False, default="MLII")
    sampling_rate_hz: Mapped[float] = mapped_column(Float, nullable=False, default=360.0)
    duration_sec: Mapped[float] = mapped_column(Float, nullable=False, default=10.0)
    predicted_rhythm: Mapped[str] = mapped_column(String(64), nullable=False)
    is_abnormal: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    risk_score: Mapped[float] = mapped_column(Numeric(5, 2), nullable=False, default=0.0)
    confidence_pct: Mapped[float] = mapped_column(Numeric(5, 2), nullable=False, default=50.0)
    total_beats: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    normal_beats: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    abnormal_beats: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    heart_rate_bpm: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    model_version: Mapped[str] = mapped_column(String(64), nullable=False, default="mitdb-rf-v1.0.0")
    summary_json: Mapped[dict | None] = mapped_column(GenericJSON, nullable=True)
    doctor_approved: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False, index=True)
    approved_by_user_id: Mapped[int | None] = mapped_column(
        Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False, index=True
    )
