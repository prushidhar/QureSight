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
    await ensure_db_initialized()
    async with AsyncSessionLocal() as session:
        try:
            yield session
        except Exception:
            await session.rollback()
            raise


_schema_initialized: bool = False
_schema_lock: asyncio.Lock | None = None


def _apply_schema_upgrades_sync(sync_conn) -> None:
    """Applies additive R3/R4 schema upgrades idempotently for SQLite and PostgreSQL."""
    dialect = sync_conn.dialect.name
    if dialect == "sqlite":
        sync_conn.execute(text("PRAGMA journal_mode=WAL"))
        sync_conn.execute(text("PRAGMA busy_timeout=5000"))

        # Additive columns on datasets
        cols = {row[1] for row in sync_conn.execute(text("PRAGMA table_info(datasets)")).fetchall()}
        if "user_id" not in cols:
            sync_conn.execute(text("ALTER TABLE datasets ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE SET NULL"))
        if "organization_id" not in cols:
            sync_conn.execute(text("ALTER TABLE datasets ADD COLUMN organization_id VARCHAR(64) DEFAULT 'org-default'"))
        if "patient_id" not in cols:
            sync_conn.execute(text("ALTER TABLE datasets ADD COLUMN patient_id VARCHAR(128)"))
        if "is_public" not in cols:
            sync_conn.execute(text("ALTER TABLE datasets ADD COLUMN is_public BOOLEAN NOT NULL DEFAULT 0"))
        sync_conn.execute(text("CREATE INDEX IF NOT EXISTS ix_datasets_user_id ON datasets(user_id)"))
        sync_conn.execute(text("CREATE INDEX IF NOT EXISTS ix_datasets_patient_id ON datasets(patient_id)"))

        # Additive columns on users
        user_cols = {row[1] for row in sync_conn.execute(text("PRAGMA table_info(users)")).fetchall()}
        if "organization_id" not in user_cols:
            sync_conn.execute(text("ALTER TABLE users ADD COLUMN organization_id VARCHAR(64) DEFAULT 'org-default'"))
        if "patient_id" not in user_cols:
            sync_conn.execute(text("ALTER TABLE users ADD COLUMN patient_id VARCHAR(64)"))
        if "phone" not in user_cols:
            sync_conn.execute(text("ALTER TABLE users ADD COLUMN phone VARCHAR(32)"))
        if "preferred_language" not in user_cols:
            sync_conn.execute(text("ALTER TABLE users ADD COLUMN preferred_language VARCHAR(16) DEFAULT 'en'"))
        if "requested_role" not in user_cols:
            sync_conn.execute(text("ALTER TABLE users ADD COLUMN requested_role VARCHAR(30)"))
        if "approval_status" not in user_cols:
            sync_conn.execute(text("ALTER TABLE users ADD COLUMN approval_status VARCHAR(20) NOT NULL DEFAULT 'APPROVED'"))
        if "approval_notes" not in user_cols:
            sync_conn.execute(text("ALTER TABLE users ADD COLUMN approval_notes VARCHAR(500)"))
        if "professional_license" not in user_cols:
            sync_conn.execute(text("ALTER TABLE users ADD COLUMN professional_license VARCHAR(128)"))
        if "department" not in user_cols:
            sync_conn.execute(text("ALTER TABLE users ADD COLUMN department VARCHAR(128)"))
        if "reviewed_by_user_id" not in user_cols:
            sync_conn.execute(text("ALTER TABLE users ADD COLUMN reviewed_by_user_id INTEGER"))
        if "reviewed_at" not in user_cols:
            sync_conn.execute(text("ALTER TABLE users ADD COLUMN reviewed_at DATETIME"))
        sync_conn.execute(text("CREATE INDEX IF NOT EXISTS ix_users_patient_id ON users(patient_id)"))
        sync_conn.execute(text("CREATE INDEX IF NOT EXISTS ix_users_requested_role ON users(requested_role)"))
        sync_conn.execute(text("CREATE INDEX IF NOT EXISTS ix_users_approval_status ON users(approval_status)"))

        # Additive columns on screenings
        scr_cols = {row[1] for row in sync_conn.execute(text("PRAGMA table_info(screenings)")).fetchall()}
        if "organization_id" not in scr_cols:
            sync_conn.execute(text("ALTER TABLE screenings ADD COLUMN organization_id VARCHAR(64) DEFAULT 'org-default'"))
        if "doctor_approved" not in scr_cols:
            sync_conn.execute(text("ALTER TABLE screenings ADD COLUMN doctor_approved BOOLEAN NOT NULL DEFAULT 1"))
        if "approved_by_user_id" not in scr_cols:
            sync_conn.execute(text("ALTER TABLE screenings ADD COLUMN approved_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL"))
        if "approved_at" not in scr_cols:
            sync_conn.execute(text("ALTER TABLE screenings ADD COLUMN approved_at DATETIME"))

        # Additive columns on ecg_analyses
        ecg_cols = {row[1] for row in sync_conn.execute(text("PRAGMA table_info(ecg_analyses)")).fetchall()}
        if ecg_cols:
            if "patient_id" not in ecg_cols:
                sync_conn.execute(text("ALTER TABLE ecg_analyses ADD COLUMN patient_id VARCHAR(128)"))
            if "doctor_approved" not in ecg_cols:
                sync_conn.execute(text("ALTER TABLE ecg_analyses ADD COLUMN doctor_approved BOOLEAN NOT NULL DEFAULT 0"))
            if "approved_by_user_id" not in ecg_cols:
                sync_conn.execute(text("ALTER TABLE ecg_analyses ADD COLUMN approved_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL"))
            if "approved_at" not in ecg_cols:
                sync_conn.execute(text("ALTER TABLE ecg_analyses ADD COLUMN approved_at DATETIME"))
            sync_conn.execute(text("CREATE INDEX IF NOT EXISTS ix_ecg_analyses_patient_id ON ecg_analyses(patient_id)"))

        # Upgrade pre-R4 audit_logs table schema cleanly if created under legacy R3 schema
        audit_cols = {row[1] for row in sync_conn.execute(text("PRAGMA table_info(audit_logs)")).fetchall()}
        if audit_cols and "request_id" not in audit_cols:
            sync_conn.execute(text("DROP TRIGGER IF EXISTS audit_logs_no_update"))
            sync_conn.execute(text("DROP TRIGGER IF EXISTS audit_logs_no_delete"))
            sync_conn.execute(text("ALTER TABLE audit_logs RENAME TO audit_logs_legacy_r3"))
            sync_conn.execute(
                text(
                    """
                    CREATE TABLE IF NOT EXISTS audit_logs (
                        id VARCHAR(36) PRIMARY KEY NOT NULL,
                        created_at DATETIME DEFAULT CURRENT_TIMESTAMP NOT NULL,
                        request_id VARCHAR(64) NOT NULL,
                        actor_user_id INTEGER,
                        actor_role VARCHAR(30) NOT NULL,
                        action VARCHAR(64) NOT NULL,
                        resource_type VARCHAR(64) NOT NULL,
                        resource_id VARCHAR(128),
                        outcome VARCHAR(20) NOT NULL,
                        http_status INTEGER NOT NULL,
                        detail_code VARCHAR(128)
                    )
                    """
                )
            )
            sync_conn.execute(text("CREATE INDEX IF NOT EXISTS ix_audit_logs_created_at ON audit_logs(created_at)"))
            sync_conn.execute(text("CREATE INDEX IF NOT EXISTS ix_audit_logs_request_id ON audit_logs(request_id)"))
            sync_conn.execute(text("CREATE INDEX IF NOT EXISTS ix_audit_logs_actor_user_id ON audit_logs(actor_user_id)"))
            sync_conn.execute(text("CREATE INDEX IF NOT EXISTS ix_audit_logs_actor_role ON audit_logs(actor_role)"))
            sync_conn.execute(text("CREATE INDEX IF NOT EXISTS ix_audit_logs_action ON audit_logs(action)"))
            sync_conn.execute(text("CREATE INDEX IF NOT EXISTS ix_audit_logs_resource_type ON audit_logs(resource_type)"))
            sync_conn.execute(text("CREATE INDEX IF NOT EXISTS ix_audit_logs_resource_id ON audit_logs(resource_id)"))
            sync_conn.execute(text("CREATE INDEX IF NOT EXISTS ix_audit_logs_outcome ON audit_logs(outcome)"))

        # Normalize legacy 'USER' / 'DOCTOR' accounts to 'CLINICIAN'
        sync_conn.execute(
            text("UPDATE users SET role = 'CLINICIAN' WHERE UPPER(role) IN ('USER', 'DOCTOR')")
        )

        # Enforce database-level append-only immutability on audit_logs
        sync_conn.execute(
            text(
                """
                CREATE TRIGGER IF NOT EXISTS audit_logs_no_update
                BEFORE UPDATE ON audit_logs
                BEGIN
                    SELECT RAISE(ABORT, 'audit_logs is append-only');
                END;
                """
            )
        )
        sync_conn.execute(
            text(
                """
                CREATE TRIGGER IF NOT EXISTS audit_logs_no_delete
                BEFORE DELETE ON audit_logs
                BEGIN
                    SELECT RAISE(ABORT, 'audit_logs is append-only');
                END;
                """
            )
        )
        sync_conn.execute(
            text(
                """
                CREATE TRIGGER IF NOT EXISTS admin_activity_logs_no_update
                BEFORE UPDATE ON admin_activity_logs
                BEGIN
                    SELECT RAISE(ABORT, 'admin_activity_logs is read-only');
                END;
                """
            )
        )
        sync_conn.execute(
            text(
                """
                CREATE TRIGGER IF NOT EXISTS admin_activity_logs_no_delete
                BEFORE DELETE ON admin_activity_logs
                BEGIN
                    SELECT RAISE(ABORT, 'admin_activity_logs is read-only');
                END;
                """
            )
        )
    else:
        sync_conn.execute(text("ALTER TABLE datasets ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id) ON DELETE SET NULL"))
        sync_conn.execute(text("ALTER TABLE datasets ADD COLUMN IF NOT EXISTS organization_id VARCHAR(64) DEFAULT 'org-default'"))
        sync_conn.execute(text("ALTER TABLE datasets ADD COLUMN IF NOT EXISTS patient_id VARCHAR(128)"))
        sync_conn.execute(text("ALTER TABLE datasets ADD COLUMN IF NOT EXISTS is_public BOOLEAN NOT NULL DEFAULT FALSE"))
        sync_conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS organization_id VARCHAR(64) DEFAULT 'org-default'"))
        sync_conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS patient_id VARCHAR(64)"))
        sync_conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS phone VARCHAR(32)"))
        sync_conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS preferred_language VARCHAR(16) DEFAULT 'en'"))
        sync_conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS requested_role VARCHAR(30)"))
        sync_conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS approval_status VARCHAR(20) NOT NULL DEFAULT 'APPROVED'"))
        sync_conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS approval_notes VARCHAR(500)"))
        sync_conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS professional_license VARCHAR(128)"))
        sync_conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS department VARCHAR(128)"))
        sync_conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS reviewed_by_user_id INTEGER"))
        sync_conn.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ"))
        sync_conn.execute(text("ALTER TABLE screenings ADD COLUMN IF NOT EXISTS organization_id VARCHAR(64) DEFAULT 'org-default'"))
        sync_conn.execute(text("ALTER TABLE screenings ADD COLUMN IF NOT EXISTS doctor_approved BOOLEAN NOT NULL DEFAULT TRUE"))
        sync_conn.execute(text("ALTER TABLE screenings ADD COLUMN IF NOT EXISTS approved_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL"))
        sync_conn.execute(text("ALTER TABLE screenings ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ"))
        sync_conn.execute(text("ALTER TABLE ecg_analyses ADD COLUMN IF NOT EXISTS patient_id VARCHAR(128)"))
        sync_conn.execute(text("ALTER TABLE ecg_analyses ADD COLUMN IF NOT EXISTS doctor_approved BOOLEAN NOT NULL DEFAULT FALSE"))
        sync_conn.execute(text("ALTER TABLE ecg_analyses ADD COLUMN IF NOT EXISTS approved_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL"))
        sync_conn.execute(text("ALTER TABLE ecg_analyses ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ"))
        sync_conn.execute(
            text("UPDATE users SET role = 'CLINICIAN' WHERE UPPER(role) IN ('USER', 'DOCTOR')")
        )


async def ensure_db_initialized() -> None:
    """Lazily initializes schema once on first DB access (e.g. under ASGI tests without lifespan)."""
    global _schema_initialized, _schema_lock
    if _schema_initialized:
        return
    if _schema_lock is None:
        _schema_lock = asyncio.Lock()
    async with _schema_lock:
        if _schema_initialized:
            return
        await init_db()
        try:
            from app.services.auth_service import AuthService

            async with AsyncSessionLocal() as bootstrap_db:
                await AuthService.ensure_bootstrap_admin(bootstrap_db)
        except Exception as boot_err:
            print(f"[QureSight Bootstrap] Admin bootstrap skipped: {boot_err}")
        _schema_initialized = True


async def init_db() -> None:
    """
    Initialize all database tables automatically on startup.
    Ensures both primary and fallback databases are always migrated and operational.
    """
    global engine, AsyncSessionLocal, _schema_initialized
    import app.models  # Registers all SQLAlchemy models including EcgAnalysisRecord, AuditLog, PatientAssignment, RateLimitEntry

    # 1. If operating on a local/custom SQLite URL as primary, create/migrate tables directly on `engine`
    if ACTIVE_DB_URL.startswith("sqlite"):
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
            await conn.run_sync(_apply_schema_upgrades_sync)
        _schema_initialized = True
        print("[QureSight Database] Operating on local SQLite engine (schema ready).")
        return

    # 2. Ensure fallback SQLite schema is populated for PostgreSQL failover
    try:
        async with fallback_engine.begin() as fconn:
            await fconn.run_sync(Base.metadata.create_all)
            await fconn.run_sync(_apply_schema_upgrades_sync)
        print("[QureSight Database] Fallback SQLite database verified and schema ready.")
    except Exception as e:
        print(f"[QureSight Database] Local schema init note: {e}")

    # 3. For remote PostgreSQL, verify connectivity with a quick 3-second ping
    try:
        async def _connect_primary():
            async with engine.begin() as conn:
                await conn.run_sync(Base.metadata.create_all)
                await conn.run_sync(_apply_schema_upgrades_sync)

        await asyncio.wait_for(_connect_primary(), timeout=3.0)
        _schema_initialized = True
        print("[QureSight Backend] Remote PostgreSQL connected and initialized.")
    except Exception as db_err:
        print(f"[QureSight Backend] Remote DB unreachable ({db_err}). Activating local SQLite storage...")
        engine = fallback_engine
        AsyncSessionLocal = FallbackSessionLocal
        _schema_initialized = True
        print("[QureSight Backend] Switched to local SQLite engine (quresight.db).")


def configure_database_engine(db_url: str) -> None:
    """Rebinds primary async engine and sessionmaker (primarily for isolated test DBs)."""
    global engine, AsyncSessionLocal, ACTIVE_DB_URL, _schema_initialized
    ACTIVE_DB_URL = db_url
    engine = create_engine_safely(db_url)
    AsyncSessionLocal = async_sessionmaker(
        bind=engine,
        class_=AsyncSession,
        expire_on_commit=False,
    )
    _schema_initialized = False