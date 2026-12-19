from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    assert_no_privilege_escalation,
    enforce_user_rate_limit,
    get_current_user,
    get_db,
)
from app.core.config import settings
from app.core.request_context import get_request_id
from app.core.security import normalize_role
from app.models.user import User
from app.schemas.auth import UserProfile
from app.services.audit_service import AuditService
from app.services.auth_service import AuthService

router = APIRouter(
    prefix="/users",
    tags=["Users"],
)


class UpdateProfileRequest(BaseModel):
    fullName: str | None = Field(default=None, alias="fullName", max_length=100)
    profileImageUrl: str | None = Field(default=None, alias="profileImageUrl", max_length=200000)
    phone: str | None = Field(default=None, alias="phone", max_length=32)
    preferredLanguage: str | None = Field(default=None, alias="preferredLanguage", max_length=16)

    model_config = ConfigDict(
        populate_by_name=True,
        extra="allow",
    )


@router.get(
    "/me",
    response_model=UserProfile,
)
async def get_my_profile(
    request: Request,
    current_user: User = Depends(get_current_user),
):
    await enforce_user_rate_limit(
        request, current_user, bucket_name="user_profile_read", limit=settings.RATE_LIMIT_PATIENT_RW_PER_MIN
    )
    return AuthService.user_to_profile(current_user)


@router.patch(
    "/me",
    response_model=UserProfile,
)
async def update_my_profile(
    request: Request,
    payload: UpdateProfileRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await enforce_user_rate_limit(
        request, current_user, bucket_name="user_profile_write", limit=settings.RATE_LIMIT_PATIENT_RW_PER_MIN
    )
    role = normalize_role(current_user.role)
    try:
        assert_no_privilege_escalation(payload.model_extra)
    except HTTPException:
        await AuditService.record_standalone(
            action="ROLE_ESCALATION_ATTEMPT",
            resource_type="user_role",
            resource_id=str(current_user.id),
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=current_user.id,
            actor_role=role,
            request_id=get_request_id(),
            detail_code="profile_patch_privilege_field",
        )
        raise

    if payload.fullName is not None:
        current_user.full_name = payload.fullName.strip()
    if payload.profileImageUrl is not None:
        current_user.profile_image_url = payload.profileImageUrl
    if payload.phone is not None:
        current_user.phone = payload.phone.strip() or None
    if payload.preferredLanguage is not None:
        lang = payload.preferredLanguage.strip().lower()
        if lang in {"en", "te", "hi"}:
            current_user.preferred_language = lang
    db.add(current_user)
    AuditService.record_in_transaction(
        db,
        action="USER_PROFILE_UPDATE",
        resource_type="user_profile",
        resource_id=str(current_user.id),
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=role,
        request_id=get_request_id(),
    )
    await db.commit()
    await db.refresh(current_user)
    return AuthService.user_to_profile(current_user)