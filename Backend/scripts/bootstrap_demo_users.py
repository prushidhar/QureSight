"""
Local R4 Setup Helper: Provisions or updates verified accounts for all 4 roles
(CLINICIAN, LAB_TECH, PATIENT, ADMIN) without hardcoding passwords or committing secrets.

Usage examples (interactive prompt or environment variables):
  python scripts/bootstrap_demo_users.py
  $env:QURESIGHT_CLINICIAN_PASSWORD="..."
  $env:QURESIGHT_LAB_TECH_PASSWORD="..."
  $env:QURESIGHT_PATIENT_PASSWORD="..."
  $env:QURESIGHT_ADMIN_PASSWORD="..."
  python scripts/bootstrap_demo_users.py
"""

import argparse
import asyncio
import getpass
import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from sqlalchemy import select

from app.core.database import AsyncSessionLocal, init_db
from app.core.security import (
    ROLE_ADMIN,
    ROLE_CLINICIAN,
    ROLE_LAB_TECH,
    ROLE_PATIENT,
    hash_password,
)
from app.models.user import User


async def upsert_account(
    *,
    email: str,
    full_name: str,
    username: str,
    password: str,
    role: str,
    patient_id: str | None = None,
) -> tuple[int, str]:
    clean_email = email.strip().lower()
    if len(password) < 8:
        raise ValueError(f"Password for {clean_email} must be at least 8 characters long.")

    async with AsyncSessionLocal() as db:
        user = (await db.execute(select(User).where(User.email == clean_email))).scalar_one_or_none()
        if user is None:
            user = User(
                email=clean_email,
                username=username,
                full_name=full_name,
                password_hash=hash_password(password),
                role=role,
                patient_id=patient_id,
                auth_provider="LOCAL",
                is_active=True,
                is_email_verified=True,
            )
            db.add(user)
        else:
            user.full_name = full_name
            user.username = username
            user.password_hash = hash_password(password)
            user.role = role
            user.patient_id = patient_id
            user.is_active = True
            user.is_email_verified = True
        await db.commit()
        await db.refresh(user)
        return user.id, user.role


def _resolve_password(env_var: str, label: str) -> str:
    env_val = (os.getenv(env_var) or "").strip()
    if env_val:
        return env_val
    return getpass.getpass(f"Enter password for {label} (>=8 chars): ")


async def main() -> None:
    parser = argparse.ArgumentParser(
        description="Bootstrap local QureSight R4 accounts for all 4 roles."
    )
    parser.add_argument("--clinician-email", default="clinician@quresight.org")
    parser.add_argument("--clinician-name", default="Dr. Priya Sharma (Clinician)")
    parser.add_argument("--lab-tech-email", default="labtech@quresight.org")
    parser.add_argument("--lab-tech-name", default="Arjun Mehta (Lab Tech)")
    parser.add_argument("--patient-email", default="patient@quresight.org")
    parser.add_argument("--patient-name", default="Ananya Rao (Patient)")
    parser.add_argument("--patient-id", default="PT-DEMO-101")
    parser.add_argument("--admin-email", default="admin@quresight.org")
    parser.add_argument("--admin-name", default="System Security Admin")
    args = parser.parse_args()

    clinician_pwd = _resolve_password("QURESIGHT_CLINICIAN_PASSWORD", args.clinician_email)
    lab_tech_pwd = _resolve_password("QURESIGHT_LAB_TECH_PASSWORD", args.lab_tech_email)
    patient_pwd = _resolve_password("QURESIGHT_PATIENT_PASSWORD", args.patient_email)
    admin_pwd = _resolve_password("QURESIGHT_ADMIN_PASSWORD", args.admin_email)

    await init_db()
    c_id, c_role = await upsert_account(
        email=args.clinician_email,
        full_name=args.clinician_name,
        username="clinician_demo",
        password=clinician_pwd,
        role=ROLE_CLINICIAN,
    )
    l_id, l_role = await upsert_account(
        email=args.lab_tech_email,
        full_name=args.lab_tech_name,
        username="labtech_demo",
        password=lab_tech_pwd,
        role=ROLE_LAB_TECH,
    )
    p_id, p_role = await upsert_account(
        email=args.patient_email,
        full_name=args.patient_name,
        username="patient_demo",
        password=patient_pwd,
        role=ROLE_PATIENT,
        patient_id=args.patient_id.strip() or "PT-DEMO-101",
    )
    a_id, a_role = await upsert_account(
        email=args.admin_email,
        full_name=args.admin_name,
        username="admin_demo",
        password=admin_pwd,
        role=ROLE_ADMIN,
    )
    print(f"Provisioned Clinician account: id={c_id}, role={c_role}, email={args.clinician_email}")
    print(f"Provisioned Lab Tech account:  id={l_id}, role={l_role}, email={args.lab_tech_email}")
    print(f"Provisioned Patient account:   id={p_id}, role={p_role}, email={args.patient_email}, patient_id={args.patient_id}")
    print(f"Provisioned Admin account:     id={a_id}, role={a_role}, email={args.admin_email}")


if __name__ == "__main__":
    asyncio.run(main())
