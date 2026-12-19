import asyncio
import ipaddress
import math
import time
from collections import defaultdict
from typing import Callable

from fastapi import HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError, OperationalError

from app.core import database as db_core
from app.core.config import settings
from app.core.request_context import get_request_id
from app.models.rate_limit import RateLimitEntry
from app.services.audit_service import AuditService

_db_rate_lock: asyncio.Lock | None = None
_memory_buckets: dict[str, tuple[int, float, float]] = {}
_memory_lock: asyncio.Lock | None = None


def _get_db_lock() -> asyncio.Lock:
    global _db_rate_lock
    if _db_rate_lock is None:
        _db_rate_lock = asyncio.Lock()
    return _db_rate_lock


def _get_memory_lock() -> asyncio.Lock:
    global _memory_lock
    if _memory_lock is None:
        _memory_lock = asyncio.Lock()
    return _memory_lock


def reset_rate_limit_state_for_tests() -> None:
    """Clears local memory helper state for isolated unit tests."""
    _memory_buckets.clear()


def _is_trusted_proxy(peer_ip: str | None) -> bool:
    if not peer_ip:
        return False
    networks = settings.parsed_trusted_proxy_networks()
    if not networks:
        return False
    try:
        ip_obj = ipaddress.ip_address(peer_ip)
    except ValueError:
        return False
    return any(ip_obj in net for net in networks)


def extract_client_ip(request: Request | None) -> str:
    """Extracts client IP safely, trusting forwarded headers only from explicitly configured proxies."""
    if request is None:
        return "unknown"
    peer_ip = request.client.host if request.client else None
    if _is_trusted_proxy(peer_ip):
        forwarded_for = request.headers.get("x-forwarded-for", "")
        for part in forwarded_for.split(","):
            candidate = part.strip()
            try:
                ipaddress.ip_address(candidate)
                return candidate
            except ValueError:
                continue
        real_ip = (request.headers.get("x-real-ip") or "").strip()
        if real_ip:
            try:
                ipaddress.ip_address(real_ip)
                return real_ip
            except ValueError:
                pass
    return peer_ip or "unknown"


def resolve_rate_limit_backend() -> str:
    """Resolves the active shared rate-limit backend and refuses memory-only mode in production."""
    storage = (settings.RATE_LIMIT_STORAGE_URL or "").strip().lower()
    if settings.is_production and (not storage or storage == "memory"):
        raise RuntimeError(
            "In-memory rate limiting is forbidden when APP_ENV=production. "
            "Configure RATE_LIMIT_STORAGE_URL='database' or a Redis URL."
        )
    if not storage:
        return "database"
    return storage


async def _consume_database_bucket(
    bucket_key: str,
    limit: int,
    window_seconds: int,
    now: float,
) -> tuple[bool, int, float]:
    await db_core.ensure_db_initialized()
    async with _get_db_lock():
        for attempt in range(3):
            async with db_core.AsyncSessionLocal() as session:
                try:
                    result = await session.execute(
                        select(RateLimitEntry).where(RateLimitEntry.bucket_key == bucket_key)
                    )
                    entry = result.scalar_one_or_none()
                    if entry is None or now >= entry.reset_at:
                        new_reset = now + window_seconds
                        if entry is None:
                            entry = RateLimitEntry(
                                bucket_key=bucket_key,
                                count=1,
                                window_start=now,
                                reset_at=new_reset,
                            )
                            session.add(entry)
                        else:
                            entry.count = 1
                            entry.window_start = now
                            entry.reset_at = new_reset
                        await session.commit()
                        return True, max(0, limit - 1), new_reset

                    if entry.count >= limit:
                        return False, 0, entry.reset_at

                    entry.count += 1
                    await session.commit()
                    return True, max(0, limit - entry.count), entry.reset_at
                except (IntegrityError, OperationalError):
                    await session.rollback()
                    if attempt == 2:
                        raise
                    await asyncio.sleep(0.02 * (attempt + 1))
        raise RuntimeError("Rate limit database contention exhausted retries.")


async def _consume_redis_bucket(
    redis_url: str,
    bucket_key: str,
    limit: int,
    window_seconds: int,
    now: float,
) -> tuple[bool, int, float]:
    try:
        import redis.asyncio as aioredis  # type: ignore[import-not-found]
    except ImportError as exc:
        if settings.is_production:
            raise RuntimeError("Redis rate limit backend configured but redis package is not installed.") from exc
        return await _consume_database_bucket(bucket_key, limit, window_seconds, now)

    client = aioredis.from_url(redis_url, decode_responses=True)
    try:
        rkey = f"quresight:rl:{bucket_key}"
        pipe = client.pipeline()
        pipe.incr(rkey)
        pipe.ttl(rkey)
        count, ttl = await pipe.execute()
        if ttl < 0:
            await client.expire(rkey, window_seconds)
            ttl = window_seconds
        reset_at = now + max(1, int(ttl))
        if int(count) > limit:
            return False, 0, reset_at
        return True, max(0, limit - int(count)), reset_at
    finally:
        await client.aclose()


async def _consume_memory_bucket_dev_only(
    bucket_key: str,
    limit: int,
    window_seconds: int,
    now: float,
) -> tuple[bool, int, float]:
    if settings.is_production:
        raise RuntimeError("Per-process in-memory rate limiters cannot be used in production.")
    async with _get_memory_lock():
        count, window_start, reset_at = _memory_buckets.get(bucket_key, (0, now, now + window_seconds))
        if now >= reset_at:
            count = 1
            window_start = now
            reset_at = now + window_seconds
            _memory_buckets[bucket_key] = (count, window_start, reset_at)
            return True, max(0, limit - 1), reset_at
        if count >= limit:
            return False, 0, reset_at
        count += 1
        _memory_buckets[bucket_key] = (count, window_start, reset_at)
        return True, max(0, limit - count), reset_at


async def enforce_rate_limit(
    request: Request | None,
    *,
    bucket_name: str,
    limit: int,
    window_seconds: int = 60,
    actor_user_id: int | None = None,
    actor_role: str | None = None,
    extra_subject: str | None = None,
) -> dict[str, str]:
    """Enforces fixed-window rate limits keyed by authenticated user or trusted client IP."""
    backend = resolve_rate_limit_backend()
    now = time.time()

    if actor_user_id is not None:
        subject_key = f"user:{actor_user_id}"
    else:
        subject_key = f"ip:{extract_client_ip(request)}"
    if extra_subject:
        subject_key = f"{subject_key}:{extra_subject}"

    bucket_key = f"{bucket_name}:{subject_key}"

    if backend.startswith("redis://") or backend.startswith("rediss://"):
        allowed, remaining, reset_at = await _consume_redis_bucket(
            backend, bucket_key, limit, window_seconds, now
        )
    elif backend == "memory":
        allowed, remaining, reset_at = await _consume_memory_bucket_dev_only(
            bucket_key, limit, window_seconds, now
        )
    else:
        allowed, remaining, reset_at = await _consume_database_bucket(
            bucket_key, limit, window_seconds, now
        )

    retry_after = max(1, int(math.ceil(reset_at - now)))
    headers = {
        "X-RateLimit-Limit": str(limit),
        "X-RateLimit-Remaining": str(remaining),
        "X-RateLimit-Reset": str(int(math.ceil(reset_at))),
    }

    if not allowed:
        headers["Retry-After"] = str(retry_after)
        await AuditService.record_standalone(
            action="RATE_LIMIT_EXCEEDED",
            resource_type="rate_limit",
            resource_id=bucket_name,
            outcome="DENIED",
            http_status=status.HTTP_429_TOO_MANY_REQUESTS,
            actor_user_id=actor_user_id,
            actor_role=actor_role or ("ANONYMOUS" if actor_user_id is None else "CLINICIAN"),
            request_id=get_request_id(),
            detail_code=f"limit_{limit}_per_{window_seconds}s",
        )
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Too many requests for '{bucket_name}'. Please retry after {retry_after} seconds.",
            headers=headers,
        )

    return headers


def rate_limit_ip_dependency(
    bucket_name: str,
    limit_getter: Callable[[], int],
    window_seconds: int = 60,
):
    """FastAPI dependency for unauthenticated/IP-scoped rate limiting."""

    async def _dep(request: Request) -> None:
        await enforce_rate_limit(
            request,
            bucket_name=bucket_name,
            limit=max(1, int(limit_getter())),
            window_seconds=window_seconds,
        )

    return _dep
