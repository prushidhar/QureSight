import asyncio
import os
from collections.abc import AsyncGenerator

from sqlalchemy import text
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase

from app.core.config import settings


class Base(DeclarativeBase):
    pass


_BACKEND_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
_SQLITE_PATH = os.path.join(_BACKEND_DIR, "quresight.db").replace("\\", "/")
DEFAULT_SQLITE_URL = f"sqlite+aiosqlite:///{_SQLITE_PATH}"


def resolve_db_url() -> str:
    url = os.getenv("DATABASE_URL") or settings.DATABASE_URL
    # If using the defunct / paused Supabase tenant reference, empty, or default relative sqlite, normalize to absolute SQLite
    if not url or "vknujqpzwbxmfhdcgxpa" in url or "./quresight.db" in url:
        return DEFAULT_SQLITE_URL

    # If postgres is specified, normalize dialect and check if driver is available
    if url.startswith("postgres://") or url.startswith("postgresql"):
        try:
            import asyncpg  # noqa: F401
            if url.startswith("postgres://"):
                url = url.replace("postgres://", "postgresql+asyncpg://", 1)
            elif url.startswith("postgresql://") and not url.startswith("postgresql+asyncpg://"):
                url = url.replace("postgresql://", "postgresql+asyncpg://", 1)
            return url
        except ImportError:
            print("[QureSight Database] asyncpg not installed; defaulting to local SQLite (quresight.db).")
            return DEFAULT_SQLITE_URL

    return url


ACTIVE_DB_URL = resolve_db_url()

# Resilient SQLite fallback engine that is always available and fully functional
fallback_engine = create_async_engine(
    DEFAULT_SQLITE_URL,
    connect_args={"check_same_thread": False},
    echo=False,
)
FallbackSessionLocal = async_sessionmaker(
    bind=fallback_engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


def create_engine_safely(db_url: str):
    """Safely creates an async engine, falling back to SQLite if dialect or connection fails."""
    try:
        if db_url.startswith("sqlite"):
            return create_async_engine(
                db_url,
                connect_args={"check_same_thread": False},
                echo=False,
            )
        else:
            return create_async_engine(
                db_url,
                connect_args={
                    "statement_cache_size": 0,
                    "prepared_statement_cache_size": 0,
                    "timeout": 3.0,
                },
                pool_pre_ping=True,
                pool_size=10,
                max_overflow=10,
                pool_recycle=1800,
                pool_timeout=3,
                echo=False,
            )
    except Exception as exc:
        print(f"[QureSight Database] Primary engine creation error ({exc}); using local SQLite fallback.")
        return fallback_engine


engine = create_engine_safely(ACTIVE_DB_URL)

AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """Yields a database session with robust lifecycle management."""
    global AsyncSessionLocal
    async with AsyncSessionLocal() as session:
        try:
            yield session
        except Exception:
            await session.rollback()
            raise


async def _ensure_rbac_schema_columns(conn) -> None:
    """Safely adds RBAC/ownership columns to pre-existing SQLite/Postgres tables."""
    column_migrations = [
        ("users", "organization_id", "VARCHAR(64) DEFAULT 'org-default'"),
        ("screenings", "organization_id", "VARCHAR(64) DEFAULT 'org-default'"),
        ("datasets", "user_id", "INTEGER"),
        ("datasets", "organization_id", "VARCHAR(64) DEFAULT 'org-default'"),
        ("datasets", "is_public", "BOOLEAN NOT NULL DEFAULT 0"),
    ]
    dialect = conn.dialect.name
    for table_name, col_name, col_def in column_migrations:
        if dialect == "sqlite":
            res = await conn.execute(text(f"PRAGMA table_info({table_name})"))
            existing = {row[1] for row in res.fetchall()}
            if col_name not in existing:
                await conn.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_def}"))
        else:
            pg_def = col_def.replace("BOOLEAN NOT NULL DEFAULT 0", "BOOLEAN NOT NULL DEFAULT FALSE")
            await conn.execute(
                text(f"ALTER TABLE {table_name} ADD COLUMN IF NOT EXISTS {col_name} {pg_def}")
            )


async def init_db() -> None:
    """
    Initialize all database tables automatically on startup.
    Ensures both primary and fallback databases are always migrated and operational.
    """
    global engine, AsyncSessionLocal
    import app.models  # Registers User, UserSession, VerificationToken, Screening, Notification, EcgAnalysisRecord, AuditLog

    # 1. If operating on a local/custom SQLite URL as primary, create/migrate tables directly on `engine`
    if ACTIVE_DB_URL.startswith("sqlite"):
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
            await _ensure_rbac_schema_columns(conn)
        print("[QureSight Database] Operating on local SQLite engine (schema ready).")
        return

    # 2. Ensure fallback SQLite schema is populated for PostgreSQL failover
    try:
        async with fallback_engine.begin() as fconn:
            await fconn.run_sync(Base.metadata.create_all)
            await _ensure_rbac_schema_columns(fconn)
        print("[QureSight Database] Fallback SQLite database verified and schema ready.")
    except Exception as e:
        print(f"[QureSight Database] Local schema init note: {e}")

    # 3. For remote PostgreSQL, verify connectivity with a quick 3-second ping
    try:
        async def _connect_primary():
            async with engine.begin() as conn:
                await conn.run_sync(Base.metadata.create_all)
                await _ensure_rbac_schema_columns(conn)

        await asyncio.wait_for(_connect_primary(), timeout=3.0)
        print("[QureSight Backend] Remote PostgreSQL connected and initialized.")
    except Exception as db_err:
        print(f"[QureSight Backend] Remote DB unreachable ({db_err}). Activating local SQLite storage...")
        engine = fallback_engine
        AsyncSessionLocal = FallbackSessionLocal
        print("[QureSight Backend] Switched to local SQLite engine (quresight.db).")