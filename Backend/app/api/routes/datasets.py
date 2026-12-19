import csv
import io
import re
from pathlib import Path
from typing import Optional
from uuid import uuid4

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Path as ApiPath,
    Query,
    Request,
    Response,
    UploadFile,
    status,
)
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    enforce_user_rate_limit,
    get_assigned_patient_ids,
    require_clinical_staff,
    require_clinician,
)
from app.core.config import settings
from app.core.database import get_db
from app.core.request_context import get_request_id
from app.core.security import normalize_role
from app.models.user import User
from app.schemas.dataset import (
    DatasetListResponse,
    DatasetResponse,
    DatasetUpdate,
)
from app.services.audit_service import AuditService
from app.services.dataset_service import DatasetService

router = APIRouter(
    prefix="/datasets",
    tags=["Datasets"],
)

DATASET_DIR = Path("data/datasets").resolve()
DATASET_DIR.mkdir(parents=True, exist_ok=True)
SAFE_PATIENT_ID_RE = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")


def _can_access_dataset(dataset, user_id: int, assigned_ids: set[str]) -> bool:
    if dataset.user_id is not None and dataset.user_id == user_id:
        return True
    if dataset.patient_id and dataset.patient_id in assigned_ids:
        return True
    return False


def _resolve_safe_dataset_file(file_path_str: str) -> Path:
    resolved = Path(file_path_str).resolve()
    try:
        resolved.relative_to(DATASET_DIR)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid dataset storage location.",
        ) from exc
    return resolved


@router.get("", response_model=DatasetListResponse)
async def list_datasets(
    request: Request,
    response: Response,
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=10000),
    file_type: Optional[str] = Query(default=None, pattern=r"^(csv)$"),
    current_user: User = Depends(require_clinical_staff),
    db: AsyncSession = Depends(get_db),
):
    rl_headers = await enforce_user_rate_limit(
        request,
        current_user,
        bucket_name="datasets_read",
        limit=settings.RATE_LIMIT_PATIENT_RW_PER_MIN,
    )
    for k, v in rl_headers.items():
        response.headers[k] = v

    assigned_ids = await get_assigned_patient_ids(db, current_user.id)
    datasets = await DatasetService.get_accessible_datasets(
        db,
        user_id=current_user.id,
        assigned_patient_ids=assigned_ids,
        limit=limit,
        offset=offset,
        file_type=file_type,
    )

    await AuditService.record_standalone(
        action="DATASET_LIST",
        resource_type="dataset",
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=normalize_role(current_user.role),
        request_id=get_request_id(),
        detail_code=f"count_{len(datasets)}",
    )
    return DatasetListResponse(datasets=datasets)


@router.get("/{dataset_id}", response_model=DatasetResponse)
async def get_dataset(
    request: Request,
    response: Response,
    dataset_id: int = ApiPath(..., ge=1, le=2_000_000_000),
    current_user: User = Depends(require_clinical_staff),
    db: AsyncSession = Depends(get_db),
):
    rl_headers = await enforce_user_rate_limit(
        request,
        current_user,
        bucket_name="datasets_read",
        limit=settings.RATE_LIMIT_PATIENT_RW_PER_MIN,
    )
    for k, v in rl_headers.items():
        response.headers[k] = v

    dataset = await DatasetService.get_dataset_by_id(db=db, dataset_id=dataset_id)
    if dataset is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Dataset not found")

    assigned_ids = await get_assigned_patient_ids(db, current_user.id)
    if not _can_access_dataset(dataset, current_user.id, assigned_ids):
        await AuditService.record_standalone(
            action="DATASET_READ",
            resource_type="dataset",
            resource_id=str(dataset_id),
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=current_user.id,
            actor_role=normalize_role(current_user.role),
            request_id=get_request_id(),
            detail_code="ownership_denied",
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: you are not authorized to access this clinical dataset.",
        )
    await AuditService.record_standalone(
        action="DATASET_READ",
        resource_type="dataset",
        resource_id=str(dataset_id),
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=normalize_role(current_user.role),
        request_id=get_request_id(),
    )
    return dataset


@router.get("/{dataset_id}/export")
async def export_dataset(
    request: Request,
    dataset_id: int = ApiPath(..., ge=1, le=2_000_000_000),
    current_user: User = Depends(require_clinician),
    db: AsyncSession = Depends(get_db),
):
    rl_headers = await enforce_user_rate_limit(
        request,
        current_user,
        bucket_name="datasets_export",
        limit=settings.RATE_LIMIT_EXPORT_PER_MIN,
    )
    dataset = await DatasetService.get_dataset_by_id(db=db, dataset_id=dataset_id)
    if dataset is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Dataset not found")

    assigned_ids = await get_assigned_patient_ids(db, current_user.id)
    if not _can_access_dataset(dataset, current_user.id, assigned_ids):
        await AuditService.record_standalone(
            action="DATASET_EXPORT",
            resource_type="dataset",
            resource_id=str(dataset_id),
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=current_user.id,
            actor_role=normalize_role(current_user.role),
            request_id=get_request_id(),
            detail_code="ownership_denied",
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: you are not authorized to export this clinical dataset.",
        )

    file_path = _resolve_safe_dataset_file(dataset.file_path)
    if not file_path.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Dataset file missing on storage")

    safe_download_name = Path(dataset.file_name).name.replace('"', "") or f"dataset_{dataset.id}.csv"
    await AuditService.record_standalone(
        action="DATASET_EXPORT",
        resource_type="dataset",
        resource_id=str(dataset_id),
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=normalize_role(current_user.role),
        request_id=get_request_id(),
    )
    return StreamingResponse(
        io.BytesIO(file_path.read_bytes()),
        media_type="text/csv; charset=utf-8",
        headers={
            **rl_headers,
            "Content-Disposition": f'attachment; filename="{safe_download_name}"',
        },
    )

@router.post("/upload", response_model=DatasetResponse, status_code=status.HTTP_201_CREATED)
async def upload_dataset(
    request: Request,
    response: Response,
    name: str = Form(..., min_length=1, max_length=200),
    description: str | None = Form(None, max_length=1000),
    patient_id: str | None = Form(None, max_length=64),
    file: UploadFile = File(...),
    current_user: User = Depends(require_clinical_staff),
    db: AsyncSession = Depends(get_db),
):
    rl_headers = await enforce_user_rate_limit(
        request,
        current_user,
        bucket_name="datasets_upload",
        limit=settings.RATE_LIMIT_UPLOAD_PER_MIN,
    )
    for k, v in rl_headers.items():
        response.headers[k] = v

    clean_patient_id = None
    if patient_id is not None and patient_id.strip():
        clean_patient_id = patient_id.strip()
        if not SAFE_PATIENT_ID_RE.match(clean_patient_id):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Invalid patient_id format.",
            )

    if not file.filename:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="File name is required.")

    raw_filename = Path(file.filename).name
    extension = Path(raw_filename).suffix.lower()
    if extension != ".csv":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Only CSV files are supported.")

    content = await file.read(settings.MAX_UPLOAD_FILE_BYTES + 1)
    if not content:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded CSV file is empty.")
    if len(content) > settings.MAX_UPLOAD_FILE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=f"CSV upload exceeds maximum limit of {settings.MAX_UPLOAD_FILE_BYTES} bytes.",
        )
    if b"\x00" in content:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Binary or NUL-byte content is not permitted in CSV uploads.",
        )

    try:
        decoded_text = content.decode("utf-8-sig")
        rows = list(csv.reader(io.StringIO(decoded_text)))
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Uploaded file could not be decoded as valid UTF-8 CSV.",
        ) from exc

    if len(rows) < 2 or not rows[0] or len(rows[0]) > 500 or len(rows) > 100_000:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="CSV must include a header row and at least one data row (max 500 columns / 100k rows).",
        )

    unique_name = f"{uuid4().hex}.csv"
    file_path = (DATASET_DIR / unique_name).resolve()

    try:
        file_path.write_bytes(content)
        dataset = DatasetService.build_dataset(
            user_id=current_user.id,
            patient_id=clean_patient_id,
            organization_id=getattr(current_user, "organization_id", None) or "org-default",
            name=name.strip(),
            description=description.strip() if description else None,
            file_name=raw_filename[:255],
            file_path=str(file_path),
            file_type="csv",
        )
        db.add(dataset)
        await db.flush()
        AuditService.record_in_transaction(
            db,
            action="DATASET_UPLOAD",
            resource_type="dataset",
            resource_id=str(dataset.id),
            outcome="SUCCESS",
            http_status=status.HTTP_201_CREATED,
            actor_user_id=current_user.id,
            actor_role=normalize_role(current_user.role),
            request_id=get_request_id(),
            detail_code=f"rows_{len(rows) - 1}",
        )
        await db.commit()
        await db.refresh(dataset)
        return dataset
    except Exception as exc:
        await db.rollback()
        if file_path.exists():
            file_path.unlink(missing_ok=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to save uploaded dataset.",
        ) from exc


@router.patch("/{dataset_id}", response_model=DatasetResponse)
async def update_dataset_metadata(
    payload: DatasetUpdate,
    request: Request,
    response: Response,
    dataset_id: int = ApiPath(..., ge=1, le=2_000_000_000),
    current_user: User = Depends(require_clinical_staff),
    db: AsyncSession = Depends(get_db),
):
    """Allows assigned clinical staff / owning lab technician to update permitted dataset metadata."""
    rl_headers = await enforce_user_rate_limit(
        request,
        current_user,
        bucket_name="datasets_write",
        limit=settings.RATE_LIMIT_PATIENT_RW_PER_MIN,
    )
    for k, v in rl_headers.items():
        response.headers[k] = v

    dataset = await DatasetService.get_dataset_by_id(db=db, dataset_id=dataset_id)
    if dataset is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Dataset not found")

    assigned_ids = await get_assigned_patient_ids(db, current_user.id)
    if not _can_access_dataset(dataset, current_user.id, assigned_ids):
        await AuditService.record_standalone(
            action="DATASET_UPDATE",
            resource_type="dataset",
            resource_id=str(dataset_id),
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=current_user.id,
            actor_role=normalize_role(current_user.role),
            request_id=get_request_id(),
            detail_code="ownership_denied",
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: you are not authorized to update this dataset.",
        )

    if payload.name is not None:
        dataset.name = payload.name.strip()
    if payload.description is not None:
        dataset.description = payload.description.strip() or None
    if payload.patient_id is not None:
        dataset.patient_id = payload.patient_id.strip() or None

    db.add(dataset)
    AuditService.record_in_transaction(
        db,
        action="DATASET_UPDATE",
        resource_type="dataset",
        resource_id=str(dataset_id),
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=normalize_role(current_user.role),
        request_id=get_request_id(),
    )
    await db.commit()
    await db.refresh(dataset)
    return dataset


@router.delete("/{dataset_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_dataset(
    request: Request,
    dataset_id: int = ApiPath(..., ge=1, le=2_000_000_000),
    current_user: User = Depends(require_clinician),
    db: AsyncSession = Depends(get_db),
):
    await enforce_user_rate_limit(
        request,
        current_user,
        bucket_name="datasets_write",
        limit=settings.RATE_LIMIT_PATIENT_RW_PER_MIN,
    )
    dataset = await DatasetService.get_dataset_by_id(db=db, dataset_id=dataset_id)
    if dataset is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Dataset not found")

    if dataset.user_id != current_user.id:
        await AuditService.record_standalone(
            action="DATASET_DELETE",
            resource_type="dataset",
            resource_id=str(dataset_id),
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=current_user.id,
            actor_role=normalize_role(current_user.role),
            request_id=get_request_id(),
            detail_code="ownership_denied",
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: you can only delete datasets you own.",
        )

    file_path = _resolve_safe_dataset_file(dataset.file_path)
    await db.delete(dataset)
    AuditService.record_in_transaction(
        db,
        action="DATASET_DELETE",
        resource_type="dataset",
        resource_id=str(dataset_id),
        outcome="SUCCESS",
        http_status=status.HTTP_204_NO_CONTENT,
        actor_user_id=current_user.id,
        actor_role=normalize_role(current_user.role),
        request_id=get_request_id(),
    )
    await db.commit()
    if file_path.exists():
        file_path.unlink(missing_ok=True)
    return None
