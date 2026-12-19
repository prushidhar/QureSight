from fastapi import APIRouter, Depends, HTTPException, Request, Response, status

from app.api.dependencies import enforce_user_rate_limit, get_current_user
from app.core.config import settings
from app.core.security import normalize_role
from app.models.user import User

router = APIRouter(
    prefix="/security",
    tags=["Security Verification"],
)


@router.get("/demo-rate-limit-probe")
async def demo_rate_limit_probe(
    request: Request,
    response: Response,
    current_user: User = Depends(get_current_user),
):
    """
    Non-mutating development/demo endpoint for demonstrating HTTP 429 + Retry-After
    and audit-trail recording without weakening any production endpoint limits.
    """
    if not settings.demo_probe_enabled:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Demo rate-limit probe is disabled in production.",
        )

    rl_headers = await enforce_user_rate_limit(
        request,
        current_user,
        bucket_name="demo_rate_limit_probe",
        limit=settings.RATE_LIMIT_DEMO_PROBE_PER_MIN,
        window_seconds=60,
    )
    for k, v in rl_headers.items():
        response.headers[k] = v

    return {
        "status": "allowed",
        "actorRole": normalize_role(current_user.role),
        "limitPerMinute": settings.RATE_LIMIT_DEMO_PROBE_PER_MIN,
        "remaining": int(rl_headers.get("X-RateLimit-Remaining", "0")),
        "message": "Non-mutating rate-limit probe succeeded. Repeat rapidly to observe HTTP 429 + Retry-After.",
    }
