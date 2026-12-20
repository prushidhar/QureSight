from datetime import datetime, time as dt_time, timezone
import time
from typing import Dict, List, Literal, Optional
from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response, status
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import enforce_user_rate_limit, require_admin
from app.core.config import settings
from app.core.database import get_db
from app.core.perf import perf_monitor
from app.core.rbac import get_permissions_for_role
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
from app.models.dataset import Dataset
from app.models.ecg_analysis import EcgAnalysisRecord
from app.models.lab_request import LabRequest
from app.models.notification import Notification
from app.models.patient_assignment import PatientAssignment
from app.models.screening import Screening
from app.models.session import UserSession
from app.models.system_setting import SystemSetting
from app.models.user import User
from app.models.verification_token import VerificationToken
from app.schemas.admin import (
    AccountApprovalCounts,
    AccountApprovalDecisionRequest,
    AccountApprovalItem,
    AccountApprovalListResponse,
    AdminActivityLogItem,
    AdminActivityLogListResponse,
    AdminCreateUserRequest,
    AdminPatientDirectoryItem,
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
from app.services.admin_activity_service import AdminActivityService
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
        approvalStatus=(getattr(u, "approval_status", None) or "APPROVED").upper(),
        requestedRole=getattr(u, "requested_role", None),
        createdAt=u.created_at,
    )


def _to_approval_item(u: User) -> AccountApprovalItem:
    req_role = normalize_role(u.requested_role) if getattr(u, "requested_role", None) else normalize_role(u.role)
    return AccountApprovalItem(
        id=u.id,
        username=u.username,
        email=u.email,
        fullName=u.full_name,
        role=normalize_role(u.role),
        requestedRole=req_role,
        requestedRoleName=role_external_name(req_role),
        approvalStatus=(getattr(u, "approval_status", None) or "APPROVED").upper(),
        isActive=bool(u.is_active),
        emailVerified=bool(u.is_email_verified),
        authProvider=u.auth_provider,
        professionalLicense=getattr(u, "professional_license", None),
        department=getattr(u, "department", None),
        approvalNotes=getattr(u, "approval_notes", None),
        reviewedByUserId=getattr(u, "reviewed_by_user_id", None),
        reviewedAt=getattr(u, "reviewed_at", None),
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
        requested_role=canonical_role if canonical_role in (ROLE_CLINICIAN, ROLE_LAB_TECH) else None,
        approval_status="APPROVED",
        reviewed_by_user_id=current_user.id,
        reviewed_at=datetime.now(timezone.utc),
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
    AdminActivityService.record_in_transaction(
        db,
        admin_user_id=current_user.id,
        admin_email=current_user.email,
        action="USER_CREATE",
        outcome="SUCCESS",
        target_user_id=new_user.id,
        affected_account=new_user.email,
        details=f"Created {role_external_name(canonical_role)} ({canonical_role}) account; active={bool(new_user.is_active)}",
        request_id=get_request_id(),
    )
    await db.commit()
    await db.refresh(new_user)
    return _to_admin_user_summary(new_user)


@router.delete("/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_user_by_admin(
    request: Request,
    user_id: int = Path(..., ge=1, le=2_000_000_000),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """Deletes a non-self user account and logs the administrative deletion persistently."""
    await enforce_user_rate_limit(
        request, current_user, bucket_name="admin_governance", limit=settings.RATE_LIMIT_ADMIN_PER_MIN
    )
    if user_id == current_user.id:
        await AuditService.record_standalone(
            action="ADMIN_USER_DELETE",
            resource_type="user_account",
            resource_id=f"user:{user_id}",
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=current_user.id,
            actor_role=ROLE_ADMIN,
            request_id=get_request_id(),
            detail_code="self_delete_forbidden",
        )
        await AdminActivityService.record_standalone(
            admin_user_id=current_user.id,
            admin_email=current_user.email,
            action="USER_DELETE",
            outcome="DENIED",
            target_user_id=user_id,
            affected_account=current_user.email,
            details="Attempted self-deletion blocked (403)",
            request_id=get_request_id(),
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrators cannot delete their own account.",
        )

    target = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target user not found.")

    target_email = target.email
    target_role = normalize_role(target.role)

    # Clean up dependent rows safely across SQLite and PostgreSQL
    await db.execute(delete(UserSession).where(UserSession.user_id == target.id))
    await db.execute(delete(VerificationToken).where(VerificationToken.user_id == target.id))
    await db.execute(delete(Notification).where(Notification.user_id == target.id))
    await db.execute(delete(PatientAssignment).where(PatientAssignment.clinician_user_id == target.id))
    await db.execute(update(PatientAssignment).where(PatientAssignment.assigned_by_user_id == target.id).values(assigned_by_user_id=None))
    await db.execute(update(Dataset).where(Dataset.user_id == target.id).values(user_id=None))
    await db.execute(update(SystemSetting).where(SystemSetting.updated_by_user_id == target.id).values(updated_by_user_id=None))
    await db.execute(update(LabRequest).where(LabRequest.assigned_lab_tech_id == target.id).values(assigned_lab_tech_id=None))
    await db.execute(update(LabRequest).where(LabRequest.ordering_doctor_id == target.id).values(ordering_doctor_id=None))
    await db.execute(update(LabRequest).where(LabRequest.assigned_by_user_id == target.id).values(assigned_by_user_id=None))
    await db.execute(update(LabRequest).where(LabRequest.approved_by_user_id == target.id).values(approved_by_user_id=None))
    await db.execute(update(Screening).where(Screening.approved_by_user_id == target.id).values(approved_by_user_id=None))
    await db.execute(update(EcgAnalysisRecord).where(EcgAnalysisRecord.approved_by_user_id == target.id).values(approved_by_user_id=None))
    await db.execute(delete(Screening).where(Screening.user_id == target.id))
    await db.execute(delete(EcgAnalysisRecord).where(EcgAnalysisRecord.user_id == target.id))
    await db.delete(target)

    AuditService.record_in_transaction(
        db,
        action="ADMIN_USER_DELETE",
        resource_type="user_account",
        resource_id=f"user:{user_id}",
        outcome="SUCCESS",
        http_status=status.HTTP_204_NO_CONTENT,
        actor_user_id=current_user.id,
        actor_role=ROLE_ADMIN,
        request_id=get_request_id(),
        detail_code=f"deleted_{target_role}",
    )
    AdminActivityService.record_in_transaction(
        db,
        admin_user_id=current_user.id,
        admin_email=current_user.email,
        action="USER_DELETE",
        outcome="SUCCESS",
        target_user_id=user_id,
        affected_account=target_email,
        details=f"Deleted user #{user_id} ({target_role})",
        request_id=get_request_id(),
    )
    await db.commit()
    return None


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
        await AdminActivityService.record_standalone(
            admin_user_id=current_user.id,
            admin_email=current_user.email,
            action="ACCOUNT_SUSPEND",
            outcome="DENIED",
            target_user_id=user_id,
            affected_account=current_user.email,
            details="Attempted self-suspension blocked (403)",
            request_id=get_request_id(),
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrators cannot deactivate their own account.",
        )

    target = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target user not found.")

    target.is_active = bool(payload.isActive)
    if target.is_active and (getattr(target, "approval_status", "APPROVED") or "APPROVED").upper() in {"PENDING", "REJECTED"}:
        if getattr(target, "requested_role", None) in {ROLE_CLINICIAN, ROLE_LAB_TECH}:
            target.role = target.requested_role
        target.approval_status = "APPROVED"
        target.reviewed_by_user_id = current_user.id
        target.reviewed_at = datetime.now(timezone.utc)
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
    AdminActivityService.record_in_transaction(
        db,
        admin_user_id=current_user.id,
        admin_email=current_user.email,
        action="ACCOUNT_ACTIVATE" if target.is_active else "ACCOUNT_SUSPEND",
        outcome="SUCCESS",
        target_user_id=target.id,
        affected_account=target.email,
        details="Activated user account" if target.is_active else "Suspended/deactivated user account and revoked sessions",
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
        await AdminActivityService.record_standalone(
            admin_user_id=current_user.id,
            admin_email=current_user.email,
            action="ROLE_CHANGE",
            outcome="DENIED",
            target_user_id=user_id,
            affected_account=current_user.email,
            details="Self-role modification blocked (403)",
            request_id=get_request_id(),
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

    old_perms = set(get_permissions_for_role(old_role))
    new_perms = set(get_permissions_for_role(new_role))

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
    AdminActivityService.record_in_transaction(
        db,
        admin_user_id=current_user.id,
        admin_email=current_user.email,
        action="ROLE_CHANGE",
        outcome="SUCCESS",
        target_user_id=target.id,
        affected_account=target.email,
        details=f"Role changed {old_role} -> {new_role}",
        request_id=get_request_id(),
    )
    if old_perms != new_perms:
        AdminActivityService.record_in_transaction(
            db,
            admin_user_id=current_user.id,
            admin_email=current_user.email,
            action="PERMISSION_CHANGE",
            outcome="SUCCESS",
            target_user_id=target.id,
            affected_account=target.email,
            details=f"Role permissions updated ({old_role} -> {new_role}): +{len(new_perms - old_perms)} / -{len(old_perms - new_perms)} permissions",
            request_id=get_request_id(),
        )
    await db.commit()
    await db.refresh(target)

    return _to_admin_user_summary(target)


async def _enrich_assignments(db: AsyncSession, rows: List[PatientAssignment]) -> List[PatientAssignmentResponse]:
    if not rows:
        return []
    user_ids = {
        uid
        for row in rows
        for uid in (row.clinician_user_id, row.assigned_by_user_id)
        if uid is not None
    }
    user_map: Dict[int, User] = {}
    if user_ids:
        found = (await db.execute(select(User).where(User.id.in_(user_ids)))).scalars().all()
        user_map = {u.id: u for u in found}
    out: List[PatientAssignmentResponse] = []
    for row in rows:
        staff = user_map.get(row.clinician_user_id)
        assigner = user_map.get(row.assigned_by_user_id) if row.assigned_by_user_id is not None else None
        out.append(
            PatientAssignmentResponse(
                id=row.id,
                patientId=row.patient_id,
                clinicianUserId=row.clinician_user_id,
                clinicianName=(staff.full_name or staff.username or staff.email) if staff else None,
                clinicianRole=normalize_role(staff.role) if staff else None,
                assignedByUserId=row.assigned_by_user_id,
                assignedByName=(assigner.full_name or assigner.username or assigner.email) if assigner else None,
                createdAt=row.created_at,
            )
        )
    return out


@router.get("/patient-registry", response_model=List[AdminPatientDirectoryItem])
async def list_patient_registry_for_admin(
    request: Request,
    response: Response,
    limit: int = Query(default=100, ge=1, le=200),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """Returns non-PHI patient IDs and aggregate record counts only for live Admin assignment selection."""
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="admin_governance", limit=settings.RATE_LIMIT_ADMIN_PER_MIN
    )
    _apply_headers(response, rl_headers)

    buckets: Dict[str, Dict[str, int]] = {}

    def _touch(pid: Optional[str]) -> Optional[Dict[str, int]]:
        clean = (pid or "").strip()
        if not clean:
            return None
        return buckets.setdefault(
            clean,
            {
                "screenings": 0,
                "labs": 0,
                "ecgs": 0,
                "datasets": 0,
                "linked": 0,
                "assigned": 0,
            },
        )

    for pid, cnt in (
        await db.execute(
            select(Screening.patient_id, func.count(Screening.id))
            .where(Screening.patient_id.is_not(None))
            .group_by(Screening.patient_id)
        )
    ).all():
        b = _touch(pid)
        if b is not None:
            b["screenings"] = int(cnt)

    for pid, cnt in (
        await db.execute(
            select(LabRequest.patient_id, func.count(LabRequest.id))
            .where(LabRequest.patient_id.is_not(None))
            .group_by(LabRequest.patient_id)
        )
    ).all():
        b = _touch(pid)
        if b is not None:
            b["labs"] = int(cnt)

    for pid, cnt in (
        await db.execute(
            select(EcgAnalysisRecord.patient_id, func.count(EcgAnalysisRecord.id))
            .where(EcgAnalysisRecord.patient_id.is_not(None))
            .group_by(EcgAnalysisRecord.patient_id)
        )
    ).all():
        b = _touch(pid)
        if b is not None:
            b["ecgs"] = int(cnt)

    for pid, cnt in (
        await db.execute(
            select(Dataset.patient_id, func.count(Dataset.id))
            .where(Dataset.patient_id.is_not(None))
            .group_by(Dataset.patient_id)
        )
    ).all():
        b = _touch(pid)
        if b is not None:
            b["datasets"] = int(cnt)

    for (pid,) in (
        await db.execute(
            select(User.patient_id).where(User.patient_id.is_not(None), User.role == ROLE_PATIENT)
        )
    ).all():
        b = _touch(pid)
        if b is not None:
            b["linked"] = 1

    for pid, cnt in (
        await db.execute(
            select(PatientAssignment.patient_id, func.count(PatientAssignment.id))
            .where(PatientAssignment.patient_id.is_not(None))
            .group_by(PatientAssignment.patient_id)
        )
    ).all():
        b = _touch(pid)
        if b is not None:
            b["assigned"] = int(cnt)

    ordered = sorted(
        buckets.items(),
        key=lambda kv: (-(kv[1]["screenings"] + kv[1]["labs"] + kv[1]["ecgs"] + kv[1]["datasets"]), kv[0]),
    )[:limit]

    await AuditService.record_standalone(
        action="ASSIGNMENT_DIRECTORY_READ",
        resource_type="patient_assignment",
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=normalize_role(current_user.role),
        request_id=get_request_id(),
        detail_code=f"count_{len(ordered)}",
    )
    return [
        AdminPatientDirectoryItem(
            patientId=pid,
            screeningsCount=counts["screenings"],
            labReportsCount=counts["labs"],
            ecgReportsCount=counts["ecgs"],
            datasetsCount=counts["datasets"],
            linkedPatientAccount=bool(counts["linked"]),
            assignedStaffCount=counts["assigned"],
        )
        for pid, counts in ordered
    ]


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
    return await _enrich_assignments(db, rows)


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
        return (await _enrich_assignments(db, [existing]))[0]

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
    AdminActivityService.record_in_transaction(
        db,
        admin_user_id=current_user.id,
        admin_email=current_user.email,
        action="PERMISSION_CHANGE",
        outcome="SUCCESS",
        target_user_id=clinician.id,
        affected_account=clinician.email,
        details=f"Granted assigned access to patient {payload.patientId}",
        request_id=get_request_id(),
    )
    await db.commit()
    await db.refresh(assignment)
    return (await _enrich_assignments(db, [assignment]))[0]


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
    assigned_staff_id = assignment.clinician_user_id
    assigned_patient_id = assignment.patient_id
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
    AdminActivityService.record_in_transaction(
        db,
        admin_user_id=current_user.id,
        admin_email=current_user.email,
        action="PERMISSION_CHANGE",
        outcome="SUCCESS",
        target_user_id=assigned_staff_id,
        affected_account=f"user:{assigned_staff_id}",
        details=f"Revoked assigned access to patient {assigned_patient_id}",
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
    action: Optional[str] = Query(default=None, pattern=r"^[A-Za-z0-9_\s-]{1,64}$"),
    outcome: Optional[str] = Query(default=None),
    actor_role: Optional[str] = Query(default=None),
    resource_type: Optional[str] = Query(default=None, pattern=r"^[A-Za-z0-9_\s-]{1,64}$"),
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

    if outcome is not None and outcome.strip():
        norm_outcome = outcome.strip().upper()
        if norm_outcome not in {"SUCCESS", "DENIED", "FAILED"}:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Filter 'outcome' must be SUCCESS, DENIED, or FAILED.",
            )
    else:
        norm_outcome = None

    if actor_role is not None and actor_role.strip():
        raw_actor_role = actor_role.strip().upper()
        if raw_actor_role in {"ANONYMOUS", "SYSTEM"}:
            norm_actor_role = raw_actor_role
        else:
            norm_actor_role = normalize_role(raw_actor_role)
    else:
        norm_actor_role = None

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
        outcome=norm_outcome,
        actor_role=norm_actor_role,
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
    changed_summary = ", ".join(f"{k}={v}" for k, v in payload.settings.items())
    AdminActivityService.record_in_transaction(
        db,
        admin_user_id=current_user.id,
        admin_email=current_user.email,
        action="SYSTEM_SETTINGS_CHANGE",
        outcome="SUCCESS",
        affected_account="system_settings",
        details=f"Updated settings: {changed_summary}"[:480],
        request_id=get_request_id(),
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


# =========================================================
# STAFF ACCOUNT APPROVAL (DOCTOR & LAB TECHNICIAN)
# =========================================================


def _approval_queue_scope():
    return or_(
        User.requested_role.in_((ROLE_CLINICIAN, ROLE_LAB_TECH)),
        User.approval_status.in_(("PENDING", "REJECTED")),
    )


@router.get("/approvals", response_model=AccountApprovalListResponse)
async def list_account_approvals(
    request: Request,
    response: Response,
    approval_status: Optional[str] = Query(default=None, alias="status"),
    role: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None, max_length=128),
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=10000),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """Lists Doctor and Lab Technician accounts awaiting, approved by, or rejected by Admin."""
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="admin_governance", limit=settings.RATE_LIMIT_ADMIN_PER_MIN
    )
    _apply_headers(response, rl_headers)

    scope_cond = _approval_queue_scope()
    all_scoped = list((await db.execute(select(User).where(scope_cond))).scalars().all())
    pending_count = sum(1 for u in all_scoped if (getattr(u, "approval_status", "APPROVED") or "APPROVED").upper() == "PENDING")
    approved_count = sum(1 for u in all_scoped if (getattr(u, "approval_status", "APPROVED") or "APPROVED").upper() == "APPROVED")
    rejected_count = sum(1 for u in all_scoped if (getattr(u, "approval_status", "APPROVED") or "APPROVED").upper() == "REJECTED")

    stmt = select(User).where(scope_cond)
    count_stmt = select(func.count(User.id)).where(scope_cond)

    if approval_status and approval_status.strip().upper() != "ALL":
        clean_status = approval_status.strip().upper()
        if clean_status not in {"PENDING", "APPROVED", "REJECTED"}:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Filter 'status' must be PENDING, APPROVED, REJECTED, or ALL.",
            )
        stmt = stmt.where(User.approval_status == clean_status)
        count_stmt = count_stmt.where(User.approval_status == clean_status)

    if role and role.strip().upper() != "ALL":
        norm_role = normalize_role(role)
        if norm_role not in {ROLE_CLINICIAN, ROLE_LAB_TECH}:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Approval role filter supports doctor (CLINICIAN) or lab_technician (LAB_TECH).",
            )
        role_cond = or_(User.requested_role == norm_role, User.role == norm_role)
        stmt = stmt.where(role_cond)
        count_stmt = count_stmt.where(role_cond)

    if search and search.strip():
        term = f"%{search.strip()}%"
        search_cond = or_(
            User.full_name.ilike(term),
            User.email.ilike(term),
            User.username.ilike(term),
            User.professional_license.ilike(term),
            User.department.ilike(term),
        )
        stmt = stmt.where(search_cond)
        count_stmt = count_stmt.where(search_cond)

    total = int((await db.execute(count_stmt)).scalar_one() or 0)
    rows = list(
        (await db.execute(stmt.order_by(User.created_at.desc(), User.id.desc()).offset(offset).limit(limit)))
        .scalars()
        .all()
    )

    return AccountApprovalListResponse(
        items=[_to_approval_item(u) for u in rows],
        total=total,
        counts=AccountApprovalCounts(
            pending=pending_count,
            approved=approved_count,
            rejected=rejected_count,
            total=len(all_scoped),
        ),
        limit=limit,
        offset=offset,
    )


@router.get("/approvals/{user_id}", response_model=AccountApprovalItem)
async def get_account_approval_detail(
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
    target = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account application not found.")
    return _to_approval_item(target)


@router.post("/approvals/{user_id}/approve", response_model=AccountApprovalItem)
async def approve_staff_account(
    request: Request,
    response: Response,
    payload: Optional[AccountApprovalDecisionRequest] = None,
    user_id: int = Path(..., ge=1, le=2_000_000_000),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """Approves a pending Doctor or Lab Technician account, activating login and role access."""
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="admin_governance", limit=settings.RATE_LIMIT_ADMIN_PER_MIN
    )
    _apply_headers(response, rl_headers)

    target = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target account not found.")
    if normalize_role(target.role) == ROLE_ADMIN:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Admin accounts cannot be modified via approval queue.")

    approved_role = normalize_role(target.requested_role) if getattr(target, "requested_role", None) else normalize_role(target.role)
    if approved_role not in {ROLE_CLINICIAN, ROLE_LAB_TECH}:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only Doctor (CLINICIAN) and Lab Technician (LAB_TECH) registrations require approval.",
        )

    target.role = approved_role
    target.requested_role = approved_role
    target.approval_status = "APPROVED"
    target.is_active = True
    target.is_email_verified = True
    target.reviewed_by_user_id = current_user.id
    target.reviewed_at = datetime.now(timezone.utc)
    if payload and payload.notes and payload.notes.strip():
        target.approval_notes = payload.notes.strip()[:500]

    db.add(target)
    AuditService.record_in_transaction(
        db,
        action="ACCOUNT_APPROVE",
        resource_type="user_account",
        resource_id=f"user:{target.id}",
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=ROLE_ADMIN,
        request_id=get_request_id(),
        detail_code=f"approved_{approved_role}",
    )
    AdminActivityService.record_in_transaction(
        db,
        admin_user_id=current_user.id,
        admin_email=current_user.email,
        action="ACCOUNT_APPROVE",
        outcome="SUCCESS",
        target_user_id=target.id,
        affected_account=target.email,
        details=f"Approved {role_external_name(approved_role)} ({approved_role}) account"
        + (f" — {target.approval_notes}" if target.approval_notes else ""),
        request_id=get_request_id(),
    )
    await db.commit()
    await db.refresh(target)
    return _to_approval_item(target)


@router.post("/approvals/{user_id}/reject", response_model=AccountApprovalItem)
async def reject_staff_account(
    request: Request,
    response: Response,
    payload: Optional[AccountApprovalDecisionRequest] = None,
    user_id: int = Path(..., ge=1, le=2_000_000_000),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """Rejects a Doctor or Lab Technician registration, keeping the account inactive."""
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="admin_governance", limit=settings.RATE_LIMIT_ADMIN_PER_MIN
    )
    _apply_headers(response, rl_headers)

    target = (await db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target account not found.")
    if target.id == current_user.id or normalize_role(target.role) == ROLE_ADMIN:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator accounts cannot be rejected.",
        )

    req_role = normalize_role(target.requested_role) if getattr(target, "requested_role", None) else normalize_role(target.role)
    target.approval_status = "REJECTED"
    target.is_active = False
    target.reviewed_by_user_id = current_user.id
    target.reviewed_at = datetime.now(timezone.utc)
    if payload and payload.notes and payload.notes.strip():
        target.approval_notes = payload.notes.strip()[:500]

    await db.execute(update(UserSession).where(UserSession.user_id == target.id).values(is_revoked=True))
    db.add(target)
    AuditService.record_in_transaction(
        db,
        action="ACCOUNT_REJECT",
        resource_type="user_account",
        resource_id=f"user:{target.id}",
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=ROLE_ADMIN,
        request_id=get_request_id(),
        detail_code=f"rejected_{req_role}",
    )
    AdminActivityService.record_in_transaction(
        db,
        admin_user_id=current_user.id,
        admin_email=current_user.email,
        action="ACCOUNT_REJECT",
        outcome="SUCCESS",
        target_user_id=target.id,
        affected_account=target.email,
        details=f"Rejected {role_external_name(req_role)} ({req_role}) application"
        + (f" — {target.approval_notes}" if target.approval_notes else ""),
        request_id=get_request_id(),
    )
    await db.commit()
    await db.refresh(target)
    return _to_approval_item(target)


# =========================================================
# READ-ONLY ADMIN ACTIVITY LOGS
# =========================================================


@router.get("/activity-logs", response_model=AdminActivityLogListResponse)
async def get_admin_activity_logs(
    request: Request,
    response: Response,
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=50000),
    admin_email: Optional[str] = Query(default=None, max_length=255),
    action: Optional[str] = Query(default=None, max_length=64),
    outcome: Optional[str] = Query(default=None),
    search: Optional[str] = Query(default=None, max_length=128),
    date: Optional[str] = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    date_from: Optional[datetime] = Query(default=None),
    date_to: Optional[datetime] = Query(default=None),
    current_user: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    """Returns persistent, read-only administrator governance activity logs (newest first)."""
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="admin_audit_logs", limit=settings.RATE_LIMIT_ADMIN_PER_MIN
    )
    _apply_headers(response, rl_headers)

    resolved_from = date_from
    resolved_to = date_to
    if date:
        try:
            day = datetime.strptime(date, "%Y-%m-%d").date()
            resolved_from = datetime.combine(day, dt_time.min, tzinfo=timezone.utc)
            resolved_to = datetime.combine(day, dt_time.max, tzinfo=timezone.utc)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Filter 'date' must use YYYY-MM-DD format.",
            ) from exc

    if resolved_from and resolved_to and resolved_from > resolved_to:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Filter 'date_from' cannot be later than 'date_to'.",
        )

    rows, total, admins = await AdminActivityService.list_logs(
        db,
        limit=limit,
        offset=offset,
        admin_email=admin_email,
        action=action,
        outcome=outcome,
        date_from=resolved_from,
        date_to=resolved_to,
        search=search,
    )

    return AdminActivityLogListResponse(
        items=[AdminActivityLogItem.model_validate(r) for r in rows],
        total=total,
        admins=admins,
        limit=limit,
        offset=offset,
    )
