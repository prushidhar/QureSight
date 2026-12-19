from datetime import datetime
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field


class DatasetResponse(BaseModel):
    id: int
    name: str
    description: str | None
    file_name: str
    file_type: str
    patient_id: Optional[str] = Field(default=None)
    created_at: datetime

    model_config = ConfigDict(
        from_attributes=True,
    )


class DatasetUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=200)
    description: Optional[str] = Field(default=None, max_length=1000)
    patient_id: Optional[str] = Field(default=None, pattern=r"^[A-Za-z0-9_.-]{1,64}$", max_length=64)

    model_config = ConfigDict(extra="forbid")


class DatasetListResponse(BaseModel):
    datasets: list[DatasetResponse]
