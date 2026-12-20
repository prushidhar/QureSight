import logging
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import database as db_core
from app.core.request_context import get_request_id, sanitize_opaque_id
from app.models.admin_activity_log import AdminActivityLog

activity_logger = logging.getLogger("quresight.admin_activity")

VALID_OUTCOMES = frozenset({"SUCCESS", "DENIED", "FAILED"})


class AdminActivityService:
    """Append-only, read-only service for persistent administrator governance activity logs."""

    @staticmethod
    def build_entry(
        *,
        admin_user_id: int | None,
        admin_email: str,
        action: str,
        outcome: str = "SUCCESS",
        target_user_id: int | None = None,
        affected_account: str | None = None,
        details: str | None = None,
        request_id: str | None = None,
    ) -> AdminActivityLog:
        normalized_outcome = (outcome or "SUCCESS").strip().upper()
        if normalized_outcome not in VALID_OUTCOMES:
            normalized_outcome = "FAILED"
        safe_action = sanitize_opaque_id(action, max_len=64) or "ADMIN_ACTION"
        safe_req_id = sanitize_opaque_id(request_id or get_request_id(), max_len=64) or get_request_id()
        clean_admin_email = (admin_email or "admin@quresight.org").strip().lower()[:255]
        clean_target = (affected_account or "").strip()[:255] or None
        clean_details = (details or "").strip()[:500] or None

        return AdminActivityLog(
            created_at=datetime.now(timezone.utc),
            admin_user_id=admin_user_id,
            admin_email=clean_admin_email,
            action=safe_action,
            target_user_id=target_user_id,
            affected_account=clean_target,
            outcome=normalized_outcome,
            details=clean_details,
            request_id=safe_req_id,
        )

    @staticmethod
    def record_in_transaction(
        db: AsyncSession,
        *,
        admin_user_id: int | None,
        admin_email: str,
        action: str,
        outcome: str = "SUCCESS",
        target_user_id: int | None = None,
        affected_account: str | None = None,
        details: str | None = None,
        request_id: str | None = None,
    ) -> AdminActivityLog:
        entry = AdminActivityService.build_entry(
            admin_user_id=admin_user_id,
            admin_email=admin_email,
            action=action,
            outcome=outcome,
            target_user_id=target_user_id,
            affected_account=affected_account,
            details=details,
            request_id=request_id,
        )
        db.add(entry)
        return entry

    @staticmethod
    async def record_standalone(
        *,
        admin_user_id: int | None,
        admin_email: str,
        action: str,
        outcome: str = "SUCCESS",
        target_user_id: int | None = None,
        affected_account: str | None = None,
        details: str | None = None,
        request_id: str | None = None,
    ) -> None:
        try:
            await db_core.ensure_db_initialized()
            async with db_core.AsyncSessionLocal() as session:
                entry = AdminActivityService.build_entry(
                    admin_user_id=admin_user_id,
                    admin_email=admin_email,
                    action=action,
                    outcome=outcome,
                    target_user_id=target_user_id,
                    affected_account=affected_account,
                    details=details,
                    request_id=request_id,
                )
                session.add(entry)
                await session.commit()
        except Exception as exc:
            activity_logger.warning("Admin activity persistence skipped (%s)", type(exc).__name__)

    @staticmethod
    async def list_logs(
        db: AsyncSession,
        *,
        limit: int = 50,
        offset: int = 0,
        admin_email: str | None = None,
        action: str | None = None,
        outcome: str | None = None,
        date_from: datetime | None = None,
        date_to: datetime | None = None,
        search: str | None = None,
    ) -> tuple[list[AdminActivityLog], int, list[str]]:
        conditions: list[Any] = []
        if admin_email and admin_email.strip():
            conditions.append(AdminActivityLog.admin_email.ilike(f"%{admin_email.strip()}%"))
        if action and action.strip():
            cleaned_action = action.strip().upper().replace(" ", "_")
            conditions.append(AdminActivityLog.action.ilike(f"%{cleaned_action}%"))
        if outcome and outcome.strip():
            conditions.append(AdminActivityLog.outcome == outcome.strip().upper())
        if date_from is not None:
            conditions.append(AdminActivityLog.created_at >= date_from)
        if date_to is not None:
            conditions.append(AdminActivityLog.created_at <= date_to)
        if search and search.strip():
            term = f"%{search.strip()}%"
            conditions.append(
                or_(
                    AdminActivityLog.admin_email.ilike(term),
                    AdminActivityLog.action.ilike(term),
                    AdminActivityLog.affected_account.ilike(term),
                    AdminActivityLog.details.ilike(term),
                    AdminActivityLog.outcome.ilike(term),
                )
            )

        where_clause = and_(*conditions) if conditions else None

        count_stmt = select(func.count(AdminActivityLog.id))
        if where_clause is not None:
            count_stmt = count_stmt.where(where_clause)
        total = int((await db.execute(count_stmt)).scalar_one() or 0)

        data_stmt = select(AdminActivityLog)
        if where_clause is not None:
            data_stmt = data_stmt.where(where_clause)
        data_stmt = (
            data_stmt.order_by(AdminActivityLog.created_at.desc(), AdminActivityLog.id.desc())
            .offset(offset)
            .limit(limit)
        )
        rows = list((await db.execute(data_stmt)).scalars().all())

        admins_rows = (
            await db.execute(select(AdminActivityLog.admin_email).distinct().order_by(AdminActivityLog.admin_email.asc()))
        ).scalars().all()
        admins = [str(a) for a in admins_rows if a]

        return rows, total, admins
