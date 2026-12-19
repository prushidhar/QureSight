from typing import Literal
from datetime import datetime
from pydantic import BaseModel, ConfigDict, EmailStr, Field


# =========================================================
# USER PROFILE SCHEMAS
# =========================================================

class UserProfile(BaseModel):
    id: int
    username: str
    email: EmailStr
    fullName: str | None = Field(default=None, serialization_alias="fullName")
    role: str = Field(default="CLINICIAN", serialization_alias="role")
    organizationId: str | None = Field(default="org-default", serialization_alias="organizationId")
    patientId: str | None = Field(default=None, serialization_alias="patientId")
    permissions: list[str] = Field(default_factory=list, serialization_alias="permissions")
    authProvider: str = Field(default="LOCAL", serialization_alias="authProvider")
    emailVerified: bool = Field(default=False, serialization_alias="emailVerified")
    isActive: bool = Field(default=True, serialization_alias="isActive")
    profileImageUrl: str | None = Field(default=None, serialization_alias="profileImageUrl")
    createdAt: str | None = Field(default=None, serialization_alias="createdAt")

    model_config = ConfigDict(
        from_attributes=True,
        populate_by_name=True,
    )


UserResponse = UserProfile


# =========================================================
# AUTH RESPONSE & SESSION
# =========================================================

class AuthResponse(BaseModel):
    accessToken: str = Field(serialization_alias="accessToken")
    refreshToken: str = Field(serialization_alias="refreshToken")
    tokenType: str = Field(default="bearer", serialization_alias="tokenType")
    expiresIn: int = Field(default=3600, serialization_alias="expiresIn")
    user: UserProfile
    isNewUser: bool = Field(default=False, serialization_alias="isNewUser")

    model_config = ConfigDict(
        populate_by_name=True,
    )


class SessionInfo(BaseModel):
    id: str
    userId: int = Field(serialization_alias="userId")
    userAgent: str | None = Field(default=None, serialization_alias="userAgent")
    ipAddress: str | None = Field(default=None, serialization_alias="ipAddress")
    lastActivityAt: str = Field(serialization_alias="lastActivityAt")
    expiresAt: str = Field(serialization_alias="expiresAt")
    isRevoked: bool = Field(default=False, serialization_alias="isRevoked")
    createdAt: str = Field(serialization_alias="createdAt")

    model_config = ConfigDict(
        from_attributes=True,
        populate_by_name=True,
    )


class MessageResponse(BaseModel):
    message: str
    success: bool = True
    cooldownSeconds: int | None = Field(default=None, serialization_alias="cooldownSeconds")


# =========================================================
# REGISTER
# =========================================================

class RegisterRequest(BaseModel):
    username: str | None = Field(default=None, max_length=100)
    fullName: str | None = Field(default=None, alias="full_name", max_length=100)
    email: EmailStr
    password: str = Field(
        min_length=8,
        max_length=72,
        description="Password must be between 8 and 72 characters",
    )

    model_config = ConfigDict(
        populate_by_name=True,
        extra="allow",
    )


# =========================================================
# LOGIN
# =========================================================

class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(
        min_length=1,
        max_length=72,
    )
    expectedRole: Literal["CLINICIAN", "LAB_TECH", "PATIENT", "ADMIN"] | None = Field(
        default=None,
        alias="expected_role",
    )

    model_config = ConfigDict(
        populate_by_name=True,
    )


# =========================================================
# REFRESH TOKEN REQUEST
# =========================================================

class RefreshTokenRequest(BaseModel):
    refreshToken: str | None = Field(default=None, alias="refresh_token")

    model_config = ConfigDict(
        populate_by_name=True,
    )


# =========================================================
# GOOGLE & FIREBASE LOGIN
# =========================================================

class GoogleLoginRequest(BaseModel):
    credential: str
    expectedRole: Literal["CLINICIAN", "LAB_TECH", "PATIENT", "ADMIN"] | None = Field(
        default=None,
        alias="expected_role",
    )

    model_config = ConfigDict(
        populate_by_name=True,
    )


class FirebaseLoginRequest(BaseModel):
    idToken: str = Field(min_length=1, alias="id_token")
    fullName: str | None = Field(default=None, alias="full_name")
    expectedRole: Literal["CLINICIAN", "LAB_TECH", "PATIENT", "ADMIN"] | None = Field(
        default=None,
        alias="expected_role",
    )

    model_config = ConfigDict(
        populate_by_name=True,
    )


# =========================================================
# EMAIL VERIFICATION
# =========================================================

class VerifyEmailRequest(BaseModel):
    email: EmailStr | None = None
    otp: str | None = None
    token: str | None = None


class ResendVerificationRequest(BaseModel):
    email: EmailStr


ResendOtpRequest = ResendVerificationRequest


# =========================================================
# FORGOT / RESET PASSWORD
# =========================================================

class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class ResetPasswordRequest(BaseModel):
    token: str = Field(min_length=1)
    newPassword: str = Field(
        min_length=8,
        max_length=72,
        alias="new_password",
        description="Password must be between 8 and 72 characters",
    )

    model_config = ConfigDict(
        populate_by_name=True,
    )


# =========================================================
# LOGOUT
# =========================================================

class LogoutRequest(BaseModel):
    refreshToken: str | None = Field(default=None, alias="refresh_token")

    model_config = ConfigDict(
        populate_by_name=True,
    )