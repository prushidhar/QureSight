import asyncio
import atexit
import os
import sys
import tempfile
from pathlib import Path

import pytest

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
from app.core.security import ROLE_CLINICIAN, create_access_token, hash_password  # noqa: E402
from app.models.user import User  # noqa: E402
from sqlalchemy import select  # noqa: E402

db_core.configure_database_engine(f"sqlite+aiosqlite:///{_TMP_DB_PATH.as_posix()}")
# Keep inference generous during full existing test suites while still enforcing rate limiting
settings.RATE_LIMIT_INFERENCE_PER_MIN = max(settings.RATE_LIMIT_INFERENCE_PER_MIN, 200)


@pytest.fixture(scope="session", autouse=True)
def _init_isolated_test_db():
    asyncio.run(db_core.init_db())
    yield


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
                auth_provider="LOCAL",
                is_active=True,
                is_email_verified=True,
            )
            db.add(user)
            await db.commit()
            await db.refresh(user)
        token = create_access_token(subject=str(user.id))
    return {"Authorization": f"Bearer {token}"}
