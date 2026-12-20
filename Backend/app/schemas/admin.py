from datetime import datetime
from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

from app.core.security import normalize_role


def _coerce_canonical_role(v: Any) -> Any:
    if isinstance(v, str) and v.strip():
        return normalize_role(v)
    return v


class AdminUserSummary(BaseModel):
    id: int
    username: Optional[str] = None
    email: EmailStr
    fullName: Optional[str] = Field(default=None, serialization_alias="fullName", validation_alias="full_name")
    role: str
    roleName: str = "patient"
    patientId: Optional[str] = Field(default=None, serialization_alias="patientId", validation_alias="patient_id")
    authProvider: str = Field(default="LOCAL", serialization_alias="authProvider", validation_alias="auth_provider")
    isActive: bool = Field(default=True, serialization_alias="isActive", validation_alias="is_active")
    emailVerified: bool = Field(default=False, serialization_alias="emailVerified", validation_alias="is_email_verified")
    approvalStatus: str = Field(default="APPROVED", serialization_alias="approvalStatus", validation_alias="approval_status")
    requestedRole: Optional[str] = Field(default=None, serialization_alias="requestedRole", validation_alias="requested_role")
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

    @field_validator("role", mode="before")
    @classmethod
    def _normalize_role_input(cls, v: Any) -> Any:
        return _coerce_canonical_role(v)

    model_config = ConfigDict(
        populate_by_name=True,
        extra="forbid",
    )


class AdminCreateUserRequest(BaseModel):
    email: EmailStr
    fullName: str = Field(..., alias="full_name", min_length=1, max_length=100)
    password: str = Field(..., min_length=8, max_length=72)
    role: Literal["CLINICIAN", "LAB_TECH", "PATIENT", "ADMIN"]
    patientId: Optional[str] = Field(
        default=None,
        alias="patient_id",
        pattern=r"^[A-Za-z0-9_.-]{1,64}$",
        max_length=64,
    )
    isActive: bool = Field(default=True, alias="is_active")

    @field_validator("role", mode="before")
    @classmethod
    def _normalize_role_input(cls, v: Any) -> Any:
        return _coerce_canonical_role(v)

    model_config = ConfigDict(
        populate_by_name=True,
        extra="forbid",
    )


class UpdateUserStatusRequest(BaseModel):
    isActive: bool = Field(..., alias="is_active")

    model_config = ConfigDict(
        populate_by_name=True,
        extra="forbid",
    )


class SystemSettingItem(BaseModel):
    key: str
    value: str
    description: Optional[str] = None
    updatedAt: Optional[datetime] = Field(default=None, serialization_alias="updatedAt", validation_alias="updated_at")

    model_config = ConfigDict(from_attributes=True, populate_by_name=True)


class SystemSettingsUpdateRequest(BaseModel):
    settings: Dict[str, Any]

    model_config = ConfigDict(extra="forbid")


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
    clinicianName: Optional[str] = Field(default=None, serialization_alias="clinicianName")
    clinicianRole: Optional[str] = Field(default=None, serialization_alias="clinicianRole")
    assignedByUserId: Optional[int] = Field(None, serialization_alias="assignedByUserId", validation_alias="assigned_by_user_id")
    assignedByName: Optional[str] = Field(default=None, serialization_alias="assignedByName")
    createdAt: datetime = Field(..., serialization_alias="createdAt", validation_alias="created_at")

    model_config = ConfigDict(
        from_attributes=True,
        populate_by_name=True,
    )


class AdminPatientDirectoryItem(BaseModel):
    patientId: str = Field(..., serialization_alias="patientId")
    screeningsCount: int = Field(default=0, serialization_alias="screeningsCount")
    labReportsCount: int = Field(default=0, serialization_alias="labReportsCount")
    ecgReportsCount: int = Field(default=0, serialization_alias="ecgReportsCount")
    datasetsCount: int = Field(default=0, serialization_alias="datasetsCount")
    linkedPatientAccount: bool = Field(default=False, serialization_alias="linkedPatientAccount")
    assignedStaffCount: int = Field(default=0, serialization_alias="assignedStaffCount")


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


class SecurityEventsResponse(BaseModel):
    items: List[AuditLogItem]
    total: int
    summary: Dict[str, int]


class AccountApprovalItem(BaseModel):
    id: int
    username: Optional[str] = None
    email: EmailStr
    fullName: Optional[str] = Field(default=None, serialization_alias="fullName", validation_alias="full_name")
    role: str
    requestedRole: Optional[str] = Field(default=None, serialization_alias="requestedRole", validation_alias="requested_role")
    requestedRoleName: str = "doctor"
    approvalStatus: str = Field(default="PENDING", serialization_alias="approvalStatus", validation_alias="approval_status")
    isActive: bool = Field(default=False, serialization_alias="isActive", validation_alias="is_active")
    emailVerified: bool = Field(default=False, serialization_alias="emailVerified", validation_alias="is_email_verified")
    authProvider: str = Field(default="LOCAL", serialization_alias="authProvider", validation_alias="auth_provider")
    professionalLicense: Optional[str] = Field(default=None, serialization_alias="professionalLicense", validation_alias="professional_license")
    department: Optional[str] = None
    approvalNotes: Optional[str] = Field(default=None, serialization_alias="approvalNotes", validation_alias="approval_notes")
    reviewedByUserId: Optional[int] = Field(default=None, serialization_alias="reviewedByUserId", validation_alias="reviewed_by_user_id")
    reviewedAt: Optional[datetime] = Field(default=None, serialization_alias="reviewedAt", validation_alias="reviewed_at")
    createdAt: datetime = Field(..., serialization_alias="createdAt", validation_alias="created_at")

    model_config = ConfigDict(
        from_attributes=True,
        populate_by_name=True,
    )


class AccountApprovalCounts(BaseModel):
    pending: int
    approved: int
    rejected: int
    total: int


class AccountApprovalListResponse(BaseModel):
    items: List[AccountApprovalItem]
    total: int
    counts: AccountApprovalCounts
    limit: int
    offset: int


class AccountApprovalDecisionRequest(BaseModel):
    notes: Optional[str] = Field(default=None, max_length=500)

    model_config = ConfigDict(extra="forbid")


class AdminActivityLogItem(BaseModel):
    id: str
    createdAt: datetime = Field(..., serialization_alias="createdAt", validation_alias="created_at")
    adminUserId: Optional[int] = Field(default=None, serialization_alias="adminUserId", validation_alias="admin_user_id")
    adminEmail: str = Field(..., serialization_alias="adminEmail", validation_alias="admin_email")
    action: str
    targetUserId: Optional[int] = Field(default=None, serialization_alias="targetUserId", validation_alias="target_user_id")
    affectedAccount: Optional[str] = Field(default=None, serialization_alias="affectedAccount", validation_alias="affected_account")
    outcome: str
    details: Optional[str] = None
    requestId: str = Field(..., serialization_alias="requestId", validation_alias="request_id")

    model_config = ConfigDict(
        from_attributes=True,
        populate_by_name=True,
    )


class AdminActivityLogListResponse(BaseModel):
    items: List[AdminActivityLogItem]
    total: int
    admins: List[str]
    limit: int
    offset: int
