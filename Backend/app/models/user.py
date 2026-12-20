from datetime import datetime
from sqlalchemy import Boolean, DateTime, String, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(
        primary_key=True,
        index=True,
    )

    username: Mapped[str | None] = mapped_column(
        String(100),
        nullable=True,
        index=True,
    )

    full_name: Mapped[str | None] = mapped_column(
        String(100),
        nullable=True,
    )

    email: Mapped[str] = mapped_column(
        String(255),
        unique=True,
        index=True,
        nullable=False,
    )

    password_hash: Mapped[str | None] = mapped_column(
        String(255),
        nullable=True,
    )

    role: Mapped[str] = mapped_column(
        String(30),
        default="PATIENT",
        nullable=False,
    )

    organization_id: Mapped[str | None] = mapped_column(
        String(64),
        default="org-default",
        nullable=True,
        index=True,
    )

    patient_id: Mapped[str | None] = mapped_column(
        String(64),
        nullable=True,
        index=True,
    )

    auth_provider: Mapped[str] = mapped_column(
        String(30),
        default="LOCAL",
        nullable=False,
    )

    profile_image_url: Mapped[str | None] = mapped_column(
        String(500),
        nullable=True,
    )

    phone: Mapped[str | None] = mapped_column(
        String(32),
        nullable=True,
    )

    preferred_language: Mapped[str | None] = mapped_column(
        String(16),
        default="en",
        nullable=True,
    )

    is_active: Mapped[bool] = mapped_column(
        Boolean,
        default=True,
        nullable=False,
    )

    is_email_verified: Mapped[bool] = mapped_column(
        Boolean,
        default=False,
        nullable=False,
    )

    requested_role: Mapped[str | None] = mapped_column(
        String(30),
        nullable=True,
        index=True,
    )

    approval_status: Mapped[str] = mapped_column(
        String(20),
        default="APPROVED",
        server_default="APPROVED",
        nullable=False,
        index=True,
    )

    approval_notes: Mapped[str | None] = mapped_column(
        String(500),
        nullable=True,
    )

    professional_license: Mapped[str | None] = mapped_column(
        String(128),
        nullable=True,
    )

    department: Mapped[str | None] = mapped_column(
        String(128),
        nullable=True,
    )

    reviewed_by_user_id: Mapped[int | None] = mapped_column(
        nullable=True,
    )

    reviewed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        nullable=False,
    )

    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )