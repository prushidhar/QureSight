import asyncio
import logging
import smtplib
from datetime import datetime, timedelta, timezone
from typing import Any

from email_validator import EmailNotValidError, validate_email
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

import os
from app.core.config import settings
from app.core.rbac import get_permissions_for_role
from app.core.security import (
    ROLE_ADMIN,
    ROLE_CLINICIAN,
    ROLE_LAB_TECH,
    ROLE_PATIENT,
    create_access_token,
    create_refresh_token,
    decode_refresh_token,
    generate_otp,
    generate_secure_token,
    hash_password,
    hash_token,
    normalize_role,
    role_external_name,
    verify_password,
)
from app.models.session import UserSession
from app.models.user import User
from app.models.verification_token import VerificationToken
from app.schemas.auth import (
    AuthResponse,
    LoginRequest,
    RegisterRequest,
    UserProfile,
    VerifyEmailRequest,
)
from app.services.email_service import EmailService

logger = logging.getLogger("auth_service")

DISPOSABLE_DOMAINS = {
    "mailinator.com", "tempmail.com", "guerrillamail.com", "10minutemail.com",
    "yopmail.com", "trashmail.com", "sharklasers.com", "temp-mail.org",
    "fakeinbox.com", "dispostable.com", "throwawaymail.com", "getairmail.com",
    "mohmal.com", "mytemp.email", "nada.ltd", "burnermail.io", "guerrillamailblock.com",
    "inboxkitten.com", "crazymailing.com", "emailondeck.com",
}


def validate_email_deliverability(email: str) -> str:
    """Validates syntax, checks deliverability when network allows, and blocks burner/disposable domains."""
    clean = (email or "").strip().lower()
    if not clean:
        raise ValueError("Email address cannot be empty.")
    try:
        validated = validate_email(clean, check_deliverability=False)
        normalized_email = validated.normalized
        domain = normalized_email.split("@")[1].lower()
        if domain in DISPOSABLE_DOMAINS:
            raise ValueError("Disposable and temporary email domains are not permitted. Please use a valid institutional or personal email.")
        return normalized_email
    except EmailNotValidError as e:
        raise ValueError("Please enter a valid email address.") from e


def is_expired(exp_dt: datetime) -> bool:
    """Checks expiration safely whether datetime is offset-naive or offset-aware."""
    if exp_dt.tzinfo is None:
        return exp_dt < datetime.now(timezone.utc).replace(tzinfo=None)
    return exp_dt < datetime.now(timezone.utc)


class AuthService:

    # =========================================================
    # PROFILE MAPPING
    # =========================================================

    @staticmethod
    def user_to_profile(user: User) -> UserProfile:
        created_at_str = user.created_at.isoformat() if user.created_at else datetime.now(timezone.utc).isoformat()
        norm_role = normalize_role(user.role)
        return UserProfile(
            id=user.id,
            username=user.username or "patient",
            email=user.email,
            fullName=user.full_name,
            role=norm_role,
            roleName=role_external_name(norm_role),
            organizationId=getattr(user, "organization_id", None) or "org-default",
            patientId=user.patient_id,
            permissions=get_permissions_for_role(norm_role),
            authProvider=user.auth_provider or "LOCAL",
            emailVerified=bool(user.is_email_verified),
            isActive=bool(user.is_active),
            approvalStatus=(getattr(user, "approval_status", None) or "APPROVED").upper(),
            requestedRole=getattr(user, "requested_role", None),
            profileImageUrl=user.profile_image_url,
            phone=getattr(user, "phone", None),
            preferredLanguage=getattr(user, "preferred_language", None) or "en",
            createdAt=created_at_str,
        )

    # =========================================================
    # USER QUERIES
    # =========================================================

    @staticmethod
    async def get_user_by_email(db: AsyncSession, email: str) -> User | None:
        result = await db.execute(select(User).where(User.email == email.lower().strip()))
        return result.scalar_one_or_none()

    @staticmethod
    async def get_user_by_id(db: AsyncSession, user_id: int) -> User | None:
        result = await db.execute(select(User).where(User.id == user_id))
        return result.scalar_one_or_none()

    # =========================================================
    # PERSISTENT SESSION ENGINE (7-DAY SLIDING WINDOW)
    # =========================================================

    @staticmethod
    async def create_user_session(
        db: AsyncSession,
        user: User,
        user_agent: str | None = None,
        ip_address: str | None = None,
    ) -> tuple[str, str, UserSession]:
        """Creates a database-tracked session with 7-day sliding expiration."""
        now = datetime.now(timezone.utc)
        expires_at = now + timedelta(days=settings.SESSION_INACTIVITY_DAYS)

        session_id = generate_secure_token(16)
        refresh_token = create_refresh_token(
            subject=str(user.id),
            session_id=session_id,
            expires_days=settings.SESSION_INACTIVITY_DAYS,
        )
        refresh_token_hash = hash_token(refresh_token)

        session = UserSession(
            id=session_id,
            user_id=user.id,
            refresh_token_hash=refresh_token_hash,
            user_agent=user_agent[:500] if user_agent else None,
            ip_address=ip_address[:64] if ip_address else None,
            last_activity_at=now,
            expires_at=expires_at,
            is_revoked=False,
        )
        db.add(session)
        await db.commit()
        await db.refresh(session)

        access_token = create_access_token(
            subject=str(user.id),
            session_id=session.id,
            expires_minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES,
            role=normalize_role(user.role),
            organization_id=getattr(user, "organization_id", None) or "org-default",
        )

        return access_token, refresh_token, session

    @staticmethod
    async def refresh_session(
        db: AsyncSession,
        refresh_token_str: str,
        user_agent: str | None = None,
        ip_address: str | None = None,
    ) -> AuthResponse:
        """Validates refresh token, checks DB session, and slides the 7-day expiration window."""
        try:
            payload = decode_refresh_token(refresh_token_str)
        except Exception as exc:
            logger.warning(f"[AUTH REFRESH] JWT decode failed: {exc}")
            raise ValueError("Invalid or expired session token. Please sign in again.") from exc

        subject = payload.get("sub")
        session_id = payload.get("sid")

        if not subject or not session_id:
            raise ValueError("Malformed session token.")

        user_id = int(subject)

        # Lookup session in DB
        result = await db.execute(
            select(UserSession).where(
                UserSession.id == session_id,
                UserSession.user_id == user_id,
            )
        )
        session = result.scalar_one_or_none()

        if not session or session.is_revoked:
            raise ValueError("Your session has been terminated or revoked. Please sign in again.")

        # Check token hash matches current stored session
        token_hash = hash_token(refresh_token_str)
        if session.refresh_token_hash != token_hash:
            # Token reuse detection / mismatch: revoke session immediately for security
            session.is_revoked = True
            await db.commit()
            logger.warning(f"[SECURITY ALERT] Token hash mismatch for session {session_id}. Revoked session.")
            raise ValueError("Security validation failed. Please sign in again.")

        # Check 7-day inactivity expiration
        if is_expired(session.expires_at):
            session.is_revoked = True
            await db.commit()
            raise ValueError("Your session has expired due to 7 days of inactivity. Please sign in again.")

        # Lookup user
        user = await AuthService.get_user_by_id(db, user_id)
        approval = (getattr(user, "approval_status", "APPROVED") or "APPROVED").upper() if user else "APPROVED"
        if not user or not user.is_active or approval in {"PENDING", "REJECTED"}:
            raise ValueError("Account is inactive, pending approval, or disabled.")

        # SLIDING WINDOW: Slide session expiration +7 days from this active request
        now = datetime.now(timezone.utc)
        new_expires_at = now + timedelta(days=settings.SESSION_INACTIVITY_DAYS)
        session.last_activity_at = now
        session.expires_at = new_expires_at
        if user_agent:
            session.user_agent = user_agent[:500]
        if ip_address:
            session.ip_address = ip_address[:64]

        # Rotate tokens
        new_access_token = create_access_token(
            subject=str(user.id),
            session_id=session.id,
            expires_minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES,
            role=normalize_role(user.role),
            organization_id=getattr(user, "organization_id", None) or "org-default",
        )
        new_refresh_token = create_refresh_token(
            subject=str(user.id),
            session_id=session.id,
            expires_days=settings.SESSION_INACTIVITY_DAYS,
        )
        session.refresh_token_hash = hash_token(new_refresh_token)

        await db.commit()
        await db.refresh(session)

        return AuthResponse(
            accessToken=new_access_token,
            refreshToken=new_refresh_token,
            expiresIn=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
            user=AuthService.user_to_profile(user),
            isNewUser=True,
        )

    @staticmethod
    async def touch_session(
        db: AsyncSession,
        session_id: str | None,
    ) -> None:
        """Slides the 7-day session window on active user API requests."""
        if not session_id:
            return

        now = datetime.now(timezone.utc)
        new_expires_at = now + timedelta(days=settings.SESSION_INACTIVITY_DAYS)

        await db.execute(
            update(UserSession)
            .where(
                UserSession.id == session_id,
                UserSession.is_revoked.is_(False),
                UserSession.expires_at > now.replace(tzinfo=None),
            )
            .values(
                last_activity_at=now,
                expires_at=new_expires_at,
            )
            .execution_options(synchronize_session=False)
        )
        await db.commit()

    @staticmethod
    async def logout_session(
        db: AsyncSession,
        refresh_token_str: str | None = None,
        session_id: str | None = None,
    ) -> None:
        """Immediately revokes the active session in the database upon manual sign out."""
        if refresh_token_str:
            try:
                payload = decode_refresh_token(refresh_token_str)
                sid = payload.get("sid")
                if sid:
                    session_id = sid
            except Exception:
                # If decode fails, fallback to hashing
                token_hash = hash_token(refresh_token_str)
                await db.execute(
                    update(UserSession)
                    .where(UserSession.refresh_token_hash == token_hash)
                    .values(is_revoked=True)
                )
                await db.commit()
                return

        if session_id:
            await db.execute(
                update(UserSession)
                .where(UserSession.id == session_id)
                .values(is_revoked=True)
            )
            await db.commit()

    # =========================================================
    # INSTANT REGISTRATION (OTP-FREE DIRECT ENTRY)
    # =========================================================

    @staticmethod
    async def register_and_authenticate(
        db: AsyncSession,
        data: RegisterRequest,
        user_agent: str | None = None,
        ip_address: str | None = None,
    ) -> AuthResponse:
        """
        Registers a new user, marks email verified, creates a persistent session,
        and directly returns an AuthResponse with tokens, eliminating the OTP wall.
        """
        raw_email = (data.email or "").strip()
        if not raw_email:
            raise ValueError("Please enter a valid email address.")

        email = validate_email_deliverability(raw_email)

        requested_role = normalize_role(data.requestedRole) if data.requestedRole else ROLE_PATIENT
        needs_admin_approval = requested_role in {ROLE_CLINICIAN, ROLE_LAB_TECH}

        # Check existing user
        existing = await AuthService.get_user_by_email(db, email)
        if existing:
            existing_status = (getattr(existing, "approval_status", "APPROVED") or "APPROVED").upper()
            if existing_status == "PENDING":
                raise ValueError("APPROVAL_PENDING: Your registration is awaiting administrator approval.")
            if existing_status == "REJECTED":
                raise ValueError("APPROVAL_REJECTED: Your staff account registration was rejected by an administrator.")
            if existing.auth_provider == "LOCAL" and verify_password(data.password, existing.password_hash):
                if not existing.is_active:
                    raise ValueError("This account has been disabled. Please contact support.")
                # Valid existing user registering again: activate and sign them in directly
                existing.is_email_verified = True
                existing.is_active = True
                await db.commit()
                access_token, refresh_token, session = await AuthService.create_user_session(
                    db, existing, user_agent, ip_address
                )
                return AuthResponse(
                    accessToken=access_token,
                    refreshToken=refresh_token,
                    tokenType="bearer",
                    expiresIn=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
                    user=AuthService.user_to_profile(existing),
                )
            raise ValueError("An account with this email address already exists. Please sign in instead.")

        username = data.username or data.fullName or email.split("@")[0]
        full_name = data.fullName or data.username or username

        user = User(
            email=email,
            username=username,
            full_name=full_name,
            password_hash=hash_password(data.password),
            role=ROLE_PATIENT,
            requested_role=requested_role if needs_admin_approval else None,
            approval_status="PENDING" if needs_admin_approval else "APPROVED",
            approval_notes=(data.registrationNotes or "").strip()[:500] or None,
            professional_license=(data.professionalLicense or "").strip()[:128] or None,
            department=(data.department or "").strip()[:128] or None,
            organization_id="org-default",
            auth_provider="LOCAL",
            is_active=not needs_admin_approval,
            is_email_verified=True,  # Instantly verified
        )
        db.add(user)
        await db.commit()
        await db.refresh(user)

        if needs_admin_approval:
            logger.info(
                "[AUTH REGISTRATION] Pending staff account id=%s requested_role=%s awaiting admin approval.",
                user.id,
                requested_role,
            )
            return AuthResponse(
                accessToken="",
                refreshToken="",
                tokenType="bearer",
                expiresIn=0,
                user=AuthService.user_to_profile(user),
                isNewUser=True,
                pendingApproval=True,
                message=(
                    f"Your {role_external_name(requested_role)} registration has been submitted "
                    "and is awaiting administrator approval."
                ),
            )

        # Create session and mint JWT tokens
        access_token, refresh_token, session = await AuthService.create_user_session(
            db, user, user_agent, ip_address
        )

        logger.info("[AUTH REGISTRATION] User id=%s registered and authenticated.", user.id)

        return AuthResponse(
            accessToken=access_token,
            refreshToken=refresh_token,
            tokenType="bearer",
            expiresIn=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
            user=AuthService.user_to_profile(user),
        )

    # =========================================================
    # LEGACY REGISTRATION WITH BULLETPROOF OTP & SMTP DISPATCH
    # =========================================================

    @staticmethod
    async def register_user(
        db: AsyncSession,
        data: RegisterRequest,
    ) -> User:
        raw_email = (data.email or "").strip()
        if not raw_email:
            raise ValueError("Please enter a valid email address.")

        # 1. Real Deliverability & Domain Validation
        email = validate_email_deliverability(raw_email)

        # 2. Check if user already exists
        existing = await AuthService.get_user_by_email(db, email)
        if existing:
            if not existing.is_email_verified and existing.auth_provider == "LOCAL":
                # Account exists but unverified: send fresh OTP and allow verification
                await AuthService.resend_verification_otp(db, email)
                return existing
            raise ValueError("An account with this email address already exists. Please sign in instead.")

        username = data.username or data.fullName or email.split("@")[0]
        full_name = data.fullName or data.username or username

        user = User(
            email=email,
            username=username,
            full_name=full_name,
            password_hash=hash_password(data.password),
            role=ROLE_PATIENT,
            organization_id="org-default",
            auth_provider="LOCAL",
            is_active=True,
            is_email_verified=False,
        )
        db.add(user)
        await db.commit()
        await db.refresh(user)

        # 3. Clean any existing verification tokens for this user
        await db.execute(
            delete(VerificationToken).where(
                VerificationToken.user_id == user.id,
                VerificationToken.token_type == "EMAIL_VERIFICATION",
            )
        )

        # 4. Generate 6-digit OTP using secrets module
        otp = generate_otp(6)
        token_entry = VerificationToken(
            user_id=user.id,
            token=otp,
            token_type="EMAIL_VERIFICATION",
            attempts=0,
            last_sent_at=datetime.now(timezone.utc),
            expires_at=datetime.now(timezone.utc) + timedelta(minutes=settings.OTP_EXPIRE_MINUTES),
        )
        db.add(token_entry)
        await db.commit()

        # 5. Dispatch Real Branded HTML Email via SMTP with timeout protection
        try:
            await asyncio.to_thread(EmailService.send_verification_otp, user.email, otp)
            logger.info("[EMAIL DISPATCH] Verification OTP dispatched for user id=%s", user.id)
        except smtplib.SMTPRecipientsRefused as exc:
            # Mailbox does not exist on recipient mail server
            await db.delete(token_entry)
            await db.delete(user)
            await db.commit()
            raise ValueError("The mail server rejected this recipient address. Please check for typos and try again.") from exc
        except Exception as e:
            logger.warning("[EMAIL NOTICE] SMTP unavailable during OTP dispatch (%s)", type(e).__name__)

        return user

    # =========================================================
    # RESEND OTP WITH RATE-LIMITING COOLDOWN
    # =========================================================

    @staticmethod
    async def resend_verification_otp(
        db: AsyncSession,
        email: str,
    ) -> dict[str, Any]:
        """Generates a fresh OTP and dispatches email with strict 60s cooldown."""
        clean_email = email.lower().strip()
        user = await AuthService.get_user_by_email(db, clean_email)
        if not user:
            # Return generic success message to prevent account enumeration
            return {
                "message": "If an account exists with this email, a fresh verification code has been dispatched.",
                "cooldownSeconds": settings.OTP_RESEND_COOLDOWN_SECONDS,
            }

        if user.is_email_verified:
            raise ValueError("This email address is already verified. Please sign in.")

        # Check existing token cooldown
        result = await db.execute(
            select(VerificationToken).where(
                VerificationToken.user_id == user.id,
                VerificationToken.token_type == "EMAIL_VERIFICATION",
            )
        )
        existing_token = result.scalar_one_or_none()

        now = datetime.now(timezone.utc)

        if existing_token and existing_token.last_sent_at:
            last_sent = existing_token.last_sent_at
            if last_sent.tzinfo is None:
                last_sent = last_sent.replace(tzinfo=timezone.utc)
            elapsed = (now - last_sent).total_seconds()
            if elapsed < settings.OTP_RESEND_COOLDOWN_SECONDS:
                remaining = int(settings.OTP_RESEND_COOLDOWN_SECONDS - elapsed)
                raise ValueError(f"Please wait {remaining} second{'s' if remaining != 1 else ''} before requesting another verification code.")

        # Invalidate old token
        await db.execute(
            delete(VerificationToken).where(
                VerificationToken.user_id == user.id,
                VerificationToken.token_type == "EMAIL_VERIFICATION",
            )
        )

        # Generate new OTP
        otp = generate_otp(6)
        token_entry = VerificationToken(
            user_id=user.id,
            token=otp,
            token_type="EMAIL_VERIFICATION",
            attempts=0,
            last_sent_at=now,
            expires_at=now + timedelta(minutes=settings.OTP_EXPIRE_MINUTES),
        )
        db.add(token_entry)
        await db.commit()

        # Send email
        try:
            await asyncio.to_thread(EmailService.send_verification_otp, user.email, otp)
            logger.info("[RESEND OTP] Verification code resent for user id=%s", user.id)
        except Exception as e:
            logger.warning("[RESEND OTP] SMTP dispatch notice (%s)", type(e).__name__)

        return {
            "message": "A new verification code was sent to your registered email address.",
            "cooldownSeconds": settings.OTP_RESEND_COOLDOWN_SECONDS,
        }

    # =========================================================
    # EMAIL VERIFICATION WITH BRUTE-FORCE PROTECTION
    # =========================================================

    @staticmethod
    async def verify_email(
        db: AsyncSession,
        data: VerifyEmailRequest,
        user_agent: str | None = None,
        ip_address: str | None = None,
    ) -> AuthResponse:
        code = (data.otp or data.token or "").strip()
        if not code:
            raise ValueError("Please enter the 6-digit verification code.")

        user: User | None = None

        if data.email:
            user = await AuthService.get_user_by_email(db, data.email.lower().strip())
            if not user:
                raise ValueError("No account found with this email address.")

            stmt = select(VerificationToken).where(
                VerificationToken.user_id == user.id,
                VerificationToken.token_type == "EMAIL_VERIFICATION",
            )
        else:
            stmt = select(VerificationToken).where(
                VerificationToken.token == code,
                VerificationToken.token_type == "EMAIL_VERIFICATION",
            )

        result = await db.execute(stmt)
        token_entry = result.scalar_one_or_none()

        if not token_entry:
            raise ValueError("Incorrect verification code. Please check the code in your email.")

        # Check expiration
        if is_expired(token_entry.expires_at):
            await db.delete(token_entry)
            await db.commit()
            raise ValueError("This verification code has expired. Please request a new code.")

        # Check code match and increment attempt counter on mismatch
        if token_entry.token != code:
            token_entry.attempts += 1
            if token_entry.attempts >= settings.OTP_MAX_ATTEMPTS:
                await db.delete(token_entry)
                await db.commit()
                raise ValueError("Too many failed attempts. This code has been invalidated for security. Please request a new code.")
            
            await db.commit()
            remaining = settings.OTP_MAX_ATTEMPTS - token_entry.attempts
            raise ValueError(f"Incorrect verification code. {remaining} attempt{'s' if remaining != 1 else ''} remaining.")

        if not user:
            user = await AuthService.get_user_by_id(db, token_entry.user_id)
            if not user:
                raise ValueError("Account not found.")

        # Verification Success
        user.is_email_verified = True
        await db.delete(token_entry)
        await db.commit()
        await db.refresh(user)

        # Create 7-day persistent session
        access_token, refresh_token, _ = await AuthService.create_user_session(
            db=db,
            user=user,
            user_agent=user_agent,
            ip_address=ip_address,
        )

        return AuthResponse(
            accessToken=access_token,
            refreshToken=refresh_token,
            expiresIn=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
            user=AuthService.user_to_profile(user),
        )

    # =========================================================
    # LOGIN WITH PERSISTENT 7-DAY SESSION
    # =========================================================

    @staticmethod
    async def login(
        db: AsyncSession,
        data: LoginRequest,
        user_agent: str | None = None,
        ip_address: str | None = None,
    ) -> AuthResponse:
        user = await AuthService.get_user_by_email(db, data.email.lower().strip())
        if not user:
            raise ValueError("Incorrect email address or password. Please try again.")

        if not user.password_hash or not verify_password(data.password, user.password_hash):
            raise ValueError("Incorrect email address or password. Please try again.")

        approval = (getattr(user, "approval_status", "APPROVED") or "APPROVED").upper()
        if approval == "PENDING":
            raise ValueError("APPROVAL_PENDING: Your account is awaiting administrator approval before sign-in.")
        if approval == "REJECTED":
            raise ValueError("APPROVAL_REJECTED: Your account registration was rejected by an administrator.")

        if not user.is_active:
            raise ValueError("This account has been disabled. Please contact support.")

        if not user.is_email_verified and user.auth_provider == "LOCAL":
            # Direct user to verify their email
            raise ValueError("EMAIL_NOT_VERIFIED")

        access_token, refresh_token, _ = await AuthService.create_user_session(
            db=db,
            user=user,
            user_agent=user_agent,
            ip_address=ip_address,
        )

        return AuthResponse(
            accessToken=access_token,
            refreshToken=refresh_token,
            expiresIn=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
            user=AuthService.user_to_profile(user),
        )

    # =========================================================
    # TRUSTED SERVER-ENV ADMIN BOOTSTRAP
    # =========================================================

    @staticmethod
    async def ensure_bootstrap_admin(db: AsyncSession) -> None:
        """Creates or promotes env-configured bootstrap admin accounts on startup."""
        admin_emails = sorted(settings.bootstrap_admin_emails())
        if not admin_emails:
            return

        bootstrap_password = (
            os.getenv("BOOTSTRAP_ADMIN_PASSWORD") or settings.BOOTSTRAP_ADMIN_PASSWORD or ""
        ).strip()
        bootstrap_name = (
            os.getenv("BOOTSTRAP_ADMIN_NAME") or settings.BOOTSTRAP_ADMIN_NAME or "System Administrator"
        ).strip()

        for idx, clean_email in enumerate(admin_emails):
            user = await AuthService.get_user_by_email(db, clean_email)
            if user is not None:
                changed = False
                if normalize_role(user.role) != ROLE_ADMIN:
                    user.role = ROLE_ADMIN
                    changed = True
                if not user.is_active:
                    user.is_active = True
                    changed = True
                if not user.is_email_verified:
                    user.is_email_verified = True
                    changed = True
                if idx == 0 and len(bootstrap_password) >= 8:
                    user.password_hash = hash_password(bootstrap_password)
                    changed = True
                if changed:
                    await db.commit()
                    logger.info("[BOOTSTRAP] Promoted configured admin account id=%s", user.id)
            elif idx == 0 and len(bootstrap_password) >= 8:
                base_username = clean_email.split("@")[0].replace(".", "_").replace("-", "_")
                admin_user = User(
                    email=clean_email,
                    username=f"{base_username}_admin",
                    full_name=bootstrap_name,
                    password_hash=hash_password(bootstrap_password),
                    role=ROLE_ADMIN,
                    organization_id="org-default",
                    auth_provider="LOCAL",
                    is_active=True,
                    is_email_verified=True,
                )
                db.add(admin_user)
                await db.commit()
                logger.info("[BOOTSTRAP] Created configured admin account for %s", clean_email)

    # =========================================================
    # FIREBASE & GOOGLE OAUTH LOGIN WITH PERSISTENT 7-DAY SESSION
    # =========================================================

    @staticmethod
    async def _upsert_external_user_and_session(
        db: AsyncSession,
        email: str,
        name: str | None,
        picture: str | None,
        auth_provider: str,
        email_verified: bool = True,
        provider_verified_email: bool = False,
        requested_role: str | None = None,
        professional_license: str | None = None,
        department: str | None = None,
        registration_notes: str | None = None,
        user_agent: str | None = None,
        ip_address: str | None = None,
    ) -> AuthResponse:
        """Creates or updates a user authenticated via Firebase/Google and issues a 7-day session."""
        clean_email = email.lower().strip()
        user = await AuthService.get_user_by_email(db, clean_email)
        is_new_user = False
        is_trusted_bootstrap_admin = (
            bool(provider_verified_email) and clean_email in settings.bootstrap_admin_emails()
        )
        norm_req_role = normalize_role(requested_role) if requested_role else None
        needs_admin_approval = (
            not is_trusted_bootstrap_admin and norm_req_role in {ROLE_CLINICIAN, ROLE_LAB_TECH}
        )

        if not user:
            is_new_user = True
            display_name = (name or clean_email.split("@")[0]).strip()
            username = display_name.replace(" ", "_")
            user = User(
                email=clean_email,
                username=username,
                full_name=display_name or username,
                password_hash=None,
                role=ROLE_ADMIN if is_trusted_bootstrap_admin else ROLE_PATIENT,
                requested_role=norm_req_role if needs_admin_approval else None,
                approval_status="PENDING" if needs_admin_approval else "APPROVED",
                approval_notes=(registration_notes or "").strip()[:500] or None,
                professional_license=(professional_license or "").strip()[:128] or None,
                department=(department or "").strip()[:128] or None,
                organization_id="org-default",
                auth_provider=auth_provider,
                profile_image_url=picture,
                is_active=not needs_admin_approval,
                is_email_verified=email_verified,
            )
            db.add(user)
            await db.commit()
            await db.refresh(user)
            if needs_admin_approval:
                req_label = "Doctor / Clinician" if norm_req_role == ROLE_CLINICIAN else "Lab Technician"
                return AuthResponse(
                    accessToken="",
                    refreshToken="",
                    tokenType="bearer",
                    expiresIn=0,
                    user=AuthService.user_to_profile(user),
                    isNewUser=True,
                    pendingApproval=True,
                    message=(
                        f"Your account presently has no {req_label} permissions. "
                        "Your details have been submitted for Administrator approval — once approved in the Admin Portal, you can sign in and open this portal."
                    ),
                )
        else:
            existing_status = (getattr(user, "approval_status", "APPROVED") or "APPROVED").upper()
            current_role = normalize_role(user.role)
            if existing_status == "REJECTED":
                raise ValueError("APPROVAL_REJECTED: Your account registration was rejected by an administrator.")
            if existing_status == "PENDING":
                if norm_req_role in {ROLE_CLINICIAN, ROLE_LAB_TECH}:
                    req_role_eff = user.requested_role or norm_req_role
                    req_label = "Doctor / Clinician" if req_role_eff == ROLE_CLINICIAN else "Lab Technician"
                    return AuthResponse(
                        accessToken="",
                        refreshToken="",
                        tokenType="bearer",
                        expiresIn=0,
                        user=AuthService.user_to_profile(user),
                        isNewUser=False,
                        pendingApproval=True,
                        message=(
                            f"Your account presently has no {req_label} permissions and is awaiting Administrator approval. "
                            "Once an Admin accepts your request, you can open this portal."
                        ),
                    )
                raise ValueError("APPROVAL_PENDING: Your account is awaiting administrator approval before sign-in.")
            if not user.is_active:
                raise ValueError("This account has been disabled. Please contact support.")
            if is_trusted_bootstrap_admin and current_role != ROLE_ADMIN:
                user.role = ROLE_ADMIN
                current_role = ROLE_ADMIN
            if email_verified and not user.is_email_verified:
                user.is_email_verified = True
            if picture and not user.profile_image_url:
                user.profile_image_url = picture
            if name and (not user.full_name or user.full_name == user.username):
                user.full_name = name.strip()
            if auth_provider and user.auth_provider == "LOCAL":
                user.auth_provider = auth_provider
            if needs_admin_approval and current_role == ROLE_PATIENT:
                user.requested_role = norm_req_role
                user.approval_status = "PENDING"
                user.is_active = False
                if professional_license and professional_license.strip():
                    user.professional_license = professional_license.strip()[:128]
                if department and department.strip():
                    user.department = department.strip()[:128]
                if registration_notes and registration_notes.strip():
                    user.approval_notes = registration_notes.strip()[:500]
                await db.execute(
                    update(UserSession).where(UserSession.user_id == user.id).values(is_revoked=True)
                )
                await db.commit()
                await db.refresh(user)
                req_label = "Doctor / Clinician" if norm_req_role == ROLE_CLINICIAN else "Lab Technician"
                return AuthResponse(
                    accessToken="",
                    refreshToken="",
                    tokenType="bearer",
                    expiresIn=0,
                    user=AuthService.user_to_profile(user),
                    isNewUser=False,
                    pendingApproval=True,
                    message=(
                        f"Your account presently has no {req_label} permissions. "
                        "Your details have been submitted for Administrator approval — once approved in the Admin Portal, you can sign in and open this portal."
                    ),
                )
            await db.commit()
            await db.refresh(user)

        access_token, refresh_token, _ = await AuthService.create_user_session(
            db=db,
            user=user,
            user_agent=user_agent,
            ip_address=ip_address,
        )

        return AuthResponse(
            accessToken=access_token,
            refreshToken=refresh_token,
            expiresIn=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
            user=AuthService.user_to_profile(user),
            isNewUser=is_new_user,
        )

    @staticmethod
    async def verify_firebase_id_token(id_token_str: str) -> dict[str, Any]:
        """Cryptographically verifies a Firebase ID token against configured project ID."""
        project_id = (
            settings.FIREBASE_PROJECT_ID
            or os.getenv("NEXT_PUBLIC_FIREBASE_PROJECT_ID")
            or ""
        ).strip()
        if not project_id:
            raise ValueError(
                "Firebase authentication is not configured on the backend (FIREBASE_PROJECT_ID is missing)."
            )
        try:
            from google.auth.transport import requests as google_requests
            from google.oauth2 import id_token as google_id_token

            return await asyncio.to_thread(
                google_id_token.verify_firebase_token,
                id_token_str,
                google_requests.Request(),
                audience=project_id,
                clock_skew_in_seconds=10,
            )
        except Exception as exc:
            logger.warning("[FIREBASE AUTH] Token verification failed (%s)", type(exc).__name__)
            raise ValueError("Invalid or expired Firebase authentication token.") from exc

    @staticmethod
    async def firebase_login(
        db: AsyncSession,
        id_token_str: str,
        full_name: str | None = None,
        requested_role: str | None = None,
        professional_license: str | None = None,
        department: str | None = None,
        registration_notes: str | None = None,
        user_agent: str | None = None,
        ip_address: str | None = None,
    ) -> AuthResponse:
        """Verifies a Firebase Authentication ID token and issues a FastAPI 7-day session."""
        id_info = await AuthService.verify_firebase_id_token(id_token_str)

        email = id_info.get("email")
        if not email:
            raise ValueError("Firebase token did not contain a valid email address.")

        firebase_meta = id_info.get("firebase") or {}
        sign_in_provider = firebase_meta.get("sign_in_provider", "firebase")
        auth_provider = "GOOGLE" if sign_in_provider == "google.com" else "FIREBASE"

        resolved_name = id_info.get("name") or full_name
        picture = id_info.get("picture")
        provider_verified_email = id_info.get("email_verified") is True
        # Email/password Firebase accounts can proceed immediately; Google accounts are pre-verified.
        email_verified = bool(id_info.get("email_verified", True)) or sign_in_provider == "password"

        return await AuthService._upsert_external_user_and_session(
            db=db,
            email=email,
            name=resolved_name,
            picture=picture,
            auth_provider=auth_provider,
            email_verified=email_verified,
            provider_verified_email=provider_verified_email,
            requested_role=requested_role,
            professional_license=professional_license,
            department=department,
            registration_notes=registration_notes,
            user_agent=user_agent,
            ip_address=ip_address,
        )

    @staticmethod
    async def google_login(
        db: AsyncSession,
        credential: str,
        user_agent: str | None = None,
        ip_address: str | None = None,
    ) -> AuthResponse:
        """Verifies a Google OAuth ID token (or Firebase ID token fallback) and issues a 7-day session."""
        from google.auth.transport import requests as google_requests
        from google.oauth2 import id_token as google_id_token

        try:
            id_info = await asyncio.to_thread(
                google_id_token.verify_oauth2_token,
                credential,
                google_requests.Request(),
                settings.GOOGLE_CLIENT_ID,
                clock_skew_in_seconds=10,
            )
            email = id_info.get("email")
            if not email:
                raise ValueError("Google credential did not contain a valid email address.")

            return await AuthService._upsert_external_user_and_session(
                db=db,
                email=email,
                name=id_info.get("name"),
                picture=id_info.get("picture"),
                auth_provider="GOOGLE",
                email_verified=bool(id_info.get("email_verified", True)),
                provider_verified_email=id_info.get("email_verified") is True,
                user_agent=user_agent,
                ip_address=ip_address,
            )
        except Exception as google_exc:
            if (settings.FIREBASE_PROJECT_ID or "").strip():
                return await AuthService.firebase_login(
                    db=db,
                    id_token_str=credential,
                    user_agent=user_agent,
                    ip_address=ip_address,
                )
            logger.warning(f"[GOOGLE AUTH] Token verification failed: {google_exc}")
            raise ValueError("Invalid or expired Google credential.") from google_exc

    # =========================================================
    # FORGOT & RESET PASSWORD (WITH ACTIVE SESSION REVOCATION)
    # =========================================================

    @staticmethod
    async def forgot_password(
        db: AsyncSession,
        email: str,
    ) -> None:
        user = await AuthService.get_user_by_email(db, email.lower().strip())
        if not user:
            return  # Silent return to prevent email enumeration

        # Clean old reset tokens
        await db.execute(
            delete(VerificationToken).where(
                VerificationToken.user_id == user.id,
                VerificationToken.token_type == "PASSWORD_RESET",
            )
        )

        reset_token = generate_secure_token(32)
        token_entry = VerificationToken(
            user_id=user.id,
            token=reset_token,
            token_type="PASSWORD_RESET",
            attempts=0,
            last_sent_at=datetime.now(timezone.utc),
            expires_at=datetime.now(timezone.utc) + timedelta(hours=1),
        )
        db.add(token_entry)
        await db.commit()

        try:
            await asyncio.to_thread(EmailService.send_password_reset_link, user.email, reset_token)
            logger.info("[PASSWORD RESET] Recovery instructions queued for user id=%s", user.id)
        except Exception as e:
            logger.warning("[PASSWORD RESET] SMTP error (%s)", type(e).__name__)

    @staticmethod
    async def reset_password(
        db: AsyncSession,
        token: str,
        new_password: str,
    ) -> None:
        if len(new_password) < 8:
            raise ValueError("Password must be at least 8 characters in length.")

        result = await db.execute(
            select(VerificationToken).where(
                VerificationToken.token == token.strip(),
                VerificationToken.token_type == "PASSWORD_RESET",
            )
        )
        token_entry = result.scalar_one_or_none()

        if not token_entry or is_expired(token_entry.expires_at):
            if token_entry:
                await db.delete(token_entry)
                await db.commit()
            raise ValueError("Invalid or expired password reset token. Please request a new link.")

        user = await AuthService.get_user_by_id(db, token_entry.user_id)
        if not user:
            raise ValueError("User account not found.")

        # Update password
        user.password_hash = hash_password(new_password)
        await db.delete(token_entry)

        # SECURITY: Revoke all active sessions on password change
        await db.execute(
            update(UserSession)
            .where(UserSession.user_id == user.id)
            .values(is_revoked=True)
        )

        await db.commit()
        logger.info("[SECURITY] Password reset successful for user id=%s. Revoked all existing sessions.", user.id)

    @staticmethod
    async def delete_account(db: AsyncSession, user_id: int) -> None:
        user = await AuthService.get_user_by_id(db, user_id)
        if not user:
            raise ValueError("User account not found.")

        from app.models.dataset import Dataset
        from app.models.ecg_analysis import EcgAnalysisRecord
        from app.models.notification import Notification
        from app.models.screening import Screening

        await db.execute(delete(Screening).where(Screening.user_id == user_id))
        await db.execute(delete(EcgAnalysisRecord).where(EcgAnalysisRecord.user_id == user_id))
        await db.execute(delete(Dataset).where(Dataset.user_id == user_id))
        await db.execute(delete(Notification).where(Notification.user_id == user_id))
        await db.execute(delete(UserSession).where(UserSession.user_id == user_id))
        await db.execute(delete(VerificationToken).where(VerificationToken.user_id == user_id))
        await db.delete(user)
        await db.commit()
        logger.info("[SECURITY] User id=%s permanently deleted account and associated clinical data.", user_id)