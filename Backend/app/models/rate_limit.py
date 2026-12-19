from sqlalchemy import Float, Integer, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class RateLimitEntry(Base):
    """Shared database-backed fixed-window rate limit counter bucket."""

    __tablename__ = "rate_limit_entries"

    bucket_key: Mapped[str] = mapped_column(String(255), primary_key=True)
    count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    window_start: Mapped[float] = mapped_column(Float, nullable=False)
    reset_at: Mapped[float] = mapped_column(Float, nullable=False, index=True)
