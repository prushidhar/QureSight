from datetime import datetime
from typing import List, Literal, Optional
from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import enforce_user_rate_limit, require_admin
from app.core.config import settings
from app.core.database import get_db
from app.core.request_context import get_request_id
from app.core.security import ROLE_ADMIN, ROLE_CLINICIAN, ROLE_LAB_TECH, ROLE_PATIENT, normalize_role
from app.models.patient_assignment import PatientAssignment
from app.models.user import User
from app.schemas.admin import (
    AdminUserListResponse,
    AdminUserSummary,
    AuditLogItem,
    AuditLogListResponse,
    PatientAssignmentCreate,
    PatientAssignmentResponse,
    UpdateUserRoleRequest,
)
from app.services.audit_service import AuditService

router = APIRouter(
    prefix="/admin",
    tags=["Admin Governance & Audit"],
)


def _apply_headers(response: Response, headers: dict[str, str]) -> None:
    for k, v in headers.items():
        response.headers[k] = v


@router.get("/users", response_model=AdminUserListResponse)
async def list_users_for_admin(
    request: Request,
    response: Response,
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=10000),
    role: Optional[Literal["CLINICIAN", "LAB_TECH", "PATIENT", "ADMIN"]] = Query(default=None),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="admin_governance", limit=settings.RATE_LIMIT_ADMIN_PER_MIN
    )
    _apply_headers(response, rl_headers)

    count_stmt = select(func.count(User.id))
    data_stmt = select(User)
    if role:
        count_stmt = count_stmt.where(User.role == role)
        data_stmt = data_stmt.where(User.role == role)

    total = int((await db.execute(count_stmt)).scalar_one() or 0)
    users = list(
        (await db.execute(data_stmt.order_by(User.id.asc()).offset(offset).limit(limit))).scalars().all()
    )

    summaries = [
        AdminUserSummary(
            id=u.id,
            username=u.username,
            email=u.email,
            fullName=u.full_name,
            role=normalize_role(u.role),
            patientId=u.patient_id,
            authProvider=u.auth_provider,
            isActive=bool(u.is_active),
            emailVerified=bool(u.is_email_verified),
            createdAt=u.created_at,
        )
        for u in users
    ]

    await AuditService.record_standalone(
        action="ADMIN_USERS_LIST",
        resource_type="user_account",
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=normalize_role(current_user.role),
        request_id=get_request_id(),
        detail_code=f"count_{len(summaries)}",
    )
    return AdminUserListResponse(users=summaries, total=total, limit=limit, offset=offset)


@router.patch("/users/{user_id}/role", response_model=AdminUserSummary)
async def update_user_role(
    payload: UpdateUserRoleRequest,
    request: Request,
    response: Response,
    user_id: int = Path(..., ge=1, le=2_000_000_000),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="admin_governance", limit=settings.RATE_LIMIT_ADMIN_PER_MIN
    )
    _apply_headers(response, rl_headers)

    actor_role = normalize_role(current_user.role)
    if user_id == current_user.id:
        await AuditService.record_standalone(
            action="ROLE_CHANGE",
            resource_type="user_role",
            resource_id=f"user:{user_id}",
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=current_user.id,
            actor_role=actor_role,
            request_id=get_request_id(),
            detail_code="self_role_change_forbidden",
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Users and administrators cannot alter their own role.",
        )

    target = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target user not found.")

    old_role = normalize_role(target.role)
    new_role = normalize_role(payload.role)
    target.role = new_role
    if payload.patientId is not None:
        target.patient_id = payload.patientId.strip() or None
    elif new_role != ROLE_PATIENT and "patientId" in payload.model_fields_set:
        target.patient_id = None
    if payload.isActive is not None:
        target.is_active = bool(payload.isActive)

    db.add(target)
    AuditService.record_in_transaction(
        db,
        action="ROLE_CHANGE",
        resource_type="user_role",
        resource_id=f"user:{target.id}",
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=actor_role,
        request_id=get_request_id(),
        detail_code=f"{old_role}_to_{new_role}",
    )
    await db.commit()
    await db.refresh(target)

    return AdminUserSummary(
        id=target.id,
        username=target.username,
        email=target.email,
        fullName=target.full_name,
        role=normalize_role(target.role),
        patientId=target.patient_id,
        authProvider=target.auth_provider,
        isActive=bool(target.is_active),
        emailVerified=bool(target.is_email_verified),
        createdAt=target.created_at,
    )


@router.get("/assignments", response_model=List[PatientAssignmentResponse])
async def list_patient_assignments(
    request: Request,
    response: Response,
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=10000),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="admin_governance", limit=settings.RATE_LIMIT_ADMIN_PER_MIN
    )
    _apply_headers(response, rl_headers)

    rows = list(
        (
            await db.execute(
                select(PatientAssignment).order_by(PatientAssignment.created_at.desc()).offset(offset).limit(limit)
            )
        )
        .scalars()
        .all()
    )
    await AuditService.record_standalone(
        action="ASSIGNMENT_LIST",
        resource_type="patient_assignment",
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=normalize_role(current_user.role),
        request_id=get_request_id(),
    )
    return rows


@router.post("/assignments", response_model=PatientAssignmentResponse, status_code=status.HTTP_201_CREATED)
async def create_patient_assignment(
    payload: PatientAssignmentCreate,
    request: Request,
    response: Response,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="admin_governance", limit=settings.RATE_LIMIT_ADMIN_PER_MIN
    )
    _apply_headers(response, rl_headers)

    clinician = (await db.execute(select(User).where(User.id == payload.clinicianUserId))).scalar_one_or_none()
    if clinician is None or not clinician.is_active:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target clinician user not found or inactive.")
    if normalize_role(clinician.role) not in (ROLE_CLINICIAN, ROLE_LAB_TECH):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Patient assignments may only target active CLINICIAN or LAB_TECH accounts.",
        )

    existing = (
        await db.execute(
            select(PatientAssignment).where(
                PatientAssignment.patient_id == payload.patientId,
                PatientAssignment.clinician_user_id == payload.clinicianUserId,
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        return existing

    assignment = PatientAssignment(
        patient_id=payload.patientId,
        clinician_user_id=payload.clinicianUserId,
        assigned_by_user_id=current_user.id,
    )
    db.add(assignment)
    await db.flush()
    AuditService.record_in_transaction(
        db,
        action="ASSIGNMENT_CREATE",
        resource_type="patient_assignment",
        resource_id=f"{payload.patientId}:user:{payload.clinicianUserId}",
        outcome="SUCCESS",
        http_status=status.HTTP_201_CREATED,
        actor_user_id=current_user.id,
        actor_role=normalize_role(current_user.role),
        request_id=get_request_id(),
    )
    await db.commit()
    await db.refresh(assignment)
    return assignment


@router.delete("/assignments/{assignment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_patient_assignment(
    request: Request,
    assignment_id: int = Path(..., ge=1, le=2_000_000_000),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    await enforce_user_rate_limit(
        request, current_user, bucket_name="admin_governance", limit=settings.RATE_LIMIT_ADMIN_PER_MIN
    )
    assignment = (
        await db.execute(select(PatientAssignment).where(PatientAssignment.id == assignment_id))
    ).scalar_one_or_none()
    if assignment is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Patient assignment not found.")

    res_id = f"{assignment.patient_id}:user:{assignment.clinician_user_id}"
    await db.delete(assignment)
    AuditService.record_in_transaction(
        db,
        action="ASSIGNMENT_DELETE",
        resource_type="patient_assignment",
        resource_id=res_id,
        outcome="SUCCESS",
        http_status=status.HTTP_204_NO_CONTENT,
        actor_user_id=current_user.id,
        actor_role=normalize_role(current_user.role),
        request_id=get_request_id(),
    )
    await db.commit()
    return None


@router.get("/audit-logs", response_model=AuditLogListResponse)
async def get_audit_logs(
    request: Request,
    response: Response,
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=50000),
    action: Optional[str] = Query(default=None, pattern=r"^[A-Za-z0-9_]{1,64}$"),
    outcome: Optional[Literal["SUCCESS", "DENIED", "FAILED"]] = Query(default=None),
    actor_role: Optional[Literal["CLINICIAN", "LAB_TECH", "PATIENT", "ADMIN", "ANONYMOUS", "SYSTEM"]] = Query(default=None),
    resource_type: Optional[str] = Query(default=None, pattern=r"^[A-Za-z0-9_-]{1,64}$"),
    actor_user_id: Optional[int] = Query(default=None, ge=1, le=2_000_000_000),
    request_id: Optional[str] = Query(default=None, pattern=r"^[A-Za-z0-9_.-]{4,64}$"),
    date_from: Optional[datetime] = Query(default=None),
    date_to: Optional[datetime] = Query(default=None),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="admin_audit_logs", limit=settings.RATE_LIMIT_ADMIN_PER_MIN
    )
    _apply_headers(response, rl_headers)

    if date_from and date_to and date_from > date_to:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Filter 'date_from' cannot be later than 'date_to'.",
        )

    rows, total = await AuditService.list_logs(
        db,
        limit=limit,
        offset=offset,
        action=action,
        outcome=outcome,
        actor_role=actor_role,
        resource_type=resource_type,
        actor_user_id=actor_user_id,
        request_id=request_id,
        date_from=date_from,
        date_to=date_to,
    )

    # Audit every access to the audit log itself
    await AuditService.record_standalone(
        action="AUDIT_LOG_READ",
        resource_type="audit_log",
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=ROLE_ADMIN,
        request_id=get_request_id(),
        detail_code=f"returned_{len(rows)}",
    )

    return AuditLogListResponse(
        items=[AuditLogItem.model_validate(r) for r in rows],
        total=total,
        limit=limit,
        offset=offset,
    )
