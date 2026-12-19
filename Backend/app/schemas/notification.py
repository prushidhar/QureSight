import re
from datetime import datetime
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator

SAFE_NOTIF_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


class NotificationCreate(BaseModel):
    id: str | None = Field(default=None, max_length=64)
    title: str = Field(..., min_length=1, max_length=255)
    category: Literal["system", "disease", "security", "audit"] = "system"
    message: str = Field(..., min_length=1, max_length=2000)
    actionUrl: str | None = Field(None, alias="action_url", max_length=255)

    model_config = ConfigDict(populate_by_name=True)

    @field_validator("id")
    @classmethod
    def validate_id(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = v.strip()
        if not SAFE_NOTIF_ID_RE.match(cleaned):
            raise ValueError("Invalid notification id format.")
        return cleaned

    @field_validator("actionUrl")
    @classmethod
    def validate_action_url(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = v.strip()
        if cleaned and not cleaned.startswith("/"):
            raise ValueError("actionUrl must be a safe internal relative route starting with '/'.")
        return cleaned


class NotificationResponse(BaseModel):
    id: str
    title: str
    category: str
    message: str
    isRead: bool = Field(..., serialization_alias="read", validation_alias="is_read")
    actionUrl: str | None = Field(None, serialization_alias="actionUrl", validation_alias="action_url")
    createdAt: datetime = Field(..., serialization_alias="createdAt", validation_alias="created_at")

    model_config = {
        "populate_by_name": True,
        "from_attributes": True,
    }
