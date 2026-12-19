from pathlib import Path
from typing import Optional

from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.dataset import Dataset


class DatasetService:
    DATASET_DIR = Path("data/datasets").resolve()

    @staticmethod
    def _ownership_filter(user_id: int, assigned_patient_ids: set[str] | None = None):
        if assigned_patient_ids:
            return or_(
                Dataset.user_id == user_id,
                Dataset.patient_id.in_(assigned_patient_ids),
            )
        return Dataset.user_id == user_id

    @staticmethod
    async def get_accessible_datasets(
        db: AsyncSession,
        *,
        user_id: int,
        assigned_patient_ids: set[str] | None = None,
        limit: int = 50,
        offset: int = 0,
        file_type: str | None = None,
    ) -> list[Dataset]:
        conditions = [DatasetService._ownership_filter(user_id, assigned_patient_ids)]
        if file_type:
            conditions.append(Dataset.file_type == file_type.strip().lower())
        result = await db.execute(
            select(Dataset)
            .where(and_(*conditions))
            .order_by(Dataset.created_at.desc())
            .offset(offset)
            .limit(limit)
        )
        return list(result.scalars().all())

    @staticmethod
    async def get_dataset_by_id(
        db: AsyncSession,
        dataset_id: int,
    ) -> Dataset | None:
        result = await db.execute(
            select(Dataset).where(Dataset.id == dataset_id)
        )
        return result.scalar_one_or_none()

    @staticmethod
    def build_dataset(
        *,
        user_id: int,
        patient_id: str | None,
        name: str,
        description: str | None,
        file_name: str,
        file_path: str,
        file_type: str,
        organization_id: Optional[str] = "org-default",
        is_public: bool = False,
    ) -> Dataset:
        return Dataset(
            user_id=user_id,
            organization_id=organization_id or "org-default",
            patient_id=patient_id,
            is_public=is_public,
            name=name,
            description=description,
            file_name=file_name,
            file_path=file_path,
            file_type=file_type,
        )
