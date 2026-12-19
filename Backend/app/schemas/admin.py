from datetime import datetime
from typing import List, Literal, Optional
from pydantic import BaseModel, ConfigDict, EmailStr, Field


class AdminUserSummary(BaseModel):
    id: int
    username: Optional[str] = None
    email: EmailStr
    fullName: Optional[str] = Field(default=None, serialization_alias="fullName", validation_alias="full_name")
    role: str
    patientId: Optional[str] = Field(default=None, serialization_alias="patientId", validation_alias="patient_id")
    authProvider: str = Field(default="LOCAL", serialization_alias="authProvider", validation_alias="auth_provider")
    isActive: bool = Field(default=True, serialization_alias="isActive", validation_alias="is_active")
    emailVerified: bool = Field(default=False, serialization_alias="emailVerified", validation_alias="is_email_verified")
    createdAt: datetime = Field(..., serialization_alias="createdAt", validation_alias="created_at")

    model_config = ConfigDict(
        from_attributes=True,
        populate_by_name=True,
    )


class AdminUserListResponse(BaseModel):
    users: List[AdminUserSummary]
    total: int
    limit: int
    offset: int


class UpdateUserRoleRequest(BaseModel):
    role: Literal["CLINICIAN", "LAB_TECH", "PATIENT", "ADMIN"]
    patientId: Optional[str] = Field(
        default=None,
        alias="patient_id",
        pattern=r"^[A-Za-z0-9_.-]{1,64}$",
        max_length=64,
    )
    isActive: Optional[bool] = Field(default=None, alias="is_active")

    model_config = ConfigDict(
        populate_by_name=True,
        extra="forbid",
    )


class PatientAssignmentCreate(BaseModel):
    patientId: str = Field(..., alias="patient_id", pattern=r"^[A-Za-z0-9_.-]{1,64}$", max_length=64)
    clinicianUserId: int = Field(..., alias="clinician_user_id", ge=1, le=2_000_000_000)

    model_config = ConfigDict(
        populate_by_name=True,
        extra="forbid",
    )


class PatientAssignmentResponse(BaseModel):
    id: int
    patientId: str = Field(..., serialization_alias="patientId", validation_alias="patient_id")
    clinicianUserId: int = Field(..., serialization_alias="clinicianUserId", validation_alias="clinician_user_id")
    assignedByUserId: Optional[int] = Field(None, serialization_alias="assignedByUserId", validation_alias="assigned_by_user_id")
    createdAt: datetime = Field(..., serialization_alias="createdAt", validation_alias="created_at")

    model_config = ConfigDict(
        from_attributes=True,
        populate_by_name=True,
    )


class AuditLogItem(BaseModel):
    id: str
    createdAt: datetime = Field(..., serialization_alias="createdAt", validation_alias="created_at")
    requestId: str = Field(..., serialization_alias="requestId", validation_alias="request_id")
    actorUserId: Optional[int] = Field(None, serialization_alias="actorUserId", validation_alias="actor_user_id")
    actorRole: str = Field(..., serialization_alias="actorRole", validation_alias="actor_role")
    action: str
    resourceType: str = Field(..., serialization_alias="resourceType", validation_alias="resource_type")
    resourceId: Optional[str] = Field(None, serialization_alias="resourceId", validation_alias="resource_id")
    outcome: str
    httpStatus: int = Field(..., serialization_alias="httpStatus", validation_alias="http_status")
    detailCode: Optional[str] = Field(None, serialization_alias="detailCode", validation_alias="detail_code")

    model_config = ConfigDict(
        from_attributes=True,
        populate_by_name=True,
    )


class AuditLogListResponse(BaseModel):
    items: List[AuditLogItem]
    total: int
    limit: int
    offset: int
