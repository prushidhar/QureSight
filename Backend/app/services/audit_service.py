import logging
import re
from datetime import datetime, timezone
from typing import Any, Optional

from fastapi import Request
from sqlalchemy import and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import database as db_core
from app.core.request_context import get_request_id, sanitize_opaque_id
from app.core.security import (
    ROLE_ADMIN,
    ROLE_CLINICIAN,
    ROLE_LAB_TECH,
    ROLE_PATIENT,
    normalize_role,
)
from app.models.audit_log import AuditLog

audit_logger = logging.getLogger("quresight.audit")

VALID_OUTCOMES = frozenset({"SUCCESS", "DENIED", "FAILED"})


def _normalize_actor_role(raw_role: str | None, actor_user_id: int | None) -> str:
    if actor_user_id is None and not raw_role:
        return "ANONYMOUS"
    cleaned = (raw_role or "").strip().upper()
    if cleaned in {"ANONYMOUS", "SYSTEM"}:
        return cleaned
    return normalize_role(cleaned) if cleaned else ROLE_CLINICIAN


class AuditService:
    """Append-only audit trail writer and read-only query service (no updates or deletes)."""

    @staticmethod
    def build_entry(
        *,
        action: str,
        resource_type: str,
        outcome: str,
        http_status: int,
        actor_user_id: int | None = None,
        actor_role: str | None = None,
        resource_id: str | int | None = None,
        request_id: str | None = None,
        detail_code: str | None = None,
    ) -> AuditLog:
        normalized_outcome = (outcome or "FAILED").strip().upper()
        if normalized_outcome not in VALID_OUTCOMES:
            normalized_outcome = "FAILED"

        safe_role = _normalize_actor_role(actor_role, actor_user_id)
        safe_req_id = sanitize_opaque_id(request_id or get_request_id(), max_len=64) or get_request_id()
        safe_resource_id = sanitize_opaque_id(resource_id, max_len=128)
        safe_detail = sanitize_opaque_id(detail_code, max_len=128)

        return AuditLog(
            created_at=datetime.now(timezone.utc),
            request_id=safe_req_id,
            actor_user_id=actor_user_id,
            actor_role=safe_role,
            action=sanitize_opaque_id(action, max_len=64) or "UNKNOWN",
            resource_type=sanitize_opaque_id(resource_type, max_len=64) or "unknown",
            resource_id=safe_resource_id,
            outcome=normalized_outcome,
            http_status=int(http_status),
            detail_code=safe_detail,
        )

    @staticmethod
    def record_in_transaction(
        db: AsyncSession,
        *,
        action: str,
        resource_type: str,
        outcome: str,
        http_status: int,
        actor_user_id: int | None = None,
        actor_role: str | None = None,
        resource_id: str | int | None = None,
        request_id: str | None = None,
        detail_code: str | None = None,
    ) -> AuditLog:
        """Queues an append-only AuditLog entry inside the caller's transaction."""
        entry = AuditService.build_entry(
            action=action,
            resource_type=resource_type,
            outcome=outcome,
            http_status=http_status,
            actor_user_id=actor_user_id,
            actor_role=actor_role,
            resource_id=resource_id,
            request_id=request_id,
            detail_code=detail_code,
        )
        db.add(entry)
        return entry

    @staticmethod
    async def record_standalone(
        *,
        action: str,
        resource_type: str,
        outcome: str,
        http_status: int,
        actor_user_id: int | None = None,
        actor_role: str | None = None,
        resource_id: str | int | None = None,
        request_id: str | None = None,
        detail_code: str | None = None,
    ) -> None:
        """Persists an audit event in an isolated transaction so denied/failed calls cannot roll back."""
        try:
            await db_core.ensure_db_initialized()
            async with db_core.AsyncSessionLocal() as session:
                entry = AuditService.build_entry(
                    action=action,
                    resource_type=resource_type,
                    outcome=outcome,
                    http_status=http_status,
                    actor_user_id=actor_user_id,
                    actor_role=actor_role,
                    resource_id=resource_id,
                    request_id=request_id,
                    detail_code=detail_code,
                )
                session.add(entry)
                await session.commit()
        except Exception as exc:
            audit_logger.warning("Audit event persistence skipped (%s)", type(exc).__name__)

    @staticmethod
    async def list_logs(
        db: AsyncSession,
        *,
        limit: int = 50,
        offset: int = 0,
        action: str | None = None,
        outcome: str | None = None,
        actor_role: str | None = None,
        resource_type: str | None = None,
        actor_user_id: int | None = None,
        request_id: str | None = None,
        date_from: datetime | None = None,
        date_to: datetime | None = None,
    ) -> tuple[list[AuditLog], int]:
        conditions: list[Any] = []
        if action and action.strip():
            cleaned_action = re.sub(r"[\s-]+", "_", action.strip().upper())
            conditions.append(AuditLog.action.ilike(f"%{cleaned_action}%"))
        if outcome and outcome.strip():
            conditions.append(AuditLog.outcome == outcome.strip().upper())
        if actor_role and actor_role.strip():
            raw_role = actor_role.strip().upper()
            if raw_role in {"ANONYMOUS", "SYSTEM"}:
                conditions.append(AuditLog.actor_role == raw_role)
            else:
                role_filter = normalize_role(raw_role)
                conditions.append(AuditLog.actor_role == role_filter)
        if resource_type and resource_type.strip():
            cleaned_resource = resource_type.strip().lower().replace(" ", "_")
            conditions.append(AuditLog.resource_type.ilike(f"%{cleaned_resource}%"))
        if actor_user_id is not None:
            conditions.append(AuditLog.actor_user_id == actor_user_id)
        if request_id and request_id.strip():
            conditions.append(AuditLog.request_id == request_id.strip())
        if date_from is not None:
            conditions.append(AuditLog.created_at >= date_from)
        if date_to is not None:
            conditions.append(AuditLog.created_at <= date_to)

        where_clause = and_(*conditions) if conditions else None

        count_stmt = select(func.count(AuditLog.id))
        if where_clause is not None:
            count_stmt = count_stmt.where(where_clause)
        total = int((await db.execute(count_stmt)).scalar_one() or 0)

        data_stmt = select(AuditLog)
        if where_clause is not None:
            data_stmt = data_stmt.where(where_clause)
        data_stmt = (
            data_stmt.order_by(AuditLog.created_at.desc())
            .offset(offset)
            .limit(limit)
        )
        rows = list((await db.execute(data_stmt)).scalars().all())
        if offset == 0 and len(rows) > total:
            total = len(rows)
        return rows, total


async def record_audit_event(
    db: AsyncSession,
    *,
    event_type: str,
    actor: Optional[Any],
    resource_type: str,
    resource_id: Optional[str] = None,
    outcome: str = "SUCCESS",
    status_code: int = 200,
    request: Optional[Request] = None,
    detail_summary: Optional[str] = None,
    commit: bool = True,
) -> AuditLog:
    """Compatibility wrapper writing R3 ECG/module events into the append-only R4 AuditService."""
    mapped_outcome = outcome.strip().upper()
    if mapped_outcome == "ALLOWED":
        mapped_outcome = "SUCCESS"
    elif mapped_outcome not in VALID_OUTCOMES:
        mapped_outcome = "FAILED"

    actor_id = getattr(actor, "id", None) if actor else None
    actor_role = normalize_role(getattr(actor, "role", None)) if actor else "ANONYMOUS"
    action = event_type.replace(".", "_").upper()
    entry = AuditService.record_in_transaction(
        db,
        action=action,
        resource_type=resource_type.lower(),
        resource_id=resource_id,
        outcome=mapped_outcome,
        http_status=int(status_code),
        actor_user_id=actor_id,
        actor_role=actor_role,
        request_id=get_request_id(),
        detail_code=detail_summary,
    )
    if commit:
        try:
            await db.commit()
        except Exception as exc:
            await db.rollback()
            audit_logger.warning("Audit event persistence skipped (%s)", type(exc).__name__)
    else:
        await db.flush()
    return entry
