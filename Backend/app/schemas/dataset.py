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


class DatasetListResponse(BaseModel):
    datasets: list[DatasetResponse]
