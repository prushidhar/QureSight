from fastapi import (
    APIRouter,
    Cookie,
    Depends,
    HTTPException,
    Request,
    Response,
    status,
)
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    assert_no_privilege_escalation,
    get_current_user,
)
from app.core.config import settings
from app.core.database import get_db
from app.core.rate_limiter import enforce_rate_limit, extract_client_ip
from app.core.request_context import get_request_id
from app.core.security import decode_refresh_token, normalize_role
from app.models.user import User
from app.schemas.auth import (
    AuthResponse,
    FirebaseLoginRequest,
    ForgotPasswordRequest,
    GoogleLoginRequest,
    LoginRequest,
    LogoutRequest,
    MessageResponse,
    RefreshTokenRequest,
    RegisterRequest,
    ResendVerificationRequest,
    ResetPasswordRequest,
    UserProfile,
    VerifyEmailRequest,
)
from app.services.audit_service import AuditService
from app.services.auth_service import AuthService

router = APIRouter(
    prefix="/auth",
    tags=["Authentication"],
)

REFRESH_TOKEN_COOKIE = "refresh_token"
ACCESS_TOKEN_COOKIE = "access_token"


def set_auth_cookies(response: Response, auth_data: AuthResponse, request: Request | None = None) -> None:
    """Sets HTTPOnly and client-accessible auth cookies for persistent browser sessions."""
    is_secure = settings.COOKIE_SECURE
    samesite = settings.COOKIE_SAMESITE

    if request:
        proto = request.headers.get("x-forwarded-proto", "")
        if request.url.scheme == "https" or proto == "https":
            is_secure = True
            samesite = "none"

    response.set_cookie(
        key=REFRESH_TOKEN_COOKIE,
        value=auth_data.refreshToken,
        httponly=True,
        secure=is_secure,
        samesite=samesite,
        max_age=settings.SESSION_INACTIVITY_DAYS * 24 * 60 * 60,
        path="/",
    )
    response.set_cookie(
        key=ACCESS_TOKEN_COOKIE,
        value=auth_data.accessToken,
        httponly=False,
        secure=is_secure,
        samesite=samesite,
        max_age=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        path="/",
    )


def _attach_headers(response: Response, headers: dict[str, str]) -> None:
    for k, v in headers.items():
        response.headers[k] = v


_PORTAL_LABELS = {
    "CLINICIAN": "Doctor / Clinician",
    "LAB_TECH": "Lab Technician",
    "PATIENT": "Patient",
    "ADMIN": "Admin",
}


async def _enforce_login_portal_role(
    db: AsyncSession,
    auth_data: AuthResponse,
    expected_role: str | None,
) -> None:
    """
    Verifies optional portal selector against the server-controlled DB role.
    Never grants a client-requested role; revokes the newly created session on mismatch.
    """
    if not expected_role:
        return
    actual_role = normalize_role(auth_data.user.role)
    portal_role = expected_role.strip().upper()
    if actual_role != portal_role:
        await AuthService.logout_session(db, refresh_token_str=auth_data.refreshToken)
        await AuditService.record_standalone(
            action="LOGIN_ROLE_MISMATCH",
            resource_type="auth_session",
            resource_id=str(auth_data.user.id),
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=auth_data.user.id,
            actor_role=actual_role,
            request_id=get_request_id(),
            detail_code=f"expected_{portal_role}_actual_{actual_role}",
        )
        expected_label = _PORTAL_LABELS.get(portal_role, portal_role)
        actual_label = _PORTAL_LABELS.get(actual_role, actual_role)
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                f"Access denied: this account has role '{actual_label}' ({actual_role}) "
                f"and cannot sign in through the '{expected_label}' portal."
            ),
        )


# =========================================================
# REGISTER
# =========================================================

@router.post(
    "/register",
    response_model=AuthResponse,
    status_code=status.HTTP_201_CREATED,
)
async def register(
    data: RegisterRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    rl_headers = await enforce_rate_limit(
        request,
        bucket_name="auth_register",
        limit=settings.RATE_LIMIT_AUTH_PER_MIN,
    )
    _attach_headers(response, rl_headers)

    try:
        assert_no_privilege_escalation(data.model_extra)
        if data.requestedRole == "ADMIN":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Administrator accounts cannot be self-registered.",
            )
    except HTTPException:
        await AuditService.record_standalone(
            action="ROLE_ESCALATION_ATTEMPT",
            resource_type="user_role",
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_role="ANONYMOUS",
            request_id=get_request_id(),
            detail_code="register_privilege_field",
        )
        raise

    try:
        user_agent = request.headers.get("user-agent")
        ip_address = extract_client_ip(request)
        auth_data = await AuthService.register_and_authenticate(
            db=db,
            data=data,
            user_agent=user_agent,
            ip_address=ip_address,
        )
    except ValueError as exc:
        err_msg = str(exc)
        err_status = (
            status.HTTP_403_FORBIDDEN
            if err_msg.startswith(("APPROVAL_PENDING:", "APPROVAL_REJECTED:"))
            else status.HTTP_400_BAD_REQUEST
        )
        clean_err = err_msg.split(":", 1)[1].strip() if err_status == status.HTTP_403_FORBIDDEN else err_msg
        await AuditService.record_standalone(
            action="USER_REGISTER",
            resource_type="auth_account",
            outcome="DENIED" if err_status == status.HTTP_403_FORBIDDEN else "FAILED",
            http_status=err_status,
            actor_role="ANONYMOUS",
            request_id=get_request_id(),
            detail_code="registration_rejected",
        )
        raise HTTPException(
            status_code=err_status,
            detail=clean_err,
        ) from exc
    except Exception as exc:
        await AuditService.record_standalone(
            action="USER_REGISTER",
            resource_type="auth_account",
            outcome="FAILED",
            http_status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            actor_role="ANONYMOUS",
            request_id=get_request_id(),
            detail_code="registration_internal_error",
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An unexpected error occurred during registration.",
        ) from exc

    await AuditService.record_standalone(
        action="STAFF_REGISTRATION_PENDING" if auth_data.pendingApproval else "USER_REGISTER",
        resource_type="auth_account",
        resource_id=str(auth_data.user.id),
        outcome="SUCCESS",
        http_status=status.HTTP_201_CREATED,
        actor_user_id=auth_data.user.id,
        actor_role=normalize_role(auth_data.user.role),
        request_id=get_request_id(),
        detail_code=f"requested_{auth_data.user.requestedRole}" if auth_data.pendingApproval else None,
    )
    if not auth_data.pendingApproval:
        set_auth_cookies(response, auth_data, request)
    return auth_data


# =========================================================
# RESEND OTP
# =========================================================

@router.post(
    "/resend-otp",
    response_model=MessageResponse,
)
async def resend_otp(
    data: ResendVerificationRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    rl_headers = await enforce_rate_limit(
        request,
        bucket_name="auth_resend_otp",
        limit=settings.RATE_LIMIT_AUTH_PER_MIN,
    )
    _attach_headers(response, rl_headers)
    try:
        res = await AuthService.resend_verification_otp(db, data.email)
        return MessageResponse(
            message=res["message"],
            success=True,
            cooldownSeconds=res.get("cooldownSeconds"),
        )
    except ValueError as exc:
        is_limited = "wait" in str(exc).lower()
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS if is_limited else status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
            headers={"Retry-After": str(settings.OTP_RESEND_COOLDOWN_SECONDS)} if is_limited else None,
        ) from exc


# =========================================================
# VERIFY EMAIL (OTP)
# =========================================================

@router.post(
    "/verify-email",
    response_model=AuthResponse,
)
async def verify_email(
    data: VerifyEmailRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    rl_headers = await enforce_rate_limit(
        request,
        bucket_name="auth_verify_email",
        limit=settings.RATE_LIMIT_AUTH_PER_MIN,
    )
    _attach_headers(response, rl_headers)
    user_agent = request.headers.get("user-agent")
    ip_address = extract_client_ip(request)

    try:
        auth_data = await AuthService.verify_email(
            db=db,
            data=data,
            user_agent=user_agent,
            ip_address=ip_address,
        )
        await AuditService.record_standalone(
            action="EMAIL_VERIFIED",
            resource_type="auth_account",
            resource_id=str(auth_data.user.id),
            outcome="SUCCESS",
            http_status=status.HTTP_200_OK,
            actor_user_id=auth_data.user.id,
            actor_role=normalize_role(auth_data.user.role),
            request_id=get_request_id(),
        )
        set_auth_cookies(response, auth_data, request)
        return auth_data
    except ValueError as exc:
        await AuditService.record_standalone(
            action="EMAIL_VERIFICATION_FAILED",
            resource_type="auth_account",
            outcome="DENIED",
            http_status=status.HTTP_400_BAD_REQUEST,
            actor_role="ANONYMOUS",
            request_id=get_request_id(),
            detail_code="invalid_or_expired_otp",
        )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc


# =========================================================
# LOGIN
# =========================================================

@router.post(
    "/login",
    response_model=AuthResponse,
)
async def login(
    data: LoginRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    rl_headers = await enforce_rate_limit(
        request,
        bucket_name="auth_login",
        limit=settings.RATE_LIMIT_AUTH_PER_MIN,
    )
    _attach_headers(response, rl_headers)
    user_agent = request.headers.get("user-agent")
    ip_address = extract_client_ip(request)

    try:
        assert_no_privilege_escalation(data.model_extra)
    except HTTPException:
        await AuditService.record_standalone(
            action="ROLE_ESCALATION_ATTEMPT",
            resource_type="auth_session",
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_role="ANONYMOUS",
            request_id=get_request_id(),
            detail_code="login_privilege_field_forbidden",
        )
        raise

    try:
        auth_data = await AuthService.login(
            db=db,
            data=data,
            user_agent=user_agent,
            ip_address=ip_address,
        )
        await _enforce_login_portal_role(db, auth_data, data.expectedRole)
        await AuditService.record_standalone(
            action="LOGIN_SUCCESS",
            resource_type="auth_session",
            resource_id=str(auth_data.user.id),
            outcome="SUCCESS",
            http_status=status.HTTP_200_OK,
            actor_user_id=auth_data.user.id,
            actor_role=normalize_role(auth_data.user.role),
            request_id=get_request_id(),
            detail_code="local_password",
        )
        set_auth_cookies(response, auth_data, request)
        return auth_data
    except HTTPException:
        raise
    except ValueError as exc:
        err_msg = str(exc)
        if err_msg == "EMAIL_NOT_VERIFIED":
            await AuditService.record_standalone(
                action="LOGIN_FAILED",
                resource_type="auth_session",
                outcome="DENIED",
                http_status=status.HTTP_403_FORBIDDEN,
                actor_role="ANONYMOUS",
                request_id=get_request_id(),
                detail_code="email_not_verified",
            )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="EMAIL_NOT_VERIFIED",
            ) from exc
        if err_msg.startswith(("APPROVAL_PENDING:", "APPROVAL_REJECTED:")):
            code, clean_msg = err_msg.split(":", 1)
            await AuditService.record_standalone(
                action="LOGIN_FAILED",
                resource_type="auth_session",
                outcome="DENIED",
                http_status=status.HTTP_403_FORBIDDEN,
                actor_role="ANONYMOUS",
                request_id=get_request_id(),
                detail_code=code.lower(),
            )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=clean_msg.strip(),
            ) from exc
        await AuditService.record_standalone(
            action="LOGIN_FAILED",
            resource_type="auth_session",
            outcome="DENIED",
            http_status=status.HTTP_401_UNAUTHORIZED,
            actor_role="ANONYMOUS",
            request_id=get_request_id(),
            detail_code="invalid_credentials",
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        await AuditService.record_standalone(
            action="LOGIN_FAILED",
            resource_type="auth_session",
            outcome="FAILED",
            http_status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            actor_role="ANONYMOUS",
            request_id=get_request_id(),
            detail_code="login_internal_error",
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="An unexpected error occurred during sign in.",
        ) from exc


# =========================================================
# GOOGLE LOGIN
# =========================================================

@router.post(
    "/google",
    response_model=AuthResponse,
)
async def google_auth(
    data: GoogleLoginRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    rl_headers = await enforce_rate_limit(
        request,
        bucket_name="auth_google",
        limit=settings.RATE_LIMIT_AUTH_PER_MIN,
    )
    _attach_headers(response, rl_headers)
    user_agent = request.headers.get("user-agent")
    ip_address = extract_client_ip(request)

    try:
        assert_no_privilege_escalation(data.model_extra)
    except HTTPException:
        await AuditService.record_standalone(
            action="ROLE_ESCALATION_ATTEMPT",
            resource_type="auth_session",
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_role="ANONYMOUS",
            request_id=get_request_id(),
            detail_code="google_privilege_field_forbidden",
        )
        raise

    try:
        auth_data = await AuthService.google_login(
            db=db,
            credential=data.credential,
            user_agent=user_agent,
            ip_address=ip_address,
        )
        await _enforce_login_portal_role(db, auth_data, data.expectedRole)
        await AuditService.record_standalone(
            action="LOGIN_SUCCESS",
            resource_type="auth_session",
            resource_id=str(auth_data.user.id),
            outcome="SUCCESS",
            http_status=status.HTTP_200_OK,
            actor_user_id=auth_data.user.id,
            actor_role=normalize_role(auth_data.user.role),
            request_id=get_request_id(),
            detail_code="google_oauth",
        )
        set_auth_cookies(response, auth_data, request)
        return auth_data
    except HTTPException:
        raise
    except ValueError as exc:
        await AuditService.record_standalone(
            action="LOGIN_FAILED",
            resource_type="auth_session",
            outcome="DENIED",
            http_status=status.HTTP_401_UNAUTHORIZED,
            actor_role="ANONYMOUS",
            request_id=get_request_id(),
            detail_code="invalid_google_token",
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
        ) from exc
    except Exception as exc:
        await AuditService.record_standalone(
            action="LOGIN_FAILED",
            resource_type="auth_session",
            outcome="FAILED",
            http_status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            actor_role="ANONYMOUS",
            request_id=get_request_id(),
            detail_code="google_login_error",
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Authentication provider error.",
        ) from exc


# =========================================================
# FIREBASE AUTHENTICATION (GOOGLE + EMAIL/PASSWORD)
# =========================================================

@router.post(
    "/firebase",
    response_model=AuthResponse,
)
async def firebase_auth(
    data: FirebaseLoginRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    rl_headers = await enforce_rate_limit(
        request,
        bucket_name="auth_firebase",
        limit=settings.RATE_LIMIT_AUTH_PER_MIN,
    )
    _attach_headers(response, rl_headers)
    user_agent = request.headers.get("user-agent")
    ip_address = extract_client_ip(request)

    try:
        assert_no_privilege_escalation(data.model_extra)
        if data.requestedRole == "ADMIN":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Administrator accounts cannot be self-registered.",
            )
    except HTTPException:
        await AuditService.record_standalone(
            action="ROLE_ESCALATION_ATTEMPT",
            resource_type="auth_session",
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_role="ANONYMOUS",
            request_id=get_request_id(),
            detail_code="firebase_privilege_field_forbidden",
        )
        raise

    try:
        auth_data = await AuthService.firebase_login(
            db=db,
            id_token_str=data.idToken,
            full_name=data.fullName,
            requested_role=data.requestedRole,
            professional_license=data.professionalLicense,
            department=data.department,
            registration_notes=data.registrationNotes,
            user_agent=user_agent,
            ip_address=ip_address,
        )
        if not auth_data.pendingApproval:
            await _enforce_login_portal_role(db, auth_data, data.expectedRole)
        await AuditService.record_standalone(
            action="STAFF_REGISTRATION_PENDING" if auth_data.pendingApproval else "LOGIN_SUCCESS",
            resource_type="auth_session",
            resource_id=str(auth_data.user.id),
            outcome="SUCCESS",
            http_status=status.HTTP_200_OK,
            actor_user_id=auth_data.user.id,
            actor_role=normalize_role(auth_data.user.role),
            request_id=get_request_id(),
            detail_code=(
                f"requested_{auth_data.user.requestedRole}"
                if auth_data.pendingApproval
                else "firebase_id_token"
            ),
        )
        if not auth_data.pendingApproval:
            set_auth_cookies(response, auth_data, request)
        return auth_data
    except HTTPException:
        raise
    except ValueError as exc:
        err_msg = str(exc)
        if err_msg.startswith(("APPROVAL_PENDING:", "APPROVAL_REJECTED:")):
            code, clean_msg = err_msg.split(":", 1)
            await AuditService.record_standalone(
                action="LOGIN_FAILED",
                resource_type="auth_session",
                outcome="DENIED",
                http_status=status.HTTP_403_FORBIDDEN,
                actor_role="ANONYMOUS",
                request_id=get_request_id(),
                detail_code=code.lower(),
            )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=clean_msg.strip(),
            ) from exc
        await AuditService.record_standalone(
            action="LOGIN_FAILED",
            resource_type="auth_session",
            outcome="DENIED",
            http_status=status.HTTP_401_UNAUTHORIZED,
            actor_role="ANONYMOUS",
            request_id=get_request_id(),
            detail_code="invalid_firebase_token",
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=err_msg,
        ) from exc
    except Exception as exc:
        await AuditService.record_standalone(
            action="LOGIN_FAILED",
            resource_type="auth_session",
            outcome="FAILED",
            http_status=status.HTTP_500_INTERNAL_SERVER_ERROR,
            actor_role="ANONYMOUS",
            request_id=get_request_id(),
            detail_code="firebase_login_error",
        )
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Authentication provider error.",
        ) from exc


# =========================================================
# GET CURRENT USER PROFILE & SLIDE SESSION (/auth/me)
# =========================================================

@router.get(
    "/me",
    response_model=UserProfile,
)
async def get_me(
    current_user: User = Depends(get_current_user),
):
    return AuthService.user_to_profile(current_user)


# =========================================================
# FORGOT PASSWORD
# =========================================================

@router.post(
    "/forgot-password",
    response_model=MessageResponse,
)
async def forgot_password(
    data: ForgotPasswordRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    rl_headers = await enforce_rate_limit(
        request,
        bucket_name="auth_forgot_password",
        limit=settings.RATE_LIMIT_AUTH_PER_MIN,
    )
    _attach_headers(response, rl_headers)
    await AuthService.forgot_password(db, data.email)
    await AuditService.record_standalone(
        action="PASSWORD_RESET_REQUESTED",
        resource_type="auth_account",
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_role="ANONYMOUS",
        request_id=get_request_id(),
    )
    return MessageResponse(
        message="If that institutional email is registered, recovery instructions have been dispatched.",
        success=True,
    )


# =========================================================
# RESET PASSWORD
# =========================================================

@router.post(
    "/reset-password",
    response_model=MessageResponse,
)
async def reset_password(
    data: ResetPasswordRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    rl_headers = await enforce_rate_limit(
        request,
        bucket_name="auth_reset_password",
        limit=settings.RATE_LIMIT_AUTH_PER_MIN,
    )
    _attach_headers(response, rl_headers)
    new_password = data.newPassword
    if not new_password:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="New password is required.",
        )

    try:
        await AuthService.reset_password(db, data.token, new_password)
    except ValueError as exc:
        await AuditService.record_standalone(
            action="PASSWORD_RESET_COMPLETE",
            resource_type="auth_account",
            outcome="DENIED",
            http_status=status.HTTP_400_BAD_REQUEST,
            actor_role="ANONYMOUS",
            request_id=get_request_id(),
            detail_code="invalid_reset_token",
        )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    await AuditService.record_standalone(
        action="PASSWORD_RESET_COMPLETE",
        resource_type="auth_account",
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_role="SYSTEM",
        request_id=get_request_id(),
    )
    return MessageResponse(
        message="Password has been reset successfully. All previous sessions have been revoked.",
        success=True,
    )


# =========================================================
# REFRESH TOKEN (7-DAY SLIDING WINDOW)
# =========================================================

@router.post(
    "/refresh",
    response_model=AuthResponse,
)
async def refresh_token(
    request: Request,
    response: Response,
    body: RefreshTokenRequest | None = None,
    cookie_refresh_token: str | None = Cookie(
        default=None,
        alias=REFRESH_TOKEN_COOKIE,
    ),
    db: AsyncSession = Depends(get_db),
):
    rl_headers = await enforce_rate_limit(
        request,
        bucket_name="auth_refresh",
        limit=settings.RATE_LIMIT_AUTH_PER_MIN * 2,
    )
    _attach_headers(response, rl_headers)

    token = None
    if body and body.refreshToken:
        token = body.refreshToken
    elif cookie_refresh_token:
        token = cookie_refresh_token
    else:
        auth_header = request.headers.get("Authorization")
        if auth_header and auth_header.startswith("Bearer "):
            token = auth_header[7:].strip()

    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="No session refresh token provided.",
        )

    user_agent = request.headers.get("user-agent")
    ip_address = extract_client_ip(request)

    try:
        auth_data = await AuthService.refresh_session(
            db=db,
            refresh_token_str=token,
            user_agent=user_agent,
            ip_address=ip_address,
        )
        set_auth_cookies(response, auth_data, request)
        return auth_data
    except ValueError as exc:
        response.delete_cookie(key=REFRESH_TOKEN_COOKIE, path="/")
        response.delete_cookie(key=ACCESS_TOKEN_COOKIE, path="/")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
        ) from exc


# =========================================================
# LOGOUT (IMMEDIATE SESSION REVOCATION)
# =========================================================

@router.post(
    "/logout",
    response_model=MessageResponse,
)
async def logout(
    request: Request,
    response: Response,
    body: LogoutRequest | None = None,
    cookie_refresh_token: str | None = Cookie(
        default=None,
        alias=REFRESH_TOKEN_COOKIE,
    ),
    db: AsyncSession = Depends(get_db),
):
    token = None
    if body and body.refreshToken:
        token = body.refreshToken
    elif cookie_refresh_token:
        token = cookie_refresh_token

    actor_id: int | None = None
    actor_role: str = "ANONYMOUS"
    if token:
        try:
            payload = decode_refresh_token(token)
            actor_id = int(payload.get("sub")) if payload.get("sub") else None
            if actor_id is not None:
                actor_user = await AuthService.get_user_by_id(db, actor_id)
                actor_role = normalize_role(actor_user.role) if actor_user else "CLINICIAN"
        except Exception:
            actor_id = None
        await AuthService.logout_session(db, refresh_token_str=token)

    await AuditService.record_standalone(
        action="LOGOUT",
        resource_type="auth_session",
        resource_id=str(actor_id) if actor_id else None,
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=actor_id,
        actor_role=actor_role,
        request_id=get_request_id(),
    )

    response.delete_cookie(key=REFRESH_TOKEN_COOKIE, path="/")
    response.delete_cookie(key=ACCESS_TOKEN_COOKIE, path="/")

    return MessageResponse(
        message="Logged out successfully. Active session revoked.",
        success=True,
    )


# =========================================================
# PERMANENT ACCOUNT DELETION
# =========================================================

@router.delete(
    "/account",
    response_model=MessageResponse,
)
async def delete_account(
    response: Response,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    actor_id = current_user.id
    actor_role = normalize_role(current_user.role)
    await AuthService.delete_account(db, actor_id)
    await AuditService.record_standalone(
        action="ACCOUNT_DELETE",
        resource_type="auth_account",
        resource_id=str(actor_id),
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=actor_id,
        actor_role=actor_role,
        request_id=get_request_id(),
    )
    response.delete_cookie(key=REFRESH_TOKEN_COOKIE, path="/")
    response.delete_cookie(key=ACCESS_TOKEN_COOKIE, path="/")

    return MessageResponse(
        message="Account and all associated clinical data permanently deleted.",
        success=True,
    )
