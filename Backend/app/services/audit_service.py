"""Privacy-conscious audit logging service for sensitive reads, exports, and admin actions."""

from __future__ import annotations

import logging
import re
from typing import Optional

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.rbac import normalize_role
from app.models.audit_log import AuditLog
from app.models.user import User

logger = logging.getLogger("quresight.audit")

_REDACT_PATTERNS = (
    re.compile(r"Bearer\s+[A-Za-z0-9\-_\.]+", re.IGNORECASE),
    re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"),
)


def _sanitize_summary(text: Optional[str]) -> Optional[str]:
    if not text:
        return None
    cleaned = str(text)
    for pat in _REDACT_PATTERNS:
        cleaned = pat.sub("[REDACTED]", cleaned)
    return cleaned[:240]


async def record_audit_event(
    db: AsyncSession,
    *,
    event_type: str,
    actor: Optional[User],
    resource_type: str,
    resource_id: Optional[str] = None,
    outcome: str = "allowed",
    status_code: int = 200,
    request: Optional[Request] = None,
    detail_summary: Optional[str] = None,
    commit: bool = True,
) -> AuditLog:
    """
    Persists a privacy-safe audit record.
    By contract, callers must NEVER pass raw ECG signals, lab values, tokens, or PII names.
    """
    actor_id = actor.id if actor else None
    actor_role = normalize_role(actor.role).value if actor else "ANONYMOUS"
    org_id = getattr(actor, "organization_id", None) if actor else None
    ip_addr = request.client.host[:64] if (request and request.client and request.client.host) else None
    safe_res_id = str(resource_id)[:120] if resource_id is not None else None
    safe_summary = _sanitize_summary(detail_summary)

    entry = AuditLog(
        event_type=str(event_type)[:64],
        actor_user_id=actor_id,
        actor_role=actor_role,
        organization_id=org_id,
        resource_type=str(resource_type)[:64],
        resource_id=safe_res_id,
        outcome=str(outcome)[:24],
        status_code=int(status_code),
        ip_address=ip_addr,
        detail_summary=safe_summary,
    )
    db.add(entry)
    if commit:
        try:
            await db.commit()
        except Exception as exc:
            await db.rollback()
            logger.warning("Failed to persist audit event (%s): %s", event_type, exc)
    else:
        await db.flush()
    return entry
