import os
from typing import Callable
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.database import get_db
from app.core.rate_limiter import enforce_rate_limit
from app.core.request_context import get_request_id
from app.core.security import (
    ROLE_ADMIN,
    ROLE_CLINICIAN,
    ROLE_LAB_TECH,
    ROLE_PATIENT,
    decode_access_token,
    normalize_role,
)
from app.models.patient_assignment import PatientAssignment
from app.models.session import UserSession
from app.models.user import User
from app.services.audit_service import AuditService
from app.services.auth_service import AuthService, is_expired

security = HTTPBearer(auto_error=False)

FORBIDDEN_PRIVILEGE_FIELDS = frozenset(
    {
        "role",
        "roles",
        "is_active",
        "isActive",
        "is_admin",
        "isAdmin",
        "permissions",
        "user_id",
        "userId",
        "owner_id",
        "ownerId",
        "patient_id",
        "patientId",
        "is_email_verified",
        "isEmailVerified",
    }
)


def assert_no_privilege_escalation(extra_fields: dict | None, *, actor_user_id: int | None = None, actor_role: str | None = None, resource_type: str = "user_role") -> None:
    """Rejects client attempts to pass server-controlled role or ownership attributes."""
    if not extra_fields:
        return
    flagged = FORBIDDEN_PRIVILEGE_FIELDS.intersection(extra_fields.keys())
    if flagged:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Client-supplied role, ownership, or account status fields are forbidden.",
        )


async def get_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(security),
    db: AsyncSession = Depends(get_db),
) -> User:
    token = credentials.credentials if credentials else request.cookies.get("access_token")

    if not token:
        await AuditService.record_standalone(
            action="AUTH_MISSING",
            resource_type="auth_token",
            resource_id=request.url.path,
            outcome="DENIED",
            http_status=status.HTTP_401_UNAUTHORIZED,
            actor_role="ANONYMOUS",
            request_id=get_request_id(),
            detail_code="missing_credentials",
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )

    user: User | None = None
    session_id: str | None = None

    try:
        payload = decode_access_token(token)
        subject = payload.get("sub")
        user_id = int(subject)
        session_id = payload.get("sid")
        user = await AuthService.get_user_by_id(db, user_id)
    except Exception:
        # Optional direct Firebase ID token verification when configured
        fb_project = (settings.FIREBASE_PROJECT_ID or os.getenv("NEXT_PUBLIC_FIREBASE_PROJECT_ID") or "").strip()
        if fb_project:
            try:
                id_info = await AuthService.verify_firebase_id_token(token)
                email = (id_info.get("email") or "").lower().strip()
                if email:
                    user = await AuthService.get_user_by_email(db, email)
            except Exception:
                user = None

    approval_status = (getattr(user, "approval_status", "APPROVED") or "APPROVED").upper()
    if user is None or not user.is_active or approval_status in {"PENDING", "REJECTED"}:
        await AuditService.record_standalone(
            action="AUTH_INVALID",
            resource_type="auth_token",
            resource_id=request.url.path,
            outcome="DENIED",
            http_status=status.HTTP_401_UNAUTHORIZED,
            actor_user_id=user.id if user else None,
            actor_role=normalize_role(user.role) if user else "ANONYMOUS",
            request_id=get_request_id(),
            detail_code="approval_pending_or_inactive" if user and approval_status in {"PENDING", "REJECTED"} else "invalid_token_or_inactive_user",
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Account is pending admin approval, rejected, or deactivated",
            headers={"WWW-Authenticate": "Bearer"},
        )

    if session_id:
        res = await db.execute(
            select(UserSession).where(
                UserSession.id == session_id,
                UserSession.user_id == user.id,
            )
        )
        session = res.scalar_one_or_none()
        if not session or session.is_revoked or is_expired(session.expires_at):
            await AuditService.record_standalone(
                action="AUTH_SESSION_REVOKED",
                resource_type="user_session",
                resource_id=str(user.id),
                outcome="DENIED",
                http_status=status.HTTP_401_UNAUTHORIZED,
                actor_user_id=user.id,
                actor_role=normalize_role(user.role),
                request_id=get_request_id(),
                detail_code="revoked_or_expired_session",
            )
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Session has expired or been revoked",
                headers={"WWW-Authenticate": "Bearer"},
            )
        await AuthService.touch_session(db, session_id)

    # Always resolve canonical server role from DB record (never client claims)
    user.role = normalize_role(user.role)
    return user


def require_roles(*allowed_roles: str, resource_type: str = "protected_resource"):
    """Server-side RBAC dependency enforcing canonical roles and auditing denied access."""
    allowed_set = frozenset(allowed_roles)

    async def _role_guard(
        request: Request,
        current_user: User = Depends(get_current_user),
    ) -> User:
        server_role = normalize_role(current_user.role)
        if server_role not in allowed_set:
            await AuditService.record_standalone(
                action="ACCESS_DENIED",
                resource_type=resource_type,
                resource_id=request.url.path,
                outcome="DENIED",
                http_status=status.HTTP_403_FORBIDDEN,
                actor_user_id=current_user.id,
                actor_role=server_role,
                request_id=get_request_id(),
                detail_code="role_forbidden",
            )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Access denied: role '{server_role}' is not authorized for this resource.",
            )
        return current_user

    return _role_guard


require_clinician = require_roles(ROLE_CLINICIAN, resource_type="clinical_patient_data")
require_lab_tech = require_roles(ROLE_LAB_TECH, resource_type="lab_ingestion")
require_patient = require_roles(ROLE_PATIENT, resource_type="patient_portal")
require_clinical_staff = require_roles(ROLE_CLINICIAN, ROLE_LAB_TECH, resource_type="clinical_patient_data")
require_screening_reader = require_roles(ROLE_CLINICIAN, ROLE_LAB_TECH, ROLE_PATIENT, resource_type="screening_read")
require_clinician_or_admin = require_roles(ROLE_CLINICIAN, ROLE_ADMIN, resource_type="lab_request_assignment")
require_admin = require_roles(ROLE_ADMIN, resource_type="admin_governance")


async def enforce_user_rate_limit(
    request: Request,
    current_user: User,
    *,
    bucket_name: str,
    limit: int,
    window_seconds: int = 60,
) -> dict[str, str]:
    return await enforce_rate_limit(
        request,
        bucket_name=bucket_name,
        limit=max(1, int(limit)),
        window_seconds=window_seconds,
        actor_user_id=current_user.id,
        actor_role=normalize_role(current_user.role),
    )


async def get_assigned_patient_ids(db: AsyncSession, clinician_user_id: int) -> set[str]:
    """Returns explicit patient IDs assigned to a clinician by an administrator."""
    res = await db.execute(
        select(PatientAssignment.patient_id).where(
            PatientAssignment.clinician_user_id == clinician_user_id
        )
    )
    return {row[0] for row in res.all() if row[0]}
