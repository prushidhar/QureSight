from datetime import datetime
import time
from typing import Dict, List, Literal, Optional
from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response, status
from sqlalchemy import func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import enforce_user_rate_limit, require_admin
from app.core.config import settings
from app.core.database import get_db
from app.core.perf import perf_monitor
from app.core.request_context import get_request_id
from app.core.security import (
    ROLE_ADMIN,
    ROLE_CLINICIAN,
    ROLE_LAB_TECH,
    ROLE_PATIENT,
    hash_password,
    normalize_role,
    role_external_name,
)
from app.models.audit_log import AuditLog
from app.models.patient_assignment import PatientAssignment
from app.models.session import UserSession
from app.models.system_setting import SystemSetting
from app.models.user import User
from app.schemas.admin import (
    AdminCreateUserRequest,
    AdminUserListResponse,
    AdminUserSummary,
    AuditLogItem,
    AuditLogListResponse,
    PatientAssignmentCreate,
    PatientAssignmentResponse,
    SecurityEventsResponse,
    SystemSettingItem,
    SystemSettingsUpdateRequest,
    UpdateUserRoleRequest,
    UpdateUserStatusRequest,
)
from app.services.audit_service import AuditService

router = APIRouter(
    prefix="/admin",
    tags=["Admin Governance & Audit"],
)


def _apply_headers(response: Response, headers: dict[str, str]) -> None:
    for k, v in headers.items():
        response.headers[k] = v


def _to_admin_user_summary(u: User) -> AdminUserSummary:
    canonical = normalize_role(u.role)
    return AdminUserSummary(
        id=u.id,
        username=u.username,
        email=u.email,
        fullName=u.full_name,
        role=canonical,
        roleName=role_external_name(canonical),
        patientId=u.patient_id,
        authProvider=u.auth_provider,
        isActive=bool(u.is_active),
        emailVerified=bool(u.is_email_verified),
        createdAt=u.created_at,
    )


@router.get("/users", response_model=AdminUserListResponse)
async def list_users_for_admin(
    request: Request,
    response: Response,
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=10000),
    role: Optional[str] = Query(default=None),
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
        canonical_filter = normalize_role(role)
        count_stmt = count_stmt.where(User.role == canonical_filter)
        data_stmt = data_stmt.where(User.role == canonical_filter)

    total = int((await db.execute(count_stmt)).scalar_one() or 0)
    users = list(
        (await db.execute(data_stmt.order_by(User.id.asc()).offset(offset).limit(limit))).scalars().all()
    )

    summaries = [_to_admin_user_summary(u) for u in users]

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


@router.post("/users", response_model=AdminUserSummary, status_code=status.HTTP_201_CREATED)
async def create_user_by_admin(
    payload: AdminCreateUserRequest,
    request: Request,
    response: Response,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """Creates a user account (doctor, lab_technician, patient, or admin) from the Admin Console."""
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="admin_governance", limit=settings.RATE_LIMIT_ADMIN_PER_MIN
    )
    _apply_headers(response, rl_headers)

    clean_email = str(payload.email).lower().strip()
    existing = (await db.execute(select(User).where(User.email == clean_email))).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email address already exists.",
        )

    canonical_role = normalize_role(payload.role)
    username = payload.fullName.strip().replace(" ", "_")[:100] or clean_email.split("@")[0]
    new_user = User(
        email=clean_email,
        username=username,
        full_name=payload.fullName.strip(),
        password_hash=hash_password(payload.password),
        role=canonical_role,
        organization_id=getattr(current_user, "organization_id", None) or "org-default",
        patient_id=payload.patientId.strip() if (payload.patientId and canonical_role == ROLE_PATIENT) else None,
        auth_provider="LOCAL",
        is_active=bool(payload.isActive),
        is_email_verified=True,
    )
    db.add(new_user)
    await db.flush()
    AuditService.record_in_transaction(
        db,
        action="ADMIN_USER_CREATE",
        resource_type="user_account",
        resource_id=f"user:{new_user.id}",
        outcome="SUCCESS",
        http_status=status.HTTP_201_CREATED,
        actor_user_id=current_user.id,
        actor_role=normalize_role(current_user.role),
        request_id=get_request_id(),
        detail_code=f"role_{canonical_role}",
    )
    await db.commit()
    await db.refresh(new_user)
    return _to_admin_user_summary(new_user)


@router.patch("/users/{user_id}/status", response_model=AdminUserSummary)
async def update_user_active_status(
    payload: UpdateUserStatusRequest,
    request: Request,
    response: Response,
    user_id: int = Path(..., ge=1, le=2_000_000_000),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """Activates or deactivates a user account and immediately revokes active sessions on deactivation."""
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="admin_governance", limit=settings.RATE_LIMIT_ADMIN_PER_MIN
    )
    _apply_headers(response, rl_headers)

    if user_id == current_user.id and not payload.isActive:
        await AuditService.record_standalone(
            action="ACCOUNT_DEACTIVATE",
            resource_type="user_account",
            resource_id=f"user:{user_id}",
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=current_user.id,
            actor_role=normalize_role(current_user.role),
            request_id=get_request_id(),
            detail_code="self_deactivation_forbidden",
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrators cannot deactivate their own account.",
        )

    target = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target user not found.")

    target.is_active = bool(payload.isActive)
    if not target.is_active:
        await db.execute(
            update(UserSession).where(UserSession.user_id == target.id).values(is_revoked=True)
        )
    db.add(target)
    AuditService.record_in_transaction(
        db,
        action="ACCOUNT_ACTIVATE" if target.is_active else "ACCOUNT_DEACTIVATE",
        resource_type="user_account",
        resource_id=f"user:{target.id}",
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=normalize_role(current_user.role),
        request_id=get_request_id(),
    )
    await db.commit()
    await db.refresh(target)
    return _to_admin_user_summary(target)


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

    return _to_admin_user_summary(target)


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


_SECURITY_EVENT_ACTIONS = (
    "ACCESS_DENIED",
    "ROLE_ESCALATION_ATTEMPT",
    "LOGIN_ROLE_MISMATCH",
    "LOGIN_FAILED",
    "RATE_LIMIT_EXCEEDED",
    "AUTH_MISSING",
    "AUTH_INVALID",
    "AUTH_SESSION_REVOKED",
    "ROLE_CHANGE",
    "ACCOUNT_DEACTIVATE",
    "ACCOUNT_ACTIVATE",
    "ADMIN_USER_CREATE",
)

_DEFAULT_SYSTEM_SETTINGS: Dict[str, tuple[str, str]] = {
    "require_doctor_approval_for_patient_view": ("true", "Require doctor approval before patient portal release"),
    "firebase_auth_enforced": ("true", "Verify Firebase ID tokens on FastAPI backend"),
    "rate_limit_auth_per_min": (str(settings.RATE_LIMIT_AUTH_PER_MIN), "Authentication requests allowed per minute per IP"),
    "rate_limit_inference_per_min": (str(settings.RATE_LIMIT_INFERENCE_PER_MIN), "Inference requests allowed per minute per user"),
    "session_inactivity_days": (str(settings.SESSION_INACTIVITY_DAYS), "Sliding session expiration window in days"),
    "maintenance_mode": ("false", "Read-only maintenance banner toggle"),
}


@router.get("/security-events", response_model=SecurityEventsResponse)
async def get_security_events(
    request: Request,
    response: Response,
    limit: int = Query(default=50, ge=1, le=100),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """Returns security-relevant events and summary telemetry from the append-only audit log."""
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="admin_audit_logs", limit=settings.RATE_LIMIT_ADMIN_PER_MIN
    )
    _apply_headers(response, rl_headers)

    sec_filter = or_(
        AuditLog.outcome.in_(("DENIED", "FAILED")),
        AuditLog.action.in_(_SECURITY_EVENT_ACTIONS),
    )
    rows = list(
        (await db.execute(select(AuditLog).where(sec_filter).order_by(AuditLog.created_at.desc()).limit(limit)))
        .scalars()
        .all()
    )
    total = int((await db.execute(select(func.count(AuditLog.id)).where(sec_filter))).scalar_one() or 0)

    def _count_action(act: str) -> int:
        return sum(1 for r in rows if r.action == act)

    summary = {
        "totalEvents": total,
        "deniedAccess": _count_action("ACCESS_DENIED"),
        "failedLogins": _count_action("LOGIN_FAILED") + _count_action("LOGIN_ROLE_MISMATCH"),
        "escalationAttempts": _count_action("ROLE_ESCALATION_ATTEMPT"),
        "rateLimitHits": _count_action("RATE_LIMIT_EXCEEDED"),
        "roleChanges": _count_action("ROLE_CHANGE"),
    }

    await AuditService.record_standalone(
        action="SECURITY_EVENTS_READ",
        resource_type="security_events",
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=ROLE_ADMIN,
        request_id=get_request_id(),
    )
    return SecurityEventsResponse(
        items=[AuditLogItem.model_validate(r) for r in rows],
        total=total,
        summary=summary,
    )


@router.get("/settings", response_model=List[SystemSettingItem])
async def get_system_settings(
    request: Request,
    response: Response,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="admin_governance", limit=settings.RATE_LIMIT_ADMIN_PER_MIN
    )
    _apply_headers(response, rl_headers)

    rows = {r.key: r for r in (await db.execute(select(SystemSetting))).scalars().all()}
    items: List[SystemSettingItem] = []
    for k, (default_val, desc) in _DEFAULT_SYSTEM_SETTINGS.items():
        if k in rows:
            items.append(SystemSettingItem.model_validate(rows[k]))
        else:
            items.append(SystemSettingItem(key=k, value=default_val, description=desc, updatedAt=None))

    await AuditService.record_standalone(
        action="SYSTEM_SETTINGS_READ",
        resource_type="system_settings",
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=ROLE_ADMIN,
        request_id=get_request_id(),
    )
    return items


@router.patch("/settings", response_model=List[SystemSettingItem])
async def update_system_settings(
    payload: SystemSettingsUpdateRequest,
    request: Request,
    response: Response,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="admin_governance", limit=settings.RATE_LIMIT_ADMIN_PER_MIN
    )
    _apply_headers(response, rl_headers)

    unknown_keys = [k for k in payload.settings.keys() if k not in _DEFAULT_SYSTEM_SETTINGS]
    if unknown_keys:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Unsupported system setting key(s): {', '.join(unknown_keys)}",
        )

    for key, val in payload.settings.items():
        str_val = str(val).lower() if isinstance(val, bool) else str(val).strip()
        existing = (await db.execute(select(SystemSetting).where(SystemSetting.key == key))).scalar_one_or_none()
        _, desc = _DEFAULT_SYSTEM_SETTINGS[key]
        if existing is None:
            db.add(
                SystemSetting(
                    key=key,
                    value=str_val[:255],
                    description=desc,
                    updated_by_user_id=current_user.id,
                )
            )
        else:
            existing.value = str_val[:255]
            existing.updated_by_user_id = current_user.id
            db.add(existing)

    AuditService.record_in_transaction(
        db,
        action="SYSTEM_SETTINGS_UPDATE",
        resource_type="system_settings",
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=ROLE_ADMIN,
        request_id=get_request_id(),
        detail_code=f"keys_{len(payload.settings)}",
    )
    await db.commit()
    return await get_system_settings(request, response, current_user, db)


@router.get("/performance")
async def get_application_performance(
    request: Request,
    response: Response,
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """Returns real-time API latency, status breakdown, DB health latency, and model warm-up telemetry."""
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="admin_governance", limit=settings.RATE_LIMIT_ADMIN_PER_MIN
    )
    _apply_headers(response, rl_headers)

    t0 = time.perf_counter()
    await db.execute(select(1))
    db_ping_ms = round((time.perf_counter() - t0) * 1000.0, 2)

    await AuditService.record_standalone(
        action="PERFORMANCE_METRICS_READ",
        resource_type="app_performance",
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=ROLE_ADMIN,
        request_id=get_request_id(),
    )
    snapshot = perf_monitor.get_snapshot()
    snapshot["dbPingMs"] = db_ping_ms
    snapshot["warmupSummary"] = getattr(request.app.state, "warmup_summary", None)
    return snapshot
