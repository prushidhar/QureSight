"""
Role & Account Administration + Privacy-Conscious Audit Inspection Router (R4).
Restricted strictly to ADMIN role via backend dependencies.
"""

from __future__ import annotations

from datetime import datetime
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import require_permissions
from app.core.database import get_db
from app.core.rbac import Permission, Role, normalize_role
from app.models.audit_log import AuditLog
from app.models.session import UserSession
from app.models.user import User
from app.services.audit_service import record_audit_event

router = APIRouter(
    prefix="/admin",
    tags=["Administration & Audit"],
)


class AdminUserSummary(BaseModel):
    id: int
    username: Optional[str] = None
    fullName: Optional[str] = Field(None, serialization_alias="fullName", validation_alias="full_name")
    email: str
    role: str
    organizationId: Optional[str] = Field(None, serialization_alias="organizationId", validation_alias="organization_id")
    isActive: bool = Field(..., serialization_alias="isActive", validation_alias="is_active")
    authProvider: str = Field(..., serialization_alias="authProvider", validation_alias="auth_provider")
    createdAt: datetime = Field(..., serialization_alias="createdAt", validation_alias="created_at")

    model_config = ConfigDict(populate_by_name=True, from_attributes=True)


class UpdateUserRoleRequest(BaseModel):
    role: Role
    organizationId: Optional[str] = Field(default=None, alias="organization_id", max_length=64)
    isActive: Optional[bool] = Field(default=None, alias="is_active")

    model_config = ConfigDict(populate_by_name=True, extra="forbid")


class AuditLogOut(BaseModel):
    id: int
    eventType: str = Field(..., serialization_alias="eventType", validation_alias="event_type")
    actorUserId: Optional[int] = Field(None, serialization_alias="actorUserId", validation_alias="actor_user_id")
    actorRole: str = Field(..., serialization_alias="actorRole", validation_alias="actor_role")
    organizationId: Optional[str] = Field(None, serialization_alias="organizationId", validation_alias="organization_id")
    resourceType: str = Field(..., serialization_alias="resourceType", validation_alias="resource_type")
    resourceId: Optional[str] = Field(None, serialization_alias="resourceId", validation_alias="resource_id")
    outcome: str
    statusCode: int = Field(..., serialization_alias="statusCode", validation_alias="status_code")
    detailSummary: Optional[str] = Field(None, serialization_alias="detailSummary", validation_alias="detail_summary")
    createdAt: datetime = Field(..., serialization_alias="createdAt", validation_alias="created_at")

    model_config = ConfigDict(populate_by_name=True, from_attributes=True)


@router.get("/users", response_model=List[AdminUserSummary])
async def list_organization_users(
    request: Request,
    current_user: User = Depends(require_permissions(Permission.ADMIN_USERS_READ)),
    db: AsyncSession = Depends(get_db),
):
    """Lists user accounts within the administrator's organization without exposing password hashes or tokens."""
    org_id = getattr(current_user, "organization_id", None) or "org-default"
    rows = (
        await db.execute(
            select(User)
            .where((User.organization_id == org_id) | (User.organization_id.is_(None)))
            .order_by(User.id.asc())
        )
    ).scalars().all()
    await record_audit_event(
        db,
        event_type="admin.users_list",
        actor=current_user,
        resource_type="user",
        outcome="allowed",
        status_code=status.HTTP_200_OK,
        request=request,
        detail_summary=f"count={len(rows)}",
    )
    return [
        AdminUserSummary(
            id=u.id,
            username=u.username,
            full_name=u.full_name,
            email=u.email,
            role=normalize_role(u.role).value,
            organization_id=getattr(u, "organization_id", None) or "org-default",
            is_active=bool(u.is_active),
            auth_provider=u.auth_provider,
            created_at=u.created_at,
        )
        for u in rows
    ]


@router.patch("/users/{target_user_id}/role", response_model=AdminUserSummary)
async def update_user_role(
    target_user_id: int,
    payload: UpdateUserRoleRequest,
    request: Request,
    current_user: User = Depends(require_permissions(Permission.ADMIN_USERS_MANAGE)),
    db: AsyncSession = Depends(get_db),
):
    """Assigns user role/organization/activation strictly by ADMIN and logs audit event."""
    target = (await db.execute(select(User).where(User.id == target_user_id))).scalar_one_or_none()
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Target user not found.")

    old_role = normalize_role(target.role).value
    target.role = payload.role.value
    if payload.organizationId is not None:
        target.organization_id = payload.organizationId.strip() or "org-default"
    if payload.isActive is not None:
        target.is_active = bool(payload.isActive)
        if not payload.isActive:
            await db.execute(
                update(UserSession).where(UserSession.user_id == target.id).values(is_revoked=True)
            )

    db.add(target)
    await db.commit()
    await db.refresh(target)

    await record_audit_event(
        db,
        event_type="admin.role_change",
        actor=current_user,
        resource_type="user",
        resource_id=str(target.id),
        outcome="allowed",
        status_code=status.HTTP_200_OK,
        request=request,
        detail_summary=f"role {old_role}->{target.role} active={target.is_active}",
    )
    return AdminUserSummary(
        id=target.id,
        username=target.username,
        full_name=target.full_name,
        email=target.email,
        role=normalize_role(target.role).value,
        organization_id=getattr(target, "organization_id", None) or "org-default",
        is_active=bool(target.is_active),
        auth_provider=target.auth_provider,
        created_at=target.created_at,
    )


@router.get("/audit-logs", response_model=List[AuditLogOut])
async def list_audit_logs(
    request: Request,
    limit: int = Query(default=100, ge=1, le=200),
    current_user: User = Depends(require_permissions(Permission.ADMIN_AUDIT_READ)),
    db: AsyncSession = Depends(get_db),
):
    """Returns privacy-conscious security audit trail entries (no PHI or secrets)."""
    org_id = getattr(current_user, "organization_id", None) or "org-default"
    rows = (
        await db.execute(
            select(AuditLog)
            .where((AuditLog.organization_id == org_id) | (AuditLog.organization_id.is_(None)))
            .order_by(AuditLog.id.desc())
            .limit(limit)
        )
    ).scalars().all()
    return rows
