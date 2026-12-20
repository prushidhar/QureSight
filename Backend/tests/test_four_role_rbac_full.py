import uuid
from unittest.mock import patch

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select

from app.core import database as db_core
from app.core.config import settings
from app.core.security import (
    ROLE_ADMIN,
    ROLE_CLINICIAN,
    ROLE_LAB_TECH,
    ROLE_PATIENT,
    hash_password,
    normalize_role,
    role_external_name,
)
from app.main import app
from app.models.ecg_analysis import EcgAnalysisRecord
from app.models.user import User
from app.services.auth_service import AuthService


async def _mk_user(
    *,
    prefix: str,
    role: str = ROLE_PATIENT,
    password: str = "RoleTestPass@2026!",
    patient_id: str | None = None,
) -> tuple[User, dict[str, str]]:
    await db_core.ensure_db_initialized()
    email = f"{prefix}_{uuid.uuid4().hex[:8]}@quresight.org"
    async with db_core.AsyncSessionLocal() as db:
        u = User(
            email=email,
            username=prefix,
            full_name=f"User {prefix}",
            password_hash=hash_password(password),
            role=role,
            patient_id=patient_id,
            auth_provider="LOCAL",
            is_active=True,
            is_email_verified=True,
        )
        db.add(u)
        await db.commit()
        await db.refresh(u)
        access, _, _ = await AuthService.create_user_session(db, u, "pytest", "127.0.0.1")
        return u, {"Authorization": f"Bearer {access}"}


@pytest.mark.anyio
async def test_role_aliases_and_least_privilege_defaults():
    assert normalize_role("doctor") == ROLE_CLINICIAN
    assert normalize_role("lab_technician") == ROLE_LAB_TECH
    assert normalize_role("patient") == ROLE_PATIENT
    assert normalize_role("admin") == ROLE_ADMIN
    assert role_external_name("CLINICIAN") == "doctor"
    assert role_external_name("LAB_TECH") == "lab_technician"

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        # Self-registration defaults to PATIENT (least privilege)
        reg = await ac.post(
            "/auth/register",
            json={
                "email": f"self_pat_{uuid.uuid4().hex[:6]}@gmail.com",
                "password": "StrongPassword@2026",
                "fullName": "Self Registered Patient",
            },
        )
        assert reg.status_code == 201
        assert reg.json()["user"]["role"] == ROLE_PATIENT
        assert reg.json()["user"]["roleName"] == "patient"

        # Privilege escalation on /auth/login and /auth/firebase blocked with 403
        fb_claims = {
            "email": f"fb_new_{uuid.uuid4().hex[:6]}@gmail.com",
            "name": "Firebase Newcomer",
            "email_verified": True,
            "firebase": {"sign_in_provider": "password"},
        }
        with patch.object(settings, "FIREBASE_PROJECT_ID", "demo-quresight-proj"):
            with patch("google.oauth2.id_token.verify_firebase_token", return_value=fb_claims):
                fb_esc = await ac.post(
                    "/auth/firebase",
                    json={"idToken": "valid.fb.jwt", "role": "admin"},
                )
                assert fb_esc.status_code == 403

                # Valid Firebase login defaults new user to PATIENT and rejects wrong portal (doctor -> 403)
                fb_wrong_portal = await ac.post(
                    "/auth/firebase",
                    json={"idToken": "valid.fb.jwt", "expectedRole": "doctor"},
                )
                assert fb_wrong_portal.status_code == 403

                fb_ok = await ac.post(
                    "/auth/firebase",
                    json={"idToken": "valid.fb.jwt", "expectedRole": "patient"},
                )
                assert fb_ok.status_code == 200
                assert fb_ok.json()["user"]["role"] == ROLE_PATIENT
                assert fb_ok.json()["user"]["roleName"] == "patient"


@pytest.mark.anyio
async def test_admin_account_creation_activation_settings_security_and_performance():
    admin, admin_hdrs = await _mk_user(prefix="gov_admin", role=ROLE_ADMIN)
    pw = "StaffPass@2026!"

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        # 1. Admin creates doctor & lab_technician accounts using external aliases
        doc_email = f"created_doc_{uuid.uuid4().hex[:6]}@quresight.org"
        doc_res = await ac.post(
            "/admin/users",
            json={"email": doc_email, "fullName": "Dr. Created", "password": pw, "role": "doctor"},
            headers=admin_hdrs,
        )
        assert doc_res.status_code == 201
        assert doc_res.json()["role"] == ROLE_CLINICIAN
        assert doc_res.json()["roleName"] == "doctor"

        lab_email = f"created_lab_{uuid.uuid4().hex[:6]}@quresight.org"
        lab_res = await ac.post(
            "/admin/users",
            json={"email": lab_email, "fullName": "Tech Created", "password": pw, "role": "lab_technician"},
            headers=admin_hdrs,
        )
        assert lab_res.status_code == 201
        assert lab_res.json()["role"] == ROLE_LAB_TECH
        assert lab_res.json()["roleName"] == "lab_technician"
        lab_id = lab_res.json()["id"]

        # Created lab tech can log in via lab_technician portal alias
        login_lab = await ac.post(
            "/auth/login",
            json={"email": lab_email, "password": pw, "expectedRole": "lab_technician"},
        )
        assert login_lab.status_code == 200
        lab_token = login_lab.json()["accessToken"]
        lab_hdrs = {"Authorization": f"Bearer {lab_token}"}
        assert (await ac.get("/auth/me", headers=lab_hdrs)).status_code == 200

        # Non-admin denied on admin endpoints
        assert (await ac.post("/admin/users", json={"email": "x@y.com", "fullName": "X", "password": pw, "role": "patient"}, headers=lab_hdrs)).status_code == 403
        assert (await ac.get("/admin/security-events", headers=lab_hdrs)).status_code == 403
        assert (await ac.get("/admin/settings", headers=lab_hdrs)).status_code == 403
        assert (await ac.get("/admin/performance", headers=lab_hdrs)).status_code == 403

        # 2. Admin deactivates lab tech -> existing token immediately yields 401
        deact = await ac.patch(f"/admin/users/{lab_id}/status", json={"isActive": False}, headers=admin_hdrs)
        assert deact.status_code == 200
        assert deact.json()["isActive"] is False
        assert (await ac.get("/auth/me", headers=lab_hdrs)).status_code == 401

        # Self-deactivation blocked (403)
        assert (await ac.patch(f"/admin/users/{admin.id}/status", json={"isActive": False}, headers=admin_hdrs)).status_code == 403

        # Re-activate works
        react = await ac.patch(f"/admin/users/{lab_id}/status", json={"isActive": True}, headers=admin_hdrs)
        assert react.status_code == 200
        assert react.json()["isActive"] is True

        # 3. Security events, System settings, and App performance telemetry
        sec_res = await ac.get("/admin/security-events", headers=admin_hdrs)
        assert sec_res.status_code == 200
        assert "summary" in sec_res.json()

        cfg_get = await ac.get("/admin/settings", headers=admin_hdrs)
        assert cfg_get.status_code == 200
        cfg_patch = await ac.patch(
            "/admin/settings",
            json={"settings": {"maintenance_mode": "false", "rate_limit_auth_per_min": 20}},
            headers=admin_hdrs,
        )
        assert cfg_patch.status_code == 200

        perf_res = await ac.get("/admin/performance", headers=admin_hdrs)
        assert perf_res.status_code == 200
        assert perf_res.json()["totalRequests"] >= 1
        assert "dbPingMs" in perf_res.json()


@pytest.mark.anyio
async def test_end_to_end_lab_doctor_patient_approval_and_isolation_workflow():
    doc_a, doc_a_hdrs = await _mk_user(prefix="wf_doc_a", role=ROLE_CLINICIAN)
    _, doc_b_hdrs = await _mk_user(prefix="wf_doc_b", role=ROLE_CLINICIAN)
    lab_a, lab_a_hdrs = await _mk_user(prefix="wf_lab_a", role=ROLE_LAB_TECH)
    _, lab_b_hdrs = await _mk_user(prefix="wf_lab_b", role=ROLE_LAB_TECH)
    pat_1_id = f"PT-WF-{uuid.uuid4().hex[:6].upper()}"
    _, pat_1_hdrs = await _mk_user(prefix="wf_pat_1", role=ROLE_PATIENT, patient_id=pat_1_id)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        # 1. Doctor A orders a lab request assigned to Lab Tech A
        req_res = await ac.post(
            "/lab/requests",
            json={
                "patientId": pat_1_id,
                "patientName": "Workflow Patient",
                "testType": "CKD Renal Panel",
                "assignedLabTechId": lab_a.id,
            },
            headers=doc_a_hdrs,
        )
        assert req_res.status_code == 201
        req_id = req_res.json()["id"]

        # Unassigned Lab Tech B cannot view, update, validate, or submit
        assert (await ac.get(f"/lab/requests/{req_id}", headers=lab_b_hdrs)).status_code == 403
        assert (
            await ac.patch(f"/lab/requests/{req_id}/results", json={"labResults": {"creatinine": 1.1}}, headers=lab_b_hdrs)
        ).status_code == 403

        # Lab Tech A enters results, validates, and submits to Doctor A
        upd = await ac.patch(
            f"/lab/requests/{req_id}/results",
            json={"labResults": {"serum_creatinine": 1.3, "hemoglobin": 13.5}, "technicianNotes": "Sample clear"},
            headers=lab_a_hdrs,
        )
        assert upd.status_code == 200

        # Cannot submit before validation
        assert (await ac.post(f"/lab/requests/{req_id}/submit", json={}, headers=lab_a_hdrs)).status_code == 422

        val = await ac.post(f"/lab/requests/{req_id}/validate", json={"validationNotes": "QC passed"}, headers=lab_a_hdrs)
        assert val.status_code == 200
        assert val.json()["validationStatus"] == "valid"

        sub = await ac.post(f"/lab/requests/{req_id}/submit", json={}, headers=lab_a_hdrs)
        assert sub.status_code == 200
        assert sub.json()["status"] == "submitted_to_doctor"

        # Before doctor approval, patient does NOT see this lab report
        assert (await ac.get("/lab/my-reports", headers=pat_1_hdrs)).json() == []
        assert (await ac.get(f"/lab/my-reports/{req_id}", headers=pat_1_hdrs)).status_code == 403

        # Doctor B (unassigned) cannot review; Doctor A approves -> Patient can view
        assert (await ac.post(f"/lab/requests/{req_id}/review", json={"doctorApproved": True}, headers=doc_b_hdrs)).status_code == 403
        rev = await ac.post(
            f"/lab/requests/{req_id}/review",
            json={"doctorApproved": True, "doctorReviewNotes": "Normal renal panel"},
            headers=doc_a_hdrs,
        )
        assert rev.status_code == 200
        assert rev.json()["doctorApproved"] is True

        # Locked from further Lab Tech edits once doctor-reviewed
        assert (
            await ac.patch(f"/lab/requests/{req_id}/results", json={"labResults": {"serum_creatinine": 9.9}}, headers=lab_a_hdrs)
        ).status_code == 403

        pat_labs = await ac.get("/lab/my-reports", headers=pat_1_hdrs)
        assert pat_labs.status_code == 200
        assert any(r["id"] == req_id for r in pat_labs.json())

        # 2. Lab Tech creates a draft screening -> NOT doctor_approved -> hidden from Patient until Doctor approves
        draft_id = f"QS-DRF-{uuid.uuid4().hex[:6].upper()}"
        # Lab Tech attempting doctorApproved=True is blocked (403)
        assert (
            await ac.post(
                "/screenings",
                json={
                    "id": draft_id,
                    "patientId": pat_1_id,
                    "quantumPrediction": "Pending",
                    "quantumConfidence": 50,
                    "classicalPrediction": "Pending",
                    "classicalConfidence": 50,
                    "riskLevel": "Borderline",
                    "doctorApproved": True,
                },
                headers=lab_a_hdrs,
            )
        ).status_code == 403

        draft_res = await ac.post(
            "/screenings",
            json={
                "id": draft_id,
                "patientId": pat_1_id,
                "quantumPrediction": "Pending",
                "quantumConfidence": 50,
                "classicalPrediction": "Pending",
                "classicalConfidence": 50,
                "riskLevel": "Borderline",
            },
            headers=lab_a_hdrs,
        )
        assert draft_res.status_code == 201
        assert draft_res.json()["doctorApproved"] is False

        # Patient cannot view or export unapproved screening
        assert all(s["id"] != draft_id for s in (await ac.get("/screenings", headers=pat_1_hdrs)).json())
        assert (await ac.get(f"/screenings/{draft_id}", headers=pat_1_hdrs)).status_code == 403
        assert (await ac.get(f"/screenings/{draft_id}/export", headers=pat_1_hdrs)).status_code == 403

        # Doctor A creates an approved screening and views patient medical history; Doctor B blocked
        appr_id = f"QS-APR-{uuid.uuid4().hex[:6].upper()}"
        assert (
            await ac.post(
                "/screenings",
                json={
                    "id": appr_id,
                    "patientId": pat_1_id,
                    "quantumPrediction": "Benign",
                    "quantumConfidence": 92.0,
                    "classicalPrediction": "Benign",
                    "classicalConfidence": 95.0,
                    "riskLevel": "Low",
                },
                headers=doc_a_hdrs,
            )
        ).status_code == 201

        assert any(s["id"] == appr_id for s in (await ac.get("/screenings", headers=pat_1_hdrs)).json())
        assert (await ac.get(f"/clinical/patients/{pat_1_id}/history", headers=doc_a_hdrs)).status_code == 200
        assert (await ac.get(f"/clinical/patients/{pat_1_id}/history", headers=doc_b_hdrs)).status_code == 403

        # 3. Patient ECG approval gate & permitted profile update
        ecg_id = f"ECG-WF-{uuid.uuid4().hex[:6].upper()}"
        async with db_core.AsyncSessionLocal() as db:
            db.add(
                EcgAnalysisRecord(
                    id=ecg_id,
                    user_id=doc_a.id,
                    patient_id=pat_1_id,
                    record_id="100",
                    predicted_rhythm="Normal Sinus Rhythm",
                    is_abnormal=False,
                    risk_score=12.0,
                    confidence_pct=96.0,
                    total_beats=12,
                    normal_beats=12,
                    abnormal_beats=0,
                    heart_rate_bpm=72.0,
                    doctor_approved=False,
                )
            )
            await db.commit()

        # Unapproved ECG hidden from patient; Doctor A approves -> Patient can list & export
        assert (await ac.get("/ecg/my-reports", headers=pat_1_hdrs)).json() == []
        assert (await ac.get(f"/ecg/my-reports/{ecg_id}", headers=pat_1_hdrs)).status_code == 403
        assert (await ac.post(f"/ecg/uploads/{ecg_id}/approve", headers=doc_a_hdrs)).status_code == 200
        assert len((await ac.get("/ecg/my-reports", headers=pat_1_hdrs)).json()) == 1
        assert (await ac.get(f"/ecg/my-reports/{ecg_id}/export", headers=pat_1_hdrs)).status_code == 200

        # Patient updates permitted personal info; role/patientId update blocked (403)
        prof_ok = await ac.patch(
            "/users/me",
            json={"fullName": "Updated Patient Name", "phone": "+91-9876543210"},
            headers=pat_1_hdrs,
        )
        assert prof_ok.status_code == 200
        assert prof_ok.json()["fullName"] == "Updated Patient Name"
        assert prof_ok.json()["phone"] == "+91-9876543210"

        assert (
            await ac.patch("/users/me", json={"patientId": "PT-HIJACK"}, headers=pat_1_hdrs)
        ).status_code == 403


@pytest.mark.anyio
async def test_bootstrap_admin_from_env_and_firebase_verified_only(monkeypatch):
    await db_core.ensure_db_initialized()
    admin_email = f"boot-admin-{uuid.uuid4().hex[:6]}@quresight.org"
    admin_pwd = "SecureAdmin!2026"

    # Unverified Firebase email_verified=False must NEVER become ADMIN even if email matches env
    monkeypatch.setenv("BOOTSTRAP_ADMIN_EMAIL", admin_email)
    async with db_core.AsyncSessionLocal() as db:
        ext_unverified = await AuthService._upsert_external_user_and_session(
            db=db,
            email=admin_email,
            name="Boot Candidate",
            picture=None,
            auth_provider="FIREBASE",
            email_verified=True,
            provider_verified_email=False,
        )
        assert ext_unverified.user.role == "PATIENT"

    # Startup bootstrap with BOOTSTRAP_ADMIN_EMAIL + BOOTSTRAP_ADMIN_PASSWORD promotes to ADMIN
    monkeypatch.setenv("BOOTSTRAP_ADMIN_PASSWORD", admin_pwd)
    async with db_core.AsyncSessionLocal() as db:
        await AuthService.ensure_bootstrap_admin(db)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        res = await ac.post(
            "/auth/login",
            json={"email": admin_email, "password": admin_pwd, "expectedRole": "ADMIN"},
        )
        assert res.status_code == 200
        assert res.json()["user"]["role"] == "ADMIN"


@pytest.mark.anyio
async def test_audit_filters_account_approval_and_admin_activity_logs():
    from datetime import datetime, timezone
    from app.models.admin_activity_log import AdminActivityLog

    admin, admin_hdrs = await _mk_user(prefix="adm_gov", role=ROLE_ADMIN)
    patient, pat_hdrs = await _mk_user(prefix="pat_gov", role=ROLE_PATIENT, patient_id="PT-GOV-1")

    doc_email = f"pending_doc_{uuid.uuid4().hex[:6]}@quresight.org"
    lab_email = f"pending_lab_{uuid.uuid4().hex[:6]}@quresight.org"
    staff_pwd = "StaffPass@2026!"

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        # Self-requesting ADMIN must be rejected (403)
        esc = await ac.post(
            "/auth/register",
            json={
                "email": f"esc_{uuid.uuid4().hex[:6]}@quresight.org",
                "password": staff_pwd,
                "fullName": "Escalation Attacker",
                "requestedRole": "admin",
            },
        )
        assert esc.status_code == 403

        # Doctor and Lab Tech register -> PENDING inactive accounts, no tokens
        doc_reg = await ac.post(
            "/auth/register",
            json={
                "email": doc_email,
                "password": staff_pwd,
                "fullName": "Dr. Kavya Pending",
                "requestedRole": "doctor",
                "professionalLicense": "MD-99120",
                "department": "Cardiology",
            },
        )
        assert doc_reg.status_code == 201
        doc_body = doc_reg.json()
        assert doc_body["pendingApproval"] is True
        assert doc_body["accessToken"] == ""
        assert doc_body["user"]["approvalStatus"] == "PENDING"
        assert doc_body["user"]["isActive"] is False
        doc_id = doc_body["user"]["id"]

        lab_reg = await ac.post(
            "/auth/register",
            json={
                "email": lab_email,
                "password": staff_pwd,
                "fullName": "Rohan Lab Pending",
                "requestedRole": "lab_technician",
                "professionalLicense": "MLT-7712",
                "department": "Hematology",
            },
        )
        assert lab_reg.status_code == 201
        lab_id = lab_reg.json()["user"]["id"]

        # Unapproved accounts cannot sign in or access protected modules
        assert (
            await ac.post("/auth/login", json={"email": doc_email, "password": staff_pwd})
        ).status_code == 403
        assert (await ac.get("/admin/approvals", headers=pat_hdrs)).status_code == 403
        assert (await ac.get("/admin/activity-logs", headers=pat_hdrs)).status_code == 403
        assert (await ac.post(f"/admin/approvals/{doc_id}/approve", headers=pat_hdrs)).status_code == 403

        # Admin lists approvals, filters, and inspects details
        queue = await ac.get("/admin/approvals?status=PENDING&search=Kavya&role=doctor", headers=admin_hdrs)
        assert queue.status_code == 200
        q_json = queue.json()
        assert q_json["counts"]["pending"] >= 2
        assert any(item["id"] == doc_id for item in q_json["items"])

        detail = await ac.get(f"/admin/approvals/{doc_id}", headers=admin_hdrs)
        assert detail.status_code == 200
        assert detail.json()["professionalLicense"] == "MD-99120"

        # Approve Doctor -> activates account and allows login
        appr = await ac.post(
            f"/admin/approvals/{doc_id}/approve",
            json={"notes": "Medical license verified"},
            headers=admin_hdrs,
        )
        assert appr.status_code == 200
        assert appr.json()["approvalStatus"] == "APPROVED"
        assert appr.json()["isActive"] is True
        assert appr.json()["role"] == ROLE_CLINICIAN

        doc_login = await ac.post(
            "/auth/login",
            json={"email": doc_email, "password": staff_pwd, "expectedRole": "doctor"},
        )
        assert doc_login.status_code == 200
        doc_token = doc_login.json()["accessToken"]
        assert (
            await ac.get("/clinical/patients", headers={"Authorization": f"Bearer {doc_token}"})
        ).status_code == 200

        # Reject Lab Tech -> remains inactive and blocked from login
        rej = await ac.post(
            f"/admin/approvals/{lab_id}/reject",
            json={"notes": "Invalid credential ID"},
            headers=admin_hdrs,
        )
        assert rej.status_code == 200
        assert rej.json()["approvalStatus"] == "REJECTED"
        assert rej.json()["isActive"] is False
        assert (
            await ac.post("/auth/login", json={"email": lab_email, "password": staff_pwd})
        ).status_code == 403

        # Admin user create, role change, suspend, activate, settings change, and user delete
        temp_email = f"temp_del_{uuid.uuid4().hex[:6]}@quresight.org"
        created = await ac.post(
            "/admin/users",
            json={
                "email": temp_email,
                "fullName": "Temp Staff",
                "password": staff_pwd,
                "role": "patient",
            },
            headers=admin_hdrs,
        )
        assert created.status_code == 201
        temp_id = created.json()["id"]

        assert (
            await ac.patch(f"/admin/users/{temp_id}/role", json={"role": "doctor"}, headers=admin_hdrs)
        ).status_code == 200
        assert (
            await ac.patch(f"/admin/users/{temp_id}/status", json={"isActive": False}, headers=admin_hdrs)
        ).status_code == 200
        assert (
            await ac.patch(f"/admin/users/{temp_id}/status", json={"isActive": True}, headers=admin_hdrs)
        ).status_code == 200
        assert (
            await ac.patch(
                "/admin/settings",
                json={"settings": {"maintenance_mode": "false"}},
                headers=admin_hdrs,
            )
        ).status_code == 200
        assert (await ac.delete(f"/admin/users/{temp_id}", headers=admin_hdrs)).status_code == 204
        # Self-delete blocked
        assert (await ac.delete(f"/admin/users/{admin.id}", headers=admin_hdrs)).status_code == 403

        # Audit Trail filters: partial action, role alias, outcome, resource substring
        audit_filtered = await ac.get(
            "/admin/audit-logs?action=approve&outcome=success&actor_role=admin&resource_type=user",
            headers=admin_hdrs,
        )
        assert audit_filtered.status_code == 200
        af_json = audit_filtered.json()
        assert af_json["total"] >= len(af_json["items"]) >= 1
        assert any(item["action"] == "ACCOUNT_APPROVE" for item in af_json["items"])

        # Read-only Admin Activity Logs filters + newest-first ordering
        today_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        act_res = await ac.get(
            f"/admin/activity-logs?admin_email={admin.email}&date={today_str}&limit=50",
            headers=admin_hdrs,
        )
        assert act_res.status_code == 200
        act_items = act_res.json()["items"]
        recorded_actions = {item["action"] for item in act_items}
        for expected_action in (
            "ACCOUNT_APPROVE",
            "ACCOUNT_REJECT",
            "USER_CREATE",
            "ROLE_CHANGE",
            "PERMISSION_CHANGE",
            "ACCOUNT_SUSPEND",
            "ACCOUNT_ACTIVATE",
            "SYSTEM_SETTINGS_CHANGE",
            "USER_DELETE",
        ):
            assert expected_action in recorded_actions

        # Verify read-only HTTP methods are absent (405) and ORM modification raises RuntimeError
        assert (await ac.delete("/admin/activity-logs", headers=admin_hdrs)).status_code == 405
        assert (await ac.patch("/admin/activity-logs", json={}, headers=admin_hdrs)).status_code == 405

    first_id = act_items[0]["id"]
    async with db_core.AsyncSessionLocal() as db:
        row = (await db.execute(select(AdminActivityLog).where(AdminActivityLog.id == first_id))).scalar_one()
        row.details = "tampered"
        with pytest.raises(RuntimeError, match="read-only"):
            await db.flush()
        await db.rollback()
        await db.delete(row)
        with pytest.raises(RuntimeError, match="read-only"):
            await db.flush()
        await db.rollback()


@pytest.mark.anyio
async def test_google_firebase_doctor_request_requires_admin_approval():
    admin, admin_hdrs = await _mk_user(prefix="adm_gdoc", role=ROLE_ADMIN)
    google_email = f"g_doc_{uuid.uuid4().hex[:6]}@gmail.com"
    fake_claims = {
        "email": google_email,
        "name": "Dr. Google Applicant",
        "email_verified": True,
        "firebase": {"sign_in_provider": "google.com"},
    }

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        with patch("app.services.auth_service.AuthService.verify_firebase_id_token", return_value=fake_claims):
            # 1. Existing patient or first-time Google login on Doctor portal creates PENDING request
            first = await ac.post(
                "/auth/firebase",
                json={
                    "idToken": "mock-firebase-token",
                    "expectedRole": "doctor",
                    "requestedRole": "doctor",
                },
            )
            assert first.status_code == 200
            body = first.json()
            assert body["pendingApproval"] is True
            assert body["accessToken"] == ""
            assert "no Doctor / Clinician permissions" in body["message"]
            doc_id = body["user"]["id"]

            # 2. Details appear in Admin Account Approval queue
            queue = await ac.get(f"/admin/approvals?status=PENDING&search={google_email}", headers=admin_hdrs)
            assert queue.status_code == 200
            assert any(item["id"] == doc_id and item["requestedRole"] == ROLE_CLINICIAN for item in queue.json()["items"])

            # 3. Admin approves -> user can now sign in with Google into Doctor portal
            appr = await ac.post(f"/admin/approvals/{doc_id}/approve", json={"notes": "Approved Google doctor"}, headers=admin_hdrs)
            assert appr.status_code == 200
            assert appr.json()["role"] == ROLE_CLINICIAN
            assert appr.json()["isActive"] is True

            second = await ac.post(
                "/auth/firebase",
                json={
                    "idToken": "mock-firebase-token",
                    "expectedRole": "doctor",
                    "requestedRole": "doctor",
                },
            )
            assert second.status_code == 200
            second_body = second.json()
            assert second_body["pendingApproval"] is False
            assert second_body["user"]["role"] == ROLE_CLINICIAN
            assert len(second_body["accessToken"]) > 10

