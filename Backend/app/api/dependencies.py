from typing import Callable
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.rbac import Role, has_permissions, normalize_role
from app.core.security import decode_access_token
from app.models.user import User
from app.services.audit_service import record_audit_event
from app.services.auth_service import AuthService

security = HTTPBearer(auto_error=False)


async def get_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(security),
    db: AsyncSession = Depends(get_db),
) -> User:
    token = None

    if credentials:
        token = credentials.credentials
    else:
        token = request.cookies.get("access_token")

    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )

    try:
        payload = decode_access_token(token)
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired access token",
            headers={"WWW-Authenticate": "Bearer"},
        )

    subject = payload.get("sub")
    if not subject:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid access token subject",
            headers={"WWW-Authenticate": "Bearer"},
        )

    try:
        user_id = int(subject)
    except (TypeError, ValueError):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid token subject",
            headers={"WWW-Authenticate": "Bearer"},
        )

    user = await AuthService.get_user_by_id(db, user_id)
    if user is None or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User not found or account is deactivated",
            headers={"WWW-Authenticate": "Bearer"},
        )

    # Slide session window for active API requests
    session_id = payload.get("sid")
    if session_id:
        try:
            await AuthService.touch_session(db, session_id)
        except Exception:
            pass

    return user


def require_roles(*allowed_roles: Role) -> Callable:
    """Dependency enforcing explicit backend role membership from the verified DB User."""

    async def _role_checker(
        request: Request,
        current_user: User = Depends(get_current_user),
        db: AsyncSession = Depends(get_db),
    ) -> User:
        user_role = normalize_role(current_user.role)
        if user_role not in allowed_roles:
            await record_audit_event(
                db,
                event_type="authz.denied",
                actor=current_user,
                resource_type="endpoint",
                resource_id=request.url.path,
                outcome="denied",
                status_code=status.HTTP_403_FORBIDDEN,
                request=request,
                detail_summary=f"Role {user_role.value} lacks required role",
            )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Insufficient role permissions for this operation.",
            )
        return current_user

    return _role_checker


def require_permissions(*required_perms: str) -> Callable:
    """Dependency enforcing granular RBAC permission checks on API routes."""

    async def _perm_checker(
        request: Request,
        current_user: User = Depends(get_current_user),
        db: AsyncSession = Depends(get_db),
    ) -> User:
        if not has_permissions(current_user.role, required_perms):
            user_role = normalize_role(current_user.role)
            await record_audit_event(
                db,
                event_type="authz.denied",
                actor=current_user,
                resource_type="endpoint",
                resource_id=request.url.path,
                outcome="denied",
                status_code=status.HTTP_403_FORBIDDEN,
                request=request,
                detail_summary=f"Role {user_role.value} denied permissions={','.join(required_perms)}",
            )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied: your account role is not authorized for this resource.",
            )
        return current_user

    return _perm_checker
