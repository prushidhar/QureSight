from pathlib import Path
from uuid import uuid4

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Request,
    UploadFile,
    status,
)
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import require_permissions
from app.core.database import get_db
from app.core.rbac import Permission, Role, has_permissions, normalize_role
from app.models.user import User
from app.schemas.dataset import (
    DatasetListResponse,
    DatasetResponse,
)
from app.services.audit_service import record_audit_event
from app.services.dataset_service import DatasetService

router = APIRouter(
    prefix="/datasets",
    tags=["Datasets"],
)

DATASET_DIR = Path("data/datasets").resolve()
DATASET_DIR.mkdir(parents=True, exist_ok=True)
MAX_DATASET_BYTES = 10 * 1024 * 1024


def _can_access_dataset(user: User, dataset) -> bool:
    if dataset.is_public or dataset.user_id == user.id:
        return True
    if normalize_role(user.role) == Role.ADMIN:
        u_org = getattr(user, "organization_id", None) or "org-default"
        d_org = getattr(dataset, "organization_id", None) or "org-default"
        return u_org == d_org
    return False


@router.get("", response_model=DatasetListResponse)
async def list_datasets(
    request: Request,
    current_user: User = Depends(require_permissions(Permission.DATASET_READ)),
    db: AsyncSession = Depends(get_db),
):
    datasets = await DatasetService.get_accessible_datasets(
        db=db,
        user_id=current_user.id,
        organization_id=getattr(current_user, "organization_id", None),
        is_admin=normalize_role(current_user.role) == Role.ADMIN,
    )
    await record_audit_event(
        db,
        event_type="dataset.list",
        actor=current_user,
        resource_type="dataset",
        outcome="allowed",
        status_code=status.HTTP_200_OK,
        request=request,
        detail_summary=f"count={len(datasets)}",
    )
    return DatasetListResponse(datasets=datasets)


@router.get("/{dataset_id}", response_model=DatasetResponse)
async def get_dataset(
    dataset_id: int,
    request: Request,
    current_user: User = Depends(require_permissions(Permission.DATASET_READ)),
    db: AsyncSession = Depends(get_db),
):
    dataset = await DatasetService.get_dataset_by_id(db=db, dataset_id=dataset_id)
    if dataset is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Dataset not found",
        )
    if not _can_access_dataset(current_user, dataset):
        await record_audit_event(
            db,
            event_type="authz.denied",
            actor=current_user,
            resource_type="dataset",
            resource_id=str(dataset_id),
            outcome="denied",
            status_code=status.HTTP_403_FORBIDDEN,
            request=request,
            detail_summary="Cross-user private dataset access denied",
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: not authorized for this dataset.",
        )
    return dataset


@router.post("/upload", response_model=DatasetResponse, status_code=status.HTTP_201_CREATED)
async def upload_dataset(
    request: Request,
    name: str = Form(..., min_length=1, max_length=200),
    description: str | None = Form(None),
    file: UploadFile = File(...),
    current_user: User = Depends(require_permissions(Permission.DATASET_UPLOAD_OWN)),
    db: AsyncSession = Depends(get_db),
):
    if not file.filename:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="File name is required",
        )

    clean_orig_name = Path(file.filename).name
    extension = Path(clean_orig_name).suffix.lower()
    if extension != ".csv":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only CSV files are supported",
        )

    content = await file.read()
    if len(content) == 0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded CSV file is empty",
        )
    if len(content) > MAX_DATASET_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="Uploaded dataset exceeds 10 MB limit",
        )

    unique_name = f"{uuid4().hex}{extension}"
    file_path = (DATASET_DIR / unique_name).resolve()
    if file_path.parent != DATASET_DIR:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid upload path")

    try:
        file_path.write_bytes(content)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to save dataset file",
        ) from exc

    dataset = await DatasetService.create_dataset(
        db=db,
        user_id=current_user.id,
        organization_id=getattr(current_user, "organization_id", None) or "org-default",
        name=name.strip(),
        description=description,
        file_name=clean_orig_name,
        file_path=str(file_path),
        file_type="csv",
        is_public=False,
    )
    await record_audit_event(
        db,
        event_type="dataset.upload",
        actor=current_user,
        resource_type="dataset",
        resource_id=str(dataset.id),
        outcome="allowed",
        status_code=status.HTTP_201_CREATED,
        request=request,
        detail_summary=f"bytes={len(content)}",
    )
    return dataset


@router.delete("/{dataset_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_dataset(
    dataset_id: int,
    request: Request,
    current_user: User = Depends(require_permissions(Permission.DATASET_DELETE_OWN)),
    db: AsyncSession = Depends(get_db),
):
    dataset = await DatasetService.get_dataset_by_id(db=db, dataset_id=dataset_id)
    if dataset is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Dataset not found")

    is_owner = dataset.user_id == current_user.id
    is_org_admin = (
        has_permissions(current_user.role, [Permission.DATASET_MANAGE_ORG])
        and (getattr(current_user, "organization_id", None) or "org-default")
        == (getattr(dataset, "organization_id", None) or "org-default")
    )
    if not (is_owner or is_org_admin):
        await record_audit_event(
            db,
            event_type="authz.denied",
            actor=current_user,
            resource_type="dataset",
            resource_id=str(dataset_id),
            outcome="denied",
            status_code=status.HTTP_403_FORBIDDEN,
            request=request,
            detail_summary="Cross-user dataset delete denied",
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: not authorized to delete this dataset.",
        )

    await db.delete(dataset)
    await db.commit()
    try:
        fp = Path(dataset.file_path).resolve()
        if fp.exists() and DATASET_DIR in fp.parents:
            fp.unlink(missing_ok=True)
    except Exception:
        pass

    await record_audit_event(
        db,
        event_type="dataset.delete",
        actor=current_user,
        resource_type="dataset",
        resource_id=str(dataset_id),
        outcome="allowed",
        status_code=status.HTTP_204_NO_CONTENT,
        request=request,
    )
    return None
