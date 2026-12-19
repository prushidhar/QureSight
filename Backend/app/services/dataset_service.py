from pathlib import Path
from typing import Optional

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.dataset import Dataset


class DatasetService:
    DATASET_DIR = Path("data/datasets")

    @staticmethod
    async def get_accessible_datasets(
        db: AsyncSession,
        user_id: int,
        organization_id: Optional[str] = None,
        is_admin: bool = False,
    ) -> list[Dataset]:
        if is_admin and organization_id:
            stmt = select(Dataset).where(
                or_(
                    Dataset.user_id == user_id,
                    Dataset.organization_id == organization_id,
                    Dataset.is_public.is_(True),
                )
            )
        else:
            stmt = select(Dataset).where(
                or_(
                    Dataset.user_id == user_id,
                    Dataset.is_public.is_(True),
                )
            )
        result = await db.execute(stmt.order_by(Dataset.created_at.desc()))
        return list(result.scalars().all())

    @staticmethod
    async def get_dataset_by_id(
        db: AsyncSession,
        dataset_id: int,
    ) -> Dataset | None:
        result = await db.execute(select(Dataset).where(Dataset.id == dataset_id))
        return result.scalar_one_or_none()

    @staticmethod
    async def create_dataset(
        db: AsyncSession,
        *,
        user_id: int,
        organization_id: Optional[str],
        name: str,
        description: str | None,
        file_name: str,
        file_path: str,
        file_type: str,
        is_public: bool = False,
    ) -> Dataset:
        dataset = Dataset(
            user_id=user_id,
            organization_id=organization_id or "org-default",
            is_public=is_public,
            name=name,
            description=description,
            file_name=file_name,
            file_path=file_path,
            file_type=file_type,
        )
        db.add(dataset)
        await db.commit()
        await db.refresh(dataset)
        return dataset
