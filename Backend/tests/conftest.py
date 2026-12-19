import asyncio
import atexit
import os
import sys
import tempfile
import uuid
from pathlib import Path
from typing import Dict

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

# Ensure Backend root is importable
BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

# Configure isolated temporary SQLite database before app routes/tests touch the real quresight.db
_TMP_TEST_DIR = tempfile.TemporaryDirectory(prefix="quresight_pytest_")
_TMP_DB_PATH = Path(_TMP_TEST_DIR.name) / "test_quresight.db"
os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{_TMP_DB_PATH.as_posix()}"
os.environ.setdefault("APP_ENV", "test")
os.environ.setdefault("RATE_LIMIT_STORAGE_URL", "database")


def _cleanup_tmp_dir() -> None:
    try:
        _TMP_TEST_DIR.cleanup()
    except Exception:
        pass


atexit.register(_cleanup_tmp_dir)

from app.core import database as db_core  # noqa: E402
from app.core.config import settings  # noqa: E402
from app.core.security import (  # noqa: E402
    ROLE_ADMIN,
    ROLE_CLINICIAN,
    ROLE_LAB_TECH,
    ROLE_PATIENT,
    create_access_token,
    hash_password,
)
from app.main import app  # noqa: E402
from app.models.user import User  # noqa: E402

db_core.configure_database_engine(f"sqlite+aiosqlite:///{_TMP_DB_PATH.as_posix()}")
# Keep inference generous during full existing test suites while still enforcing rate limiting
settings.RATE_LIMIT_INFERENCE_PER_MIN = max(settings.RATE_LIMIT_INFERENCE_PER_MIN, 200)


@pytest.fixture(scope="session")
def anyio_backend():
    return "asyncio"


@pytest.fixture(scope="session", autouse=True)
def _init_isolated_test_db():
    asyncio.run(db_core.init_db())
    yield
    asyncio.run(db_core.engine.dispose())


async def create_user_and_token(
    *,
    role: str = ROLE_CLINICIAN,
    organization_id: str = "org-default",
    patient_id: str | None = None,
    email: str | None = None,
    full_name: str = "Test Clinician",
    is_active: bool = True,
) -> tuple[User, Dict[str, str]]:
    """Persists a verified user directly in the isolated test DB and returns (User, Bearer headers)."""
    await db_core.ensure_db_initialized()
    suffix = uuid.uuid4().hex[:10]
    chosen_email = email or f"{role.lower()}_{suffix}@example.org"
    async with db_core.AsyncSessionLocal() as db:
        user = User(
            username=f"{role.lower()}_{suffix}",
            full_name=full_name,
            email=chosen_email,
            password_hash=hash_password("TestPass!2026"),
            role=role,
            organization_id=organization_id,
            patient_id=patient_id,
            auth_provider="LOCAL",
            is_active=is_active,
            is_email_verified=True,
        )
        db.add(user)
        await db.commit()
        await db.refresh(user)

    token = create_access_token(
        subject=str(user.id),
        role=user.role,
        organization_id=user.organization_id,
    )
    return user, {"Authorization": f"Bearer {token}"}


@pytest.fixture()
async def clinician_auth_headers() -> dict[str, str]:
    await db_core.ensure_db_initialized()
    email = "pytest_clinician@hospital.org"
    async with db_core.AsyncSessionLocal() as db:
        user = (await db.execute(select(User).where(User.email == email))).scalar_one_or_none()
        if user is None:
            user = User(
                email=email,
                username="pytest_clinician",
                full_name="Pytest Clinician",
                password_hash=hash_password("PytestSecure@123"),
                role=ROLE_CLINICIAN,
                organization_id="org-default",
                auth_provider="LOCAL",
                is_active=True,
                is_email_verified=True,
            )
            db.add(user)
            await db.commit()
            await db.refresh(user)
        token = create_access_token(subject=str(user.id), role=user.role)
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture()
async def clinician_headers(clinician_auth_headers: dict[str, str]) -> dict[str, str]:
    return clinician_auth_headers


@pytest.fixture()
async def lab_tech_headers() -> dict[str, str]:
    _, headers = await create_user_and_token(role=ROLE_LAB_TECH, full_name="Pytest Lab Tech")
    return headers


@pytest.fixture()
async def patient_headers() -> dict[str, str]:
    _, headers = await create_user_and_token(role=ROLE_PATIENT, patient_id="PT-TEST-1", full_name="Pytest Patient")
    return headers


@pytest.fixture()
async def admin_headers() -> dict[str, str]:
    _, headers = await create_user_and_token(role=ROLE_ADMIN, full_name="Pytest Admin")
    return headers


@pytest.fixture()
async def api_client():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        yield client
