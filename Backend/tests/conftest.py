import asyncio
import os
import shutil
import sys
import tempfile
import uuid
from pathlib import Path
from typing import Dict

import pytest
from httpx import ASGITransport, AsyncClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

# Isolate all pytest runs into a fresh ephemeral SQLite database so live Backend/quresight.db stays untouched
_TEST_DB_DIR = Path(tempfile.mkdtemp(prefix="quresight_pytest_db_"))
_TEST_DB_PATH = _TEST_DB_DIR / "test_quresight.db"
os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{_TEST_DB_PATH.as_posix()}"

from app.core.database import AsyncSessionLocal, engine, init_db  # noqa: E402
from app.core.security import create_access_token, hash_password  # noqa: E402
from app.main import app  # noqa: E402
from app.models.user import User  # noqa: E402


async def _init_and_dispose() -> None:
    await init_db()
    await engine.dispose()


@pytest.fixture(scope="session")
def anyio_backend():
    return "asyncio"


@pytest.fixture(scope="session", autouse=True)
def isolated_test_database():
    """Creates schema in an isolated temporary SQLite DB before tests and removes it afterwards."""
    asyncio.run(_init_and_dispose())
    try:
        yield _TEST_DB_PATH
    finally:
        asyncio.run(engine.dispose())
        shutil.rmtree(_TEST_DB_DIR, ignore_errors=True)


async def create_user_and_token(
    *,
    role: str = "CLINICIAN",
    organization_id: str = "org-default",
    email: str | None = None,
    full_name: str = "Test Clinician",
    is_active: bool = True,
) -> tuple[User, Dict[str, str]]:
    """Persists a verified user directly in the isolated test DB and returns (User, Bearer headers)."""
    suffix = uuid.uuid4().hex[:10]
    chosen_email = email or f"{role.lower()}_{suffix}@example.org"
    async with AsyncSessionLocal() as db:
        user = User(
            username=f"{role.lower()}_{suffix}",
            full_name=full_name,
            email=chosen_email,
            password_hash=hash_password("TestPass!2026"),
            role=role,
            organization_id=organization_id,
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


@pytest.fixture
async def clinician_headers() -> Dict[str, str]:
    _, headers = await create_user_and_token(role="CLINICIAN", full_name="Pytest Clinician")
    return headers


@pytest.fixture
async def researcher_headers() -> Dict[str, str]:
    _, headers = await create_user_and_token(role="RESEARCHER", full_name="Pytest Researcher")
    return headers


@pytest.fixture
async def admin_headers() -> Dict[str, str]:
    _, headers = await create_user_and_token(role="ADMIN", full_name="Pytest Admin")
    return headers


@pytest.fixture
async def api_client():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        yield client
