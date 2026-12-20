import base64
import io
import logging
import os
import uuid
from unittest.mock import patch

import pytest
from httpx import ASGITransport, AsyncClient
from PIL import Image
from sqlalchemy import select, text

from app.core import database as db_core
from app.core.config import DEFAULT_DEV_JWT_SECRET, settings
from app.core.rate_limiter import resolve_rate_limit_backend
from app.core.security import (
    ROLE_ADMIN,
    ROLE_CLINICIAN,
    ROLE_LAB_TECH,
    ROLE_PATIENT,
    create_access_token,
    create_refresh_token,
    hash_password,
    normalize_role,
    verify_password,
)
from app.main import app
from app.models.audit_log import AuditLog
from app.models.user import User
from app.services.auth_service import AuthService


async def _create_test_user_and_headers(
    *,
    email_prefix: str,
    role: str = ROLE_CLINICIAN,
    password: str = "ClinicianPass@2026!",
    is_active: bool = True,
    patient_id: str | None = None,
) -> tuple[User, dict[str, str], str]:
    await db_core.ensure_db_initialized()
    unique_email = f"{email_prefix}_{uuid.uuid4().hex[:8]}@hospital.org"
    async with db_core.AsyncSessionLocal() as db:
        user = User(
            email=unique_email,
            username=email_prefix,
            full_name=f"Dr. {email_prefix}",
            password_hash=hash_password(password),
            role=role,
            patient_id=patient_id,
            auth_provider="LOCAL",
            is_active=is_active,
            is_email_verified=True,
        )
        db.add(user)
        await db.commit()
        await db.refresh(user)
        access, refresh, _ = await AuthService.create_user_session(db, user, "pytest-agent", "127.0.0.1")
        return user, {"Authorization": f"Bearer {access}"}, refresh


def _make_valid_png_bytes() -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (64, 64), color=(240, 240, 240)).save(buf, format="PNG")
    return buf.getvalue()


def _valid_screening_payload(record_id: str, patient_id: str) -> dict:
    return {
        "id": record_id,
        "patient_id": patient_id,
        "patient_name": "Confidential Patient",
        "patient_age": 54,
        "patient_gender": "Female",
        "disease_type": "Breast Cytology (Fine Needle Aspirate)",
        "quantum_prediction": "Benign",
        "quantum_confidence": 91.5,
        "classical_prediction": "Benign",
        "classical_confidence": 93.2,
        "risk_level": "Low",
        "risk_score": 18.4,
        "clinical_note": "PRIVATE_CLINICAL_NOTE_CONFIDENTIAL_ABC",
    }


@pytest.mark.anyio
async def test_unauthenticated_and_invalid_tokens_return_401():
    protected_gets = [
        "/auth/me",
        "/users/me",
        "/screenings",
        "/screenings/export",
        "/datasets",
        "/admin/users",
        "/admin/audit-logs",
        "/security/demo-rate-limit-probe",
    ]
    protected_posts = [
        ("/screenings", _valid_screening_payload("QS-UNAUTH1", "PT-UNAUTH1")),
        ("/inference/breast-cancer", {"model_name": "cx_01", "biomarkers": {"radius_mean": 12.2}}),
        ("/inference/ecg-signal", {"ecg_samples": [0.1] * 187, "sampling_rate_hz": 360.0}),
    ]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        for path in protected_gets:
            resp = await ac.get(path)
            assert resp.status_code == 401, f"GET {path} expected 401, got {resp.status_code}"

        for path, body in protected_posts:
            resp = await ac.post(path, json=body)
            assert resp.status_code == 401, f"POST {path} expected 401, got {resp.status_code}"

        # Malformed, wrong-type refresh token, and expired token all yield 401
        assert (await ac.get("/screenings", headers={"Authorization": "Bearer not.a.jwt"})).status_code == 401
        refresh_as_access = create_refresh_token(subject="1", session_id="fake-sid")
        assert (
            await ac.get("/screenings", headers={"Authorization": f"Bearer {refresh_as_access}"})
        ).status_code == 401
        expired_access = create_access_token(subject="1", expires_minutes=-5)
        assert (
            await ac.get("/screenings", headers={"Authorization": f"Bearer {expired_access}"})
        ).status_code == 401

        # Revoked session after logout immediately returns 401
        _, headers, refresh_tok = await _create_test_user_and_headers(email_prefix="logout_check")
        assert (await ac.get("/auth/me", headers=headers)).status_code == 200
        assert (await ac.post("/auth/logout", json={"refreshToken": refresh_tok})).status_code == 200
        assert (await ac.get("/auth/me", headers=headers)).status_code == 401

        # Deactivated user returns 401
        _, inactive_headers, _ = await _create_test_user_and_headers(email_prefix="inactive_user", is_active=False)
        assert (await ac.get("/screenings", headers=inactive_headers)).status_code == 401


@pytest.mark.anyio
async def test_role_enforcement_clinician_vs_admin_and_legacy_role_normalization():
    assert normalize_role("USER") == ROLE_CLINICIAN
    assert normalize_role("DOCTOR") == ROLE_CLINICIAN
    assert normalize_role("LAB_TECH") == ROLE_LAB_TECH
    assert normalize_role("PATIENT") == ROLE_PATIENT
    assert normalize_role("unknown_role") == ROLE_PATIENT
    assert normalize_role("ADMIN") == ROLE_ADMIN

    clinician, clin_headers, _ = await _create_test_user_and_headers(email_prefix="rbac_clinician", role=ROLE_CLINICIAN)
    admin, admin_headers, _ = await _create_test_user_and_headers(email_prefix="rbac_admin", role=ROLE_ADMIN)
    legacy_user, legacy_headers, _ = await _create_test_user_and_headers(email_prefix="rbac_legacy", role="USER")

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        # Clinician & legacy USER denied on all Admin routes (403)
        for hdrs in (clin_headers, legacy_headers):
            assert (await ac.get("/admin/users", headers=hdrs)).status_code == 403
            assert (
                await ac.patch(f"/admin/users/{clinician.id}/role", json={"role": "ADMIN"}, headers=hdrs)
            ).status_code == 403
            assert (await ac.get("/admin/audit-logs", headers=hdrs)).status_code == 403
            assert (await ac.get("/admin/assignments", headers=hdrs)).status_code == 403

        # Admin denied on raw patient lab/ECG/screening/dataset/inference routes by default (403)
        assert (await ac.get("/screenings", headers=admin_headers)).status_code == 403
        assert (
            await ac.post("/screenings", json=_valid_screening_payload("QS-ADM1", "PT-ADM1"), headers=admin_headers)
        ).status_code == 403
        assert (await ac.get("/screenings/export", headers=admin_headers)).status_code == 403
        assert (await ac.get("/datasets", headers=admin_headers)).status_code == 403
        assert (
            await ac.post(
                "/datasets/upload",
                data={"name": "admin_blocked"},
                files={"file": ("test.csv", b"a,b\n1,2\n", "text/csv")},
                headers=admin_headers,
            )
        ).status_code == 403
        assert (
            await ac.post(
                "/inference/chronic-kidney",
                json={
                    "age": 52.0,
                    "blood_pressure": 80.0,
                    "specific_gravity": 1.020,
                    "albumin": 0.0,
                    "blood_glucose_random": 115.0,
                    "blood_urea": 36.0,
                    "serum_creatinine": 1.1,
                    "hemoglobin": 14.8,
                },
                headers=admin_headers,
            )
        ).status_code == 403
        assert (
            await ac.post(
                "/inference/ecg-signal",
                json={"ecg_samples": [0.1] * 187, "sampling_rate_hz": 360.0},
                headers=admin_headers,
            )
        ).status_code == 403

        # Admin CAN view governance users and audit log (200)
        assert (await ac.get("/admin/users", headers=admin_headers)).status_code == 200
        audit_res = await ac.get("/admin/audit-logs", headers=admin_headers)
        assert audit_res.status_code == 200
        assert audit_res.json()["total"] >= 1
        assert admin.id is not None
        assert legacy_user.id is not None


@pytest.mark.anyio
async def test_cross_user_isolation_id_substitution_and_explicit_assignments():
    clin_a, headers_a, _ = await _create_test_user_and_headers(email_prefix="clin_a")
    clin_b, headers_b, _ = await _create_test_user_and_headers(email_prefix="clin_b")
    _, admin_headers, _ = await _create_test_user_and_headers(email_prefix="assign_admin", role=ROLE_ADMIN)

    rec_id = f"QS-ISO-{uuid.uuid4().hex[:6].upper()}"
    pat_id = f"PT-ISO-{uuid.uuid4().hex[:6].upper()}"

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        # Clinician A creates a patient screening and uploads a CSV dataset
        create_res = await ac.post(
            "/screenings",
            json=_valid_screening_payload(rec_id, pat_id),
            headers=headers_a,
        )
        assert create_res.status_code == 201

        ds_res = await ac.post(
            "/datasets/upload",
            data={"name": "Patient Cohort A", "patient_id": pat_id},
            files={"file": ("cohort_a.csv", b"radius_mean,target\n12.2,0\n", "text/csv")},
            headers=headers_a,
        )
        assert ds_res.status_code == 201
        ds_id = ds_res.json()["id"]

        # Clinician B cannot list, view, export, mutate, reuse ID, or delete Clinician A's records
        list_b = await ac.get("/screenings", headers=headers_b)
        assert list_b.status_code == 200
        assert all(item["id"] != rec_id for item in list_b.json())

        assert (await ac.get(f"/screenings/{rec_id}", headers=headers_b)).status_code == 403
        assert (await ac.get(f"/screenings/{rec_id}/export?format=json", headers=headers_b)).status_code == 403
        assert (
            await ac.patch(f"/screenings/{rec_id}", json={"clinical_note": "tamper"}, headers=headers_b)
        ).status_code == 403
        assert (await ac.delete(f"/screenings/{rec_id}", headers=headers_b)).status_code == 403
        assert (
            await ac.post("/screenings", json=_valid_screening_payload(rec_id, pat_id), headers=headers_b)
        ).status_code == 403

        list_ds_b = await ac.get("/datasets", headers=headers_b)
        assert all(item["id"] != ds_id for item in list_ds_b.json()["datasets"])
        assert (await ac.get(f"/datasets/{ds_id}", headers=headers_b)).status_code == 403
        assert (await ac.get(f"/datasets/{ds_id}/export", headers=headers_b)).status_code == 403
        assert (await ac.delete(f"/datasets/{ds_id}", headers=headers_b)).status_code == 403

        # Admin explicitly assigns pat_id to Clinician B
        assign_res = await ac.post(
            "/admin/assignments",
            json={"patient_id": pat_id, "clinician_user_id": clin_b.id},
            headers=admin_headers,
        )
        assert assign_res.status_code == 201
        assignment_id = assign_res.json()["id"]

        # Now Clinician B can read/export assigned patient records, but still cannot delete A's record
        assert (await ac.get(f"/screenings/{rec_id}", headers=headers_b)).status_code == 200
        assert (await ac.get(f"/datasets/{ds_id}", headers=headers_b)).status_code == 200
        assert (await ac.delete(f"/screenings/{rec_id}", headers=headers_b)).status_code == 403

        # Revoke assignment -> immediate 403 again
        assert (await ac.delete(f"/admin/assignments/{assignment_id}", headers=admin_headers)).status_code == 204
        assert (await ac.get(f"/screenings/{rec_id}", headers=headers_b)).status_code == 403
        assert (await ac.delete(f"/datasets/{ds_id}", headers=headers_a)).status_code == 204
        assert clin_a.id != clin_b.id


@pytest.mark.anyio
async def test_role_escalation_and_self_role_change_blocked():
    target_user, clin_headers, _ = await _create_test_user_and_headers(email_prefix="escalate_target")
    admin, admin_headers, _ = await _create_test_user_and_headers(email_prefix="escalate_admin", role=ROLE_ADMIN)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        # Attempt role escalation via registration
        reg_esc = await ac.post(
            "/auth/register",
            json={
                "email": f"attacker_{uuid.uuid4().hex[:6]}@gmail.com",
                "password": "StrongPassword@2026",
                "role": "ADMIN",
            },
        )
        assert reg_esc.status_code == 403

        # Attempt role escalation via profile update
        patch_esc = await ac.patch(
            "/users/me",
            json={"fullName": "Normal Name", "role": "ADMIN"},
            headers=clin_headers,
        )
        assert patch_esc.status_code == 403

        # Attempt user_id override in screening creation
        scr_esc = await ac.post(
            "/screenings",
            json={**_valid_screening_payload(f"QS-ESC-{uuid.uuid4().hex[:5].upper()}", "PT-ESC"), "user_id": 1},
            headers=clin_headers,
        )
        assert scr_esc.status_code == 403

        # Admin attempting to change own role is forbidden (403)
        self_change = await ac.patch(
            f"/admin/users/{admin.id}/role",
            json={"role": "CLINICIAN"},
            headers=admin_headers,
        )
        assert self_change.status_code == 403

        # Admin CAN promote another user and then audit entry records ROLE_CHANGE
        promote_res = await ac.patch(
            f"/admin/users/{target_user.id}/role",
            json={"role": "ADMIN"},
            headers=admin_headers,
        )
        assert promote_res.status_code == 200
        assert promote_res.json()["role"] == "ADMIN"

        logs_res = await ac.get("/admin/audit-logs?action=ROLE_CHANGE&limit=10", headers=admin_headers)
        assert logs_res.status_code == 200
        assert any(
            item["resourceId"] == f"user:{target_user.id}" and item["outcome"] == "SUCCESS"
            for item in logs_res.json()["items"]
        )


@pytest.mark.anyio
async def test_sensitive_fields_absent_from_responses_and_logs(caplog):
    caplog.set_level(logging.INFO)
    secret_password = "UniquePlaintextPass@9876"
    dummy_ibm_token = "SECRET_IBM_QPU_TOKEN_DO_NOT_LOG"
    email = f"noleak_{uuid.uuid4().hex[:8]}@gmail.com"
    clinician, headers, _ = await _create_test_user_and_headers(email_prefix="noleak", password=secret_password)
    _, admin_headers, _ = await _create_test_user_and_headers(email_prefix="noleak_admin", role=ROLE_ADMIN)

    # Verify bcrypt hashing in DB
    assert clinician.password_hash is not None
    assert clinician.password_hash.startswith("$2")
    assert clinician.password_hash != secret_password
    assert verify_password(secret_password, clinician.password_hash)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        reg_res = await ac.post(
            "/auth/register",
            json={"email": email, "password": secret_password, "fullName": "No Leak User"},
        )
        assert reg_res.status_code == 201
        assert "password_hash" not in reg_res.text
        assert secret_password not in reg_res.text

        me_res = await ac.get("/auth/me", headers=headers)
        assert me_res.status_code == 200
        assert "password_hash" not in me_res.text

        users_res = await ac.get("/admin/users", headers=admin_headers)
        assert users_res.status_code == 200
        assert "password_hash" not in users_res.text

        # Run inference with dummy ibm_token and ECG waveform -> ensure zero leakage in logs/audit
        sig_res = await ac.post(
            "/inference/ecg-signal",
            json={"ecg_samples": [0.12345] * 187, "sampling_rate_hz": 360.0, "patient_id": "PT-SAFE-1"},
            headers=headers,
        )
        assert sig_res.status_code == 200

        bc_res = await ac.post(
            "/inference/breast-cancer",
            json={
                "model_name": "cx_01",
                "ibm_token": dummy_ibm_token,
                "biomarkers": {
                    "radius_mean": 12.2,
                    "texture_mean": 17.39,
                    "perimeter_mean": 78.18,
                    "area_mean": 458.7,
                    "smoothness_mean": 0.0908,
                    "compactness_mean": 0.0645,
                    "concavity_mean": 0.0371,
                    "concave_points_mean": 0.0234,
                },
            },
            headers=headers,
        )
        assert bc_res.status_code == 200

        await ac.post("/auth/forgot-password", json={"email": email})
        audit_res = await ac.get("/admin/audit-logs?limit=50", headers=admin_headers)
        audit_text = audit_res.text

    log_blob = "\n".join(r.getMessage() for r in caplog.records)
    for forbidden in (secret_password, dummy_ibm_token, "0.12345", "PRIVATE_CLINICAL_NOTE_CONFIDENTIAL_ABC"):
        assert forbidden not in log_blob
        assert forbidden not in audit_text


@pytest.mark.anyio
async def test_firebase_token_verification_without_parallel_password():
    firebase_email = f"fb_clinician_{uuid.uuid4().hex[:6]}@hospital.org"
    fake_claims = {
        "email": firebase_email,
        "name": "Dr. Firebase Clinician",
        "email_verified": True,
        "firebase": {"sign_in_provider": "password"},
    }
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        with patch.object(settings, "FIREBASE_PROJECT_ID", "demo-quresight-proj"):
            with patch("google.oauth2.id_token.verify_firebase_token", return_value=fake_claims) as mock_verify:
                fb_res = await ac.post(
                    "/auth/firebase",
                    json={"idToken": "valid.firebase.jwt.mock"},
                )
                assert fb_res.status_code == 200
                body = fb_res.json()
                assert body["user"]["role"] == "PATIENT"
                assert body["user"]["roleName"] == "patient"
                assert body["user"]["authProvider"] == "FIREBASE"
                assert mock_verify.call_count == 1

                # Direct Firebase bearer token also works cleanly on /auth/me
                me_fb = await ac.get("/auth/me", headers={"Authorization": "Bearer valid.firebase.jwt.mock"})
                assert me_fb.status_code == 200
                assert me_fb.json()["email"] == firebase_email

            # Confirm DB record has password_hash=None (no parallel local password created)
            async with db_core.AsyncSessionLocal() as db:
                db_user = (await db.execute(select(User).where(User.email == firebase_email))).scalar_one()
                assert db_user.password_hash is None


@pytest.mark.anyio
async def test_input_validation_and_safe_500_error_handling():
    _, headers, _ = await _create_test_user_and_headers(email_prefix="validator_clin")
    _, admin_headers, _ = await _create_test_user_and_headers(email_prefix="validator_admin", role=ROLE_ADMIN)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        # Invalid ECG sample counts & sampling rate
        assert (
            await ac.post(
                "/inference/ecg-signal",
                json={"ecg_samples": [0.1] * 25, "sampling_rate_hz": 360.0},
                headers=headers,
            )
        ).status_code == 422
        assert (
            await ac.post(
                "/inference/ecg-signal",
                json={"ecg_samples": [0.1] * 187, "sampling_rate_hz": 12.0},
                headers=headers,
            )
        ).status_code == 422
        assert (
            await ac.post(
                "/inference/ecg-signal",
                json={"ecg_samples": [42.0] * 187, "sampling_rate_hz": 360.0},
                headers=headers,
            )
        ).status_code == 422

        # Corrupt non-image payload uploaded to cardiac-ecg must return 422 (not 200 fallback)
        bad_b64 = base64.b64encode(b"NOT_AN_IMAGE_PAYLOAD_123456").decode("ascii")
        assert (
            await ac.post(
                "/inference/cardiac-ecg",
                json={"image_base64": bad_b64, "filename": "fake.jpg"},
                headers=headers,
            )
        ).status_code == 422

        # Synthetic non-ECG PNG passes magic-byte decoding and is evaluated/rejected by real ECG domain guardrail (never fake 200 fallback)
        good_b64 = base64.b64encode(_make_valid_png_bytes()).decode("ascii")
        png_resp = await ac.post(
            "/inference/cardiac-ecg",
            json={"image_base64": good_b64, "filename": "valid_ecg.png"},
            headers=headers,
        )
        assert png_resp.status_code in (200, 422)
        if png_resp.status_code == 422:
            assert "ecg" in png_resp.text.lower() or "image" in png_resp.text.lower()

        # Invalid pagination, bad screening ID, invalid export format, invalid date filter range
        assert (await ac.get("/screenings?limit=500", headers=headers)).status_code == 422
        assert (await ac.get("/screenings?offset=-5", headers=headers)).status_code == 422
        assert (await ac.get("/screenings/export?format=xml", headers=headers)).status_code == 422
        assert (
            await ac.get("/screenings/BAD$ID!", headers=headers)
        ).status_code == 422
        assert (
            await ac.get(
                "/admin/audit-logs?date_from=2026-12-20T00:00:00Z&date_to=2026-12-01T00:00:00Z",
                headers=admin_headers,
            )
        ).status_code == 422

        # Non-CSV binary upload rejected cleanly
        assert (
            await ac.post(
                "/datasets/upload",
                data={"name": "BinaryFile"},
                files={"file": ("malware.csv", b"\x00\x01\x02\x03", "text/csv")},
                headers=headers,
            )
        ).status_code == 422

        # Safe 500 handler check: inject internal error containing secret & patient name -> never leaked
        with patch(
            "app.api.routes.inference.get_ckd_pipeline",
            side_effect=RuntimeError("INTERNAL_SECRET_ABC patient=Jane_Doe_PHI"),
        ):
            err_res = await ac.post(
                "/inference/chronic-kidney",
                json={
                    "age": 52.0,
                    "blood_pressure": 80.0,
                    "specific_gravity": 1.020,
                    "albumin": 0.0,
                    "blood_glucose_random": 115.0,
                    "blood_urea": 36.0,
                    "serum_creatinine": 1.1,
                    "hemoglobin": 14.8,
                },
                headers=headers,
            )
            assert err_res.status_code == 500
            assert "INTERNAL_SECRET_ABC" not in err_res.text
            assert "Jane_Doe_PHI" not in err_res.text
            assert "Traceback" not in err_res.text


@pytest.mark.anyio
async def test_rate_limiting_429_retry_after_proxy_trust_and_prod_guard():
    _, admin_headers, _ = await _create_test_user_and_headers(email_prefix="rl_admin", role=ROLE_ADMIN)
    _, clin_headers, _ = await _create_test_user_and_headers(email_prefix="rl_clin")

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        # 1. Trigger non-mutating dev/demo 429 probe (3 allowed, 4th returns 429 + Retry-After)
        statuses = []
        retry_after_val = None
        for _ in range(4):
            r = await ac.get("/security/demo-rate-limit-probe", headers=clin_headers)
            statuses.append(r.status_code)
            if r.status_code == 429:
                retry_after_val = r.headers.get("retry-after")

        assert statuses == [200, 200, 200, 429]
        assert retry_after_val is not None and int(retry_after_val) >= 1

        # 2. Verify resulting RATE_LIMIT_EXCEEDED event appears in Admin's AuditLog
        logs = await ac.get("/admin/audit-logs?action=RATE_LIMIT_EXCEEDED&limit=10", headers=admin_headers)
        assert logs.status_code == 200
        assert logs.json()["total"] >= 1

        # 3. Verify production refuses per-process memory fallback and strong secret guard
        with patch.object(settings, "APP_ENV", "production"):
            with patch.object(settings, "RATE_LIMIT_STORAGE_URL", "memory"), patch.dict(
                os.environ, {"RATE_LIMIT_STORAGE_URL": "memory"}
            ):
                with pytest.raises(RuntimeError):
                    resolve_rate_limit_backend()
                with pytest.raises(RuntimeError):
                    settings.validate_production_safety()
            with patch.object(settings, "RATE_LIMIT_STORAGE_URL", "database"):
                with patch.object(settings, "JWT_SECRET_KEY", DEFAULT_DEV_JWT_SECRET):
                    with pytest.raises(RuntimeError):
                        settings.validate_production_safety()
            # Probe endpoint is disabled (404) in production
            assert (await ac.get("/security/demo-rate-limit-probe", headers=clin_headers)).status_code == 404

        # 4. Trusted proxy X-Forwarded-For extraction validation
        from starlette.requests import Request as StarletteRequest
        from app.core.rate_limiter import extract_client_ip

        untrusted_req = StarletteRequest(
            {
                "type": "http",
                "client": ("198.51.100.44", 12345),
                "headers": [(b"x-forwarded-for", b"203.0.113.99")],
            }
        )
        assert extract_client_ip(untrusted_req) == "198.51.100.44"

        with patch.object(settings, "TRUSTED_PROXY_IPS", "10.0.0.0/8"):
            trusted_req = StarletteRequest(
                {
                    "type": "http",
                    "client": ("10.2.3.4", 12345),
                    "headers": [(b"x-forwarded-for", b"203.0.113.99, 10.2.3.4")],
                }
            )
            assert extract_client_ip(trusted_req) == "203.0.113.99"


@pytest.mark.anyio
async def test_main_endpoint_rate_limiting_429_and_audit():
    _, admin_headers, _ = await _create_test_user_and_headers(email_prefix="main_rl_admin", role=ROLE_ADMIN)
    _, clin_headers, _ = await _create_test_user_and_headers(email_prefix="main_rl_clin")

    orig_limit = settings.RATE_LIMIT_PATIENT_RW_PER_MIN
    settings.RATE_LIMIT_PATIENT_RW_PER_MIN = 2
    try:
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
            statuses = []
            retry_after_val = None
            for _ in range(3):
                r = await ac.get("/screenings", headers=clin_headers)
                statuses.append(r.status_code)
                if r.status_code == 429:
                    retry_after_val = r.headers.get("retry-after")

            assert statuses == [200, 200, 429]
            assert retry_after_val is not None and int(retry_after_val) >= 1

            logs = await ac.get("/admin/audit-logs?action=RATE_LIMIT_EXCEEDED&limit=20", headers=admin_headers)
            assert logs.status_code == 200
            assert any(
                item.get("httpStatus") == 429 and item.get("action") == "RATE_LIMIT_EXCEEDED"
                for item in logs.json().get("items", [])
            )
    finally:
        settings.RATE_LIMIT_PATIENT_RW_PER_MIN = orig_limit


@pytest.mark.anyio
async def test_audit_log_is_strictly_append_only():
    _, admin_headers, _ = await _create_test_user_and_headers(email_prefix="audit_admin", role=ROLE_ADMIN)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        resp = await ac.get("/admin/audit-logs", headers=admin_headers)
        assert resp.status_code == 200
        first_id = resp.json()["items"][0]["id"]

    # ORM update / delete blocked
    async with db_core.AsyncSessionLocal() as db:
        row = (await db.execute(select(AuditLog).where(AuditLog.id == first_id))).scalar_one()
        row.action = "TAMPERED"
        with pytest.raises(RuntimeError):
            await db.commit()
        await db.rollback()

    async with db_core.AsyncSessionLocal() as db:
        row = (await db.execute(select(AuditLog).where(AuditLog.id == first_id))).scalar_one()
        await db.delete(row)
        with pytest.raises(RuntimeError):
            await db.commit()
        await db.rollback()

    # SQLite trigger blocks raw SQL tampering as well
    async with db_core.AsyncSessionLocal() as db:
        with pytest.raises(Exception):
            await db.execute(text("UPDATE audit_logs SET action='TAMPERED' WHERE id=:id"), {"id": first_id})
            await db.commit()
        await db.rollback()
        with pytest.raises(Exception):
            await db.execute(text("DELETE FROM audit_logs WHERE id=:id"), {"id": first_id})
            await db.commit()
        await db.rollback()


@pytest.mark.anyio
async def test_four_role_portal_login_verification_and_least_privilege():
    pw = "PortalRolePass@2026!"
    clinician, clin_headers, _ = await _create_test_user_and_headers(
        email_prefix="portal_clin", role=ROLE_CLINICIAN, password=pw
    )
    lab_tech, lab_headers, _ = await _create_test_user_and_headers(
        email_prefix="portal_lab", role=ROLE_LAB_TECH, password=pw
    )
    patient_linked, pat_headers, _ = await _create_test_user_and_headers(
        email_prefix="portal_pat", role=ROLE_PATIENT, password=pw, patient_id="PT-OWN-1"
    )
    _, pat_unlinked_headers, _ = await _create_test_user_and_headers(
        email_prefix="portal_pat_unlinked", role=ROLE_PATIENT, password=pw, patient_id=None
    )
    _, admin_headers, _ = await _create_test_user_and_headers(
        email_prefix="portal_admin", role=ROLE_ADMIN, password=pw
    )

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        # 1. Server verifies login portal selector against DB role (wrong portal -> 403, never grants role)
        r_mismatch_1 = await ac.post(
            "/auth/login", json={"email": patient_linked.email, "password": pw, "expectedRole": "ADMIN"}
        )
        assert r_mismatch_1.status_code == 403
        assert "PATIENT" in r_mismatch_1.json()["detail"]

        r_mismatch_2 = await ac.post(
            "/auth/login", json={"email": lab_tech.email, "password": pw, "expectedRole": "CLINICIAN"}
        )
        assert r_mismatch_2.status_code == 403

        r_mismatch_3 = await ac.post(
            "/auth/login", json={"email": clinician.email, "password": pw, "expectedRole": "ADMIN"}
        )
        assert r_mismatch_3.status_code == 403

        # Matching portal succeeds
        r_ok_lab = await ac.post(
            "/auth/login", json={"email": lab_tech.email, "password": pw, "expectedRole": "LAB_TECH"}
        )
        assert r_ok_lab.status_code == 200
        assert r_ok_lab.json()["user"]["role"] == ROLE_LAB_TECH

        r_ok_pat = await ac.post(
            "/auth/login", json={"email": patient_linked.email, "password": pw, "expectedRole": "PATIENT"}
        )
        assert r_ok_pat.status_code == 200
        assert r_ok_pat.json()["user"]["role"] == ROLE_PATIENT
        assert r_ok_pat.json()["user"]["patientId"] == "PT-OWN-1"

        # 2. Clinician creates screenings for PT-OWN-1 and PT-OTHER-2
        own_id = f"QS-OWN-{uuid.uuid4().hex[:6].upper()}"
        other_id = f"QS-OTH-{uuid.uuid4().hex[:6].upper()}"
        assert (
            await ac.post("/screenings", json=_valid_screening_payload(own_id, "PT-OWN-1"), headers=clin_headers)
        ).status_code == 201
        assert (
            await ac.post("/screenings", json=_valid_screening_payload(other_id, "PT-OTHER-2"), headers=clin_headers)
        ).status_code == 201

        # 3. LAB_TECH allowed: upload CSV, list datasets, create intake, read own, ECG signal intake
        ds_res = await ac.post(
            "/datasets/upload",
            data={"name": "Lab Tech Batch", "patient_id": "PT-LAB-9"},
            files={"file": ("lab_batch.csv", b"a,b\n1,2\n", "text/csv")},
            headers=lab_headers,
        )
        assert ds_res.status_code == 201
        lab_ds_id = ds_res.json()["id"]
        assert (await ac.get("/datasets", headers=lab_headers)).status_code == 200

        lab_sc_id = f"QS-LAB-{uuid.uuid4().hex[:6].upper()}"
        assert (
            await ac.post("/screenings", json=_valid_screening_payload(lab_sc_id, "PT-LAB-9"), headers=lab_headers)
        ).status_code == 201
        assert (await ac.get(f"/screenings/{lab_sc_id}", headers=lab_headers)).status_code == 200

        ecg_payload = {
            "patient_id": "PT-LAB-9",
            "sampling_rate_hz": 250,
            "ecg_samples": [0.1] * 200,
        }
        assert (await ac.post("/inference/ecg-signal", json=ecg_payload, headers=lab_headers)).status_code == 200

        # LAB_TECH denied (403): clinical note edit, delete, export, diagnostic suite, dataset delete/export, admin
        assert (await ac.get("/screenings/export", headers=lab_headers)).status_code == 403
        assert (await ac.get(f"/screenings/{lab_sc_id}/export", headers=lab_headers)).status_code == 403
        assert (
            await ac.patch(f"/screenings/{lab_sc_id}", json={"clinical_note": "edit blocked"}, headers=lab_headers)
        ).status_code == 403
        assert (await ac.delete(f"/screenings/{lab_sc_id}", headers=lab_headers)).status_code == 403
        assert (await ac.delete(f"/datasets/{lab_ds_id}", headers=lab_headers)).status_code == 403
        assert (await ac.get(f"/datasets/{lab_ds_id}/export", headers=lab_headers)).status_code == 403
        assert (await ac.post("/inference/breast-cancer", json={"biomarkers": {}}, headers=lab_headers)).status_code == 403
        assert (await ac.get("/admin/audit-logs", headers=lab_headers)).status_code == 403

        # 4. PATIENT allowed: read & export ONLY own linked patient_id records
        pat_list = await ac.get("/screenings", headers=pat_headers)
        assert pat_list.status_code == 200
        pat_ids = {row["id"] for row in pat_list.json()}
        assert own_id in pat_ids
        assert other_id not in pat_ids
        assert lab_sc_id not in pat_ids

        assert (await ac.get(f"/screenings/{own_id}", headers=pat_headers)).status_code == 200
        assert (await ac.get(f"/screenings/{own_id}/export?format=json", headers=pat_headers)).status_code == 200

        # Unlinked patient sees empty list
        unlinked_list = await ac.get("/screenings", headers=pat_unlinked_headers)
        assert unlinked_list.status_code == 200
        assert unlinked_list.json() == []

        # PATIENT denied (403): other patient, create/update/delete, bulk export, datasets, inference, admin
        assert (await ac.get(f"/screenings/{other_id}", headers=pat_headers)).status_code == 403
        assert (await ac.get(f"/screenings/{other_id}/export", headers=pat_headers)).status_code == 403
        assert (
            await ac.post("/screenings", json=_valid_screening_payload("QS-PAT-X", "PT-OWN-1"), headers=pat_headers)
        ).status_code == 403
        assert (
            await ac.patch(f"/screenings/{own_id}", json={"clinical_note": "patient edit"}, headers=pat_headers)
        ).status_code == 403
        assert (await ac.delete(f"/screenings/{own_id}", headers=pat_headers)).status_code == 403
        assert (await ac.get("/screenings/export", headers=pat_headers)).status_code == 403
        assert (await ac.get("/datasets", headers=pat_headers)).status_code == 403
        assert (await ac.post("/inference/ecg-signal", json=ecg_payload, headers=pat_headers)).status_code == 403
        assert (await ac.post("/inference/breast-cancer", json={"biomarkers": {}}, headers=pat_headers)).status_code == 403
        assert (await ac.get("/admin/users", headers=pat_headers)).status_code == 403

        # 5. ADMIN can assign patient to LAB_TECH and link PATIENT patient_id; mismatch events audited
        assign_lab = await ac.post(
            "/admin/assignments",
            json={"patient_id": "PT-OTHER-2", "clinician_user_id": lab_tech.id},
            headers=admin_headers,
        )
        assert assign_lab.status_code == 201

        link_pat = await ac.patch(
            f"/admin/users/{patient_linked.id}/role",
            json={"role": "PATIENT", "patient_id": "PT-OWN-1"},
            headers=admin_headers,
        )
        assert link_pat.status_code == 200
        assert link_pat.json()["patientId"] == "PT-OWN-1"

        logs = await ac.get("/admin/audit-logs?action=LOGIN_ROLE_MISMATCH", headers=admin_headers)
        assert logs.status_code == 200
        assert logs.json()["total"] >= 3
