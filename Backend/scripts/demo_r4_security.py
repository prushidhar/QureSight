#!/usr/bin/env python3
"""
Reproducible R4 Two-Role Security Demo (CLINICIAN vs. ADMIN).

Runs inside a fresh temporary SQLite database (zero production data, zero
hardcoded permanent credentials, never touches Backend/quresight.db) and
proves:
  1. Wrong-portal login rejection (403 LOGIN_ROLE_MISMATCH)
  2. Allowed CLINICIAN actions (201 POST /screenings, 200 POST /inference/chronic-kidney)
  3. Denied cross-role actions (CLINICIAN -> 403 /admin/users; ADMIN -> 403 /screenings)
  4. Main-endpoint rate limiting (GET /screenings -> [200, 200, 429] + Retry-After)
  5. Admin-only append-only AuditLog inspection (actor, timestamp, action, outcome, status; zero PHI)

Usage:
  cd Backend
  .\\.venv\\Scripts\\python.exe scripts/demo_r4_security.py
"""

from __future__ import annotations

import asyncio
import json
import os
import shutil
import sys
import tempfile
import uuid
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


async def run_demo() -> int:
    tmp_dir = Path(tempfile.mkdtemp(prefix="quresight_r4_demo_"))
    db_path = tmp_dir / "r4_demo.db"
    os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{db_path.as_posix()}"
    os.environ["APP_ENV"] = "development"
    os.environ["ENABLE_STARTUP_WARMUP"] = "false"

    from httpx import ASGITransport, AsyncClient
    from app.core import database as db_core
    from app.core.config import settings
    from app.core.security import ROLE_ADMIN, ROLE_CLINICIAN, hash_password
    from app.main import app
    from app.models.user import User

    db_core.configure_database_engine(os.environ["DATABASE_URL"])
    await db_core.init_db()

    pw = f"Demo!{uuid.uuid4().hex[:12]}"
    clin_email = "demo_clinician@example.org"
    admin_email = "demo_admin@example.org"

    async with db_core.AsyncSessionLocal() as db:
        db.add_all(
            [
                User(
                    email=clin_email,
                    username="demo_clinician",
                    full_name="Demo Clinician",
                    password_hash=hash_password(pw),
                    role=ROLE_CLINICIAN,
                    auth_provider="LOCAL",
                    is_active=True,
                    is_email_verified=True,
                ),
                User(
                    email=admin_email,
                    username="demo_admin",
                    full_name="Demo Admin",
                    password_hash=hash_password(pw),
                    role=ROLE_ADMIN,
                    auth_provider="LOCAL",
                    is_active=True,
                    is_email_verified=True,
                ),
            ]
        )
        await db.commit()

    orig_rw_limit = settings.RATE_LIMIT_PATIENT_RW_PER_MIN
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://r4demo") as ac:
            # 1. Wrong-portal login rejected
            wrong_portal = await ac.post(
                "/auth/login",
                json={"email": clin_email, "password": pw, "expectedRole": "ADMIN"},
            )
            # 2. Valid two-role logins
            clin_login = await ac.post(
                "/auth/login",
                json={"email": clin_email, "password": pw, "expectedRole": "CLINICIAN"},
            )
            admin_login = await ac.post(
                "/auth/login",
                json={"email": admin_email, "password": pw, "expectedRole": "ADMIN"},
            )
            clin_hdr = {"Authorization": f"Bearer {clin_login.json()['accessToken']}"}
            admin_hdr = {"Authorization": f"Bearer {admin_login.json()['accessToken']}"}

            # 3. Allowed clinician screening + CKD inference
            ckd_res = await ac.post(
                "/inference/chronic-kidney",
                json={
                    "age": 52, "blood_pressure": 80, "specific_gravity": 1.02,
                    "albumin": 0, "blood_glucose_random": 115, "blood_urea": 36,
                    "serum_creatinine": 1.1, "hemoglobin": 14.8,
                },
                headers=clin_hdr,
            )
            scr_res = await ac.post(
                "/screenings",
                json={
                    "patientId": "PT-R4-DEMO-01",
                    "patientName": "Confidential Demo Name",
                    "diseaseType": "Chronic Kidney Disease (CKD)",
                    "quantumPrediction": "Low Risk",
                    "quantumConfidence": 90.0,
                    "classicalPrediction": "Low Risk",
                    "classicalConfidence": 88.0,
                    "riskLevel": "Low",
                    "riskScore": 12.0,
                },
                headers=clin_hdr,
            )

            # 4. Denied cross-role actions
            clin_denied_admin = await ac.get("/admin/users", headers=clin_hdr)
            admin_denied_screenings = await ac.get("/screenings", headers=admin_hdr)

            # 5. Main-endpoint rate limiting (GET /screenings -> 200, 200, 429 + Retry-After)
            settings.RATE_LIMIT_PATIENT_RW_PER_MIN = 2
            rl_statuses = []
            retry_after = None
            for _ in range(3):
                r = await ac.get("/screenings", headers=clin_hdr)
                rl_statuses.append(r.status_code)
                if r.status_code == 429:
                    retry_after = r.headers.get("retry-after")

            # 6. Admin-only append-only audit trail
            audit_res = await ac.get("/admin/audit-logs?limit=20", headers=admin_hdr)
            audit_items = audit_res.json().get("items", [])
            serialized = json.dumps(audit_items)
            sample_events = [
                {
                    "createdAt": e["createdAt"],
                    "actorUserId": e["actorUserId"],
                    "actorRole": e["actorRole"],
                    "action": e["action"],
                    "outcome": e["outcome"],
                    "httpStatus": e["httpStatus"],
                }
                for e in audit_items[:8]
            ]

            summary = {
                "wrong_portal_login_status": wrong_portal.status_code,
                "clinician_login_status": clin_login.status_code,
                "admin_login_status": admin_login.status_code,
                "clinician_ckd_inference_status": ckd_res.status_code,
                "clinician_create_screening_status": scr_res.status_code,
                "clinician_denied_admin_users_status": clin_denied_admin.status_code,
                "admin_denied_raw_screenings_status": admin_denied_screenings.status_code,
                "main_endpoint_rate_limit_statuses": rl_statuses,
                "rate_limit_retry_after_header": retry_after,
                "admin_audit_logs_status": audit_res.status_code,
                "audit_entries_count": len(audit_items),
                "phi_leaked_in_audit": "Confidential Demo Name" in serialized,
                "sample_audit_events": sample_events,
            }
            print(json.dumps(summary, indent=2))
            ok = (
                wrong_portal.status_code == 403
                and clin_login.status_code == 200
                and admin_login.status_code == 200
                and ckd_res.status_code == 200
                and scr_res.status_code == 201
                and clin_denied_admin.status_code == 403
                and admin_denied_screenings.status_code == 403
                and rl_statuses == [200, 200, 429]
                and retry_after is not None
                and audit_res.status_code == 200
                and len(audit_items) >= 4
                and "Confidential Demo Name" not in serialized
            )
            return 0 if ok else 1
    finally:
        settings.RATE_LIMIT_PATIENT_RW_PER_MIN = orig_rw_limit
        await db_core.engine.dispose()
        shutil.rmtree(tmp_dir, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(asyncio.run(run_demo()))
