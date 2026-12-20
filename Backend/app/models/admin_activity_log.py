import uuid
from datetime import datetime, timezone

from sqlalchemy import DateTime, Integer, String, event, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class AdminActivityLog(Base):
    """Persistent, read-only log of all administrative governance actions."""

    __tablename__ = "admin_activity_logs"

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid.uuid4()),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        server_default=func.now(),
        nullable=False,
        index=True,
    )
    admin_user_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    admin_email: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    action: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    target_user_id: Mapped[int | None] = mapped_column(Integer, nullable=True, index=True)
    affected_account: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    outcome: Mapped[str] = mapped_column(String(20), nullable=False, index=True)
    details: Mapped[str | None] = mapped_column(String(500), nullable=True)
    request_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)


@event.listens_for(AdminActivityLog, "before_update")
def _prevent_admin_activity_log_update(mapper, connection, target) -> None:
    raise RuntimeError("AdminActivityLog records are strictly read-only and cannot be modified.")


@event.listens_for(AdminActivityLog, "before_delete")
def _prevent_admin_activity_log_delete(mapper, connection, target) -> None:
    raise RuntimeError("AdminActivityLog records are strictly read-only and cannot be deleted.")
