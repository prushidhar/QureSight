"""
R4 Role-Based Access Control (RBAC), Ownership Isolation,
ID-Substitution Prevention, and Privacy-Conscious Audit Tests (4-Role Model).
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from tests.conftest import create_user_and_token


VALID_CKD_PAYLOAD = {
    "age": 52.0,
    "blood_pressure": 80.0,
    "specific_gravity": 1.020,
    "albumin": 0.0,
    "blood_glucose_random": 115.0,
    "blood_urea": 36.0,
    "serum_creatinine": 1.1,
    "hemoglobin": 14.8,
}


def _sample_screening_payload(patient_id: str = "PAT-ISO-001", **extra) -> dict:
    base = {
        "patientId": patient_id,
        "patientName": "Confidential Secret Patient Name",
        "diseaseType": "Chronic Kidney Disease (CKD)",
        "quantumPrediction": "CKD",
        "quantumConfidence": 91.5,
        "classicalPrediction": "CKD",
        "classicalConfidence": 89.2,
        "riskLevel": "HIGH",
        "riskScore": 84.0,
        "inputFeatures": {"serum_creatinine": 4.2, "hemoglobin": 8.9},
    }
    base.update(extra)
    return base


@pytest.mark.anyio
async def test_unauthenticated_requests_rejected_401(api_client):
    protected_gets = [
        "/screenings",
        "/screenings/export",
        "/ecg/status",
        "/ecg/records",
        "/ecg/uploads",
        "/datasets",
        "/admin/users",
        "/admin/audit-logs",
    ]
    for path in protected_gets:
        r = await api_client.get(path)
        assert r.status_code == 401, f"GET {path} unexpectedly returned {r.status_code}"

    protected_posts = [
        ("/inference/chronic-kidney", VALID_CKD_PAYLOAD),
        ("/screenings", _sample_screening_payload()),
        ("/ecg/analyze", {"signal_mv": [0.1] * 400}),
    ]
    for path, body in protected_posts:
        r = await api_client.post(path, json=body)
        assert r.status_code == 401, f"POST {path} unexpectedly returned {r.status_code}"


@pytest.mark.anyio
async def test_cross_user_screening_ownership_and_id_substitution(api_client):
    user_a, headers_a = await create_user_and_token(
        role="CLINICIAN", full_name="Clinician Alice"
    )
    _, headers_b = await create_user_and_token(
        role="CLINICIAN", full_name="Clinician Bob"
    )

    # Alice creates a screening
    res_a = await api_client.post(
        "/screenings",
        json=_sample_screening_payload(patient_id="ALICE-PAT-1", id="QS-ALICE-0001"),
        headers=headers_a,
    )
    assert res_a.status_code == 201
    scr_a = res_a.json()
    assert scr_a["userId"] == user_a.id

    # Bob's list query must NEVER return global latest records or Alice's records
    list_b = await api_client.get("/screenings", headers=headers_b)
    assert list_b.status_code == 200
    assert list_b.json() == []

    # Bob trying to access/mutate/export/delete Alice's screening ID directly must fail cleanly with 403
    for method, url, kwargs in [
        ("GET", "/screenings/QS-ALICE-0001", {}),
        ("GET", "/screenings/QS-ALICE-0001/report", {}),
        ("PATCH", "/screenings/QS-ALICE-0001", {"json": {"clinicalNote": "Hijacked"}}),
        ("DELETE", "/screenings/QS-ALICE-0001", {}),
    ]:
        r = await api_client.request(method, url, headers=headers_b, **kwargs)
        assert r.status_code == 403, f"Expected 403 for {method} {url}, got {r.status_code}"
        assert "Confidential Secret Patient Name" not in r.text

    # Bob attempting ID collision on POST /screenings must fail 403 (prevent overwrite)
    res_collision = await api_client.post(
        "/screenings",
        json=_sample_screening_payload(patient_id="BOB-HIJACK", id="QS-ALICE-0001"),
        headers=headers_b,
    )
    assert res_collision.status_code == 403

    # Bob attempting client-supplied user_id / role spoofing must fail 403
    res_spoof_user = await api_client.post(
        "/screenings",
        json=_sample_screening_payload(patient_id="SPOOF-1", user_id=user_a.id),
        headers=headers_b,
    )
    assert res_spoof_user.status_code == 403

    res_spoof_role = await api_client.post(
        "/screenings",
        json=_sample_screening_payload(patient_id="SPOOF-2", role="ADMIN"),
        headers=headers_b,
    )
    assert res_spoof_role.status_code == 403

    # Bob's own export must contain zero of Alice's rows
    export_b = await api_client.get("/screenings/export?format=json", headers=headers_b)
    assert export_b.status_code == 200
    assert json.loads(export_b.text) == {"count": 0, "records": []}

    # Alice can read/patch/report her own record cleanly
    patch_a = await api_client.patch(
        "/screenings/QS-ALICE-0001", json={"clinicalNote": "Reviewed nephrology panel"}, headers=headers_a
    )
    assert patch_a.status_code == 200
    assert patch_a.json()["clinicalNote"] == "Reviewed nephrology panel"


@pytest.mark.anyio
async def test_role_escalation_rejected_on_register_and_profile_update(api_client, clinician_headers):
    reg_res = await api_client.post(
        "/auth/register",
        json={
            "email": "attacker_escalate@gmail.com",
            "password": "StrongPassword!2026",
            "role": "ADMIN",
        },
    )
    assert reg_res.status_code == 403

    prof_res = await api_client.patch(
        "/users/me",
        json={"fullName": "Normal Name", "role": "ADMIN"},
        headers=clinician_headers,
    )
    assert prof_res.status_code == 403


@pytest.mark.anyio
async def test_four_role_ecg_and_least_privilege_audit_matrix(api_client):
    clinician_user, clin_headers = await create_user_and_token(
        role="CLINICIAN", full_name="Dr Clinician"
    )
    lab_user, lab_headers = await create_user_and_token(
        role="LAB_TECH", full_name="Lab Technician"
    )
    _, patient_headers = await create_user_and_token(
        role="PATIENT", patient_id="PAT-MATRIX-1", full_name="Portal Patient"
    )
    _, adm_headers = await create_user_and_token(
        role="ADMIN", full_name="System Admin"
    )

    # 1. LAB_TECH allowed: ECG signal status & intake analysis + de-identified benchmarks
    assert (await api_client.get("/ecg/status", headers=lab_headers)).status_code == 200
    assert (await api_client.get("/benchmarks/summary")).status_code == 200

    from models_v1.ecg_signal.mitdb_loader import DEFAULT_CACHE_DIR, get_cached_records

    cached = get_cached_records(cache_dir=DEFAULT_CACHE_DIR, candidate_records=("100",))
    ecg_payload = (
        {"record_id": "100", "start_sec": 0.0, "duration_sec": 8.0, "save_record": True}
        if "100" in cached
        else {"signal_mv": [0.0] * 400, "sampling_rate_hz": 360.0, "save_record": True}
    )
    ecg_res = await api_client.post("/ecg/analyze", json=ecg_payload, headers=lab_headers)
    assert ecg_res.status_code == 200
    saved_ecg_id = ecg_res.json()["saved_analysis_id"]
    assert saved_ecg_id

    # Cross-user ECG access by clinician must be denied (403)
    assert (await api_client.get(f"/ecg/uploads/{saved_ecg_id}", headers=clin_headers)).status_code == 403
    assert (await api_client.get(f"/ecg/uploads/{saved_ecg_id}/export", headers=clin_headers)).status_code == 403

    # 2. LAB_TECH denied diagnosis inference, exports, deletes, and admin APIs
    for method, path, body in [
        ("POST", "/inference/chronic-kidney", VALID_CKD_PAYLOAD),
        ("GET", "/screenings/export", None),
        ("GET", "/admin/users", None),
        ("GET", "/admin/audit-logs", None),
    ]:
        resp = await api_client.request(method, path, headers=lab_headers, json=body)
        assert resp.status_code == 403, f"LAB_TECH unexpectedly got {resp.status_code} on {method} {path}"

    # 3. PATIENT denied ECG signal intake, clinical inference, and admin APIs
    for method, path, body in [
        ("GET", "/ecg/status", None),
        ("POST", "/inference/chronic-kidney", VALID_CKD_PAYLOAD),
        ("GET", "/admin/users", None),
    ]:
        resp = await api_client.request(method, path, headers=patient_headers, json=body)
        assert resp.status_code == 403, f"PATIENT unexpectedly got {resp.status_code} on {method} {path}"

    # 4. CLINICIAN allowed inference & screenings, denied admin APIs
    assert (await api_client.post("/inference/chronic-kidney", json=VALID_CKD_PAYLOAD, headers=clin_headers)).status_code == 200
    assert (await api_client.get("/admin/users", headers=clin_headers)).status_code == 403
    assert (
        await api_client.patch(
            f"/admin/users/{clinician_user.id}/role",
            json={"role": "ADMIN"},
            headers=clin_headers,
        )
    ).status_code == 403

    # 5. ADMIN denied raw patient screenings/ECG/inference, allowed governance & append-only audit logs
    assert (await api_client.get("/screenings", headers=adm_headers)).status_code == 403
    assert (await api_client.get("/ecg/status", headers=adm_headers)).status_code == 403
    assert (await api_client.post("/inference/chronic-kidney", json=VALID_CKD_PAYLOAD, headers=adm_headers)).status_code == 403

    promote = await api_client.patch(
        f"/admin/users/{lab_user.id}/role",
        json={"role": "CLINICIAN"},
        headers=adm_headers,
    )
    assert promote.status_code == 200
    assert promote.json()["role"] == "CLINICIAN"

    logs_resp = await api_client.get("/admin/audit-logs?limit=100", headers=adm_headers)
    assert logs_resp.status_code == 200
    body = logs_resp.json()
    items = body["items"]
    assert len(items) > 0
    actions = {entry["action"] for entry in items}
    assert "ACCESS_DENIED" in actions
    assert "ROLE_CHANGE" in actions

    serialized_logs = json.dumps(items)
    assert "Confidential Secret Patient Name" not in serialized_logs
    assert "Bearer " not in serialized_logs
    assert "serum_creatinine" not in serialized_logs


@pytest.mark.anyio
async def test_admin_patient_registry_live_counts_zero_phi_and_enriched_assignments(
    api_client,
):
    clin_a, headers_a = await create_user_and_token(role="CLINICIAN", full_name="Dr Live Owner")
    clin_b, headers_b = await create_user_and_token(role="CLINICIAN", full_name="Dr Live Assignee")
    _, lab_headers = await create_user_and_token(role="LAB_TECH", full_name="Lab Live Tech")
    _, patient_headers = await create_user_and_token(
        role="PATIENT", patient_id="PT-LIVE-DIR-01", full_name="Sensitive Patient Alpha"
    )
    admin_user, adm_headers = await create_user_and_token(role="ADMIN", full_name="Gov Admin Live")

    # Seed real screening under clinician A with sensitive name that must NEVER appear in admin directory
    scr = await api_client.post(
        "/screenings",
        json={
            "patientId": "PT-LIVE-DIR-01",
            "patientName": "Sensitive Patient Alpha",
            "diseaseType": "Chronic Kidney Disease (CKD)",
            "quantumPrediction": "CKD Indicated",
            "quantumConfidence": 82.0,
            "classicalPrediction": "CKD Indicated",
            "classicalConfidence": 86.0,
            "riskLevel": "High",
        },
        headers=headers_a,
    )
    assert scr.status_code == 201
    scr_id = scr.json()["id"]

    # Non-admin roles must be denied (403)
    for hdrs in (headers_a, lab_headers, patient_headers):
        assert (await api_client.get("/admin/patient-registry", headers=hdrs)).status_code == 403

    # Admin reads live non-PHI directory
    reg = await api_client.get("/admin/patient-registry", headers=adm_headers)
    assert reg.status_code == 200
    assert "Sensitive Patient Alpha" not in reg.text
    assert "CKD Indicated" not in reg.text
    rows = {r["patientId"]: r for r in reg.json()}
    assert "PT-LIVE-DIR-01" in rows
    entry = rows["PT-LIVE-DIR-01"]
    assert entry["screeningsCount"] >= 1
    assert entry["linkedPatientAccount"] is True
    assert entry["assignedStaffCount"] == 0

    # Before assignment, clinician B cannot view screening owned by clinician A
    assert (await api_client.get(f"/screenings/{scr_id}", headers=headers_b)).status_code == 403

    # Admin creates live assignment -> enriched response with staff & admin display names
    asgn = await api_client.post(
        "/admin/assignments",
        json={"patient_id": "PT-LIVE-DIR-01", "clinician_user_id": clin_b.id},
        headers=adm_headers,
    )
    assert asgn.status_code == 201
    asgn_data = asgn.json()
    assert asgn_data["clinicianName"] == "Dr Live Assignee"
    assert asgn_data["clinicianRole"] == "CLINICIAN"
    assert asgn_data["assignedByName"] == "Gov Admin Live"
    assert asgn_data["assignedByUserId"] == admin_user.id

    # Registry count reflects assignment immediately
    reg_after = {r["patientId"]: r for r in (await api_client.get("/admin/patient-registry", headers=adm_headers)).json()}
    assert reg_after["PT-LIVE-DIR-01"]["assignedStaffCount"] == 1

    # Clinician B can now access assigned patient's screening
    assert (await api_client.get(f"/screenings/{scr_id}", headers=headers_b)).status_code == 200

    # Revoke assignment -> immediate 403 again for clinician B
    assert (await api_client.delete(f"/admin/assignments/{asgn_data['id']}", headers=adm_headers)).status_code == 204
    assert (await api_client.get(f"/screenings/{scr_id}", headers=headers_b)).status_code == 403
    assert clin_a.id != clin_b.id
