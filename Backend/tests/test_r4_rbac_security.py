"""
R4 Role-Based Access Control (RBAC), Multi-Tenant Ownership,
ID-Substitution Prevention, and Privacy-Conscious Audit Tests.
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
        role="CLINICIAN", organization_id="org-alpha", full_name="Clinician Alice"
    )
    user_b, headers_b = await create_user_and_token(
        role="CLINICIAN", organization_id="org-alpha", full_name="Clinician Bob"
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
    assert scr_a["organizationId"] == "org-alpha"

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

    # Bob attempting client-supplied user_id / organization_id spoofing must fail 422
    res_spoof_user = await api_client.post(
        "/screenings",
        json=_sample_screening_payload(patient_id="SPOOF-1", user_id=user_a.id),
        headers=headers_b,
    )
    assert res_spoof_user.status_code == 422

    res_spoof_org = await api_client.post(
        "/screenings",
        json=_sample_screening_payload(patient_id="SPOOF-2", organization_id="org-beta"),
        headers=headers_b,
    )
    assert res_spoof_org.status_code == 422

    # Bob's own export must contain zero of Alice's rows
    export_b = await api_client.get("/screenings/export?fmt=json", headers=headers_b)
    assert export_b.status_code == 200
    assert json.loads(export_b.text) == {"count": 0, "records": []}

    # Alice can read/patch/export her own record cleanly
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
    assert reg_res.status_code == 422

    prof_res = await api_client.patch(
        "/users/me",
        json={"fullName": "Normal Name", "role": "ADMIN"},
        headers=clinician_headers,
    )
    assert prof_res.status_code == 422


@pytest.mark.anyio
async def test_role_matrix_researcher_vs_clinician_vs_admin(api_client):
    clinician_user, clin_headers = await create_user_and_token(
        role="CLINICIAN", organization_id="org-hospital-1", full_name="Dr Clinician"
    )
    researcher_user, res_headers = await create_user_and_token(
        role="RESEARCHER", organization_id="org-hospital-1", full_name="Dr Researcher"
    )
    admin_user, adm_headers = await create_user_and_token(
        role="ADMIN", organization_id="org-hospital-1", full_name="Hospital Admin"
    )
    other_org_admin, other_adm_headers = await create_user_and_token(
        role="ADMIN", organization_id="org-hospital-2", full_name="Other Org Admin"
    )

    # 1. RESEARCHER allowed: ECG research + de-identified benchmarks
    assert (await api_client.get("/ecg/status", headers=res_headers)).status_code == 200
    assert (await api_client.get("/benchmarks/summary")).status_code == 200

    # Researcher analyzes real cached PhysioNet MIT-BIH record (or falls back cleanly to zero-baseline array if uncached)
    from models_v1.ecg_signal.mitdb_loader import DEFAULT_CACHE_DIR, get_cached_records

    cached = get_cached_records(cache_dir=DEFAULT_CACHE_DIR, candidate_records=("100",))
    ecg_payload = (
        {"record_id": "100", "start_sec": 0.0, "duration_sec": 8.0, "save_record": True}
        if "100" in cached
        else {"signal_mv": [0.0] * 400, "sampling_rate_hz": 360.0, "save_record": True}
    )
    ecg_res = await api_client.post(
        "/ecg/analyze",
        json=ecg_payload,
        headers=res_headers,
    )
    assert ecg_res.status_code == 200
    saved_ecg_id = ecg_res.json()["saved_analysis_id"]
    assert saved_ecg_id

    # Cross-user ECG access by clinician must be denied (403)
    cross_ecg = await api_client.get(f"/ecg/uploads/{saved_ecg_id}", headers=clin_headers)
    assert cross_ecg.status_code == 403
    cross_ecg_exp = await api_client.get(f"/ecg/uploads/{saved_ecg_id}/export", headers=clin_headers)
    assert cross_ecg_exp.status_code == 403

    # 2. RESEARCHER denied clinical patient inference, screenings, exports, and admin APIs
    for method, path, body in [
        ("POST", "/inference/chronic-kidney", VALID_CKD_PAYLOAD),
        ("GET", "/screenings", None),
        ("POST", "/screenings", _sample_screening_payload()),
        ("GET", "/screenings/export", None),
        ("GET", "/admin/users", None),
        ("GET", "/admin/audit-logs", None),
    ]:
        resp = await api_client.request(method, path, headers=res_headers, json=body)
        assert resp.status_code == 403, f"RESEARCHER unexpectedly got {resp.status_code} on {method} {path}"

    # 3. CLINICIAN allowed inference & screenings, denied org-wide scope & admin
    inf_resp = await api_client.post("/inference/chronic-kidney", json=VALID_CKD_PAYLOAD, headers=clin_headers)
    assert inf_resp.status_code == 200

    scr_resp = await api_client.post(
        "/screenings",
        json=_sample_screening_payload(patient_id="ORG1-PAT-1", id="QS-ORG1-0001"),
        headers=clin_headers,
    )
    assert scr_resp.status_code == 201

    assert (await api_client.get("/screenings?scope=org", headers=clin_headers)).status_code == 403
    assert (await api_client.get("/screenings/export?scope=org", headers=clin_headers)).status_code == 403
    assert (await api_client.get("/admin/users", headers=clin_headers)).status_code == 403
    assert (
        await api_client.patch(
            f"/admin/users/{clinician_user.id}/role",
            json={"role": "ADMIN"},
            headers=clin_headers,
        )
    ).status_code == 403

    # 4. ADMIN in org-hospital-1 can read org screenings, assign roles, and inspect privacy-safe AuditLog
    org_list = await api_client.get("/screenings?scope=org", headers=adm_headers)
    assert org_list.status_code == 200
    assert any(r["id"] == "QS-ORG1-0001" for r in org_list.json())

    # ADMIN from DIFFERENT org-hospital-2 cannot see org-hospital-1 screenings or audit records
    other_org_list = await api_client.get("/screenings?scope=org", headers=other_adm_headers)
    assert other_org_list.status_code == 200
    assert not any(r["id"] == "QS-ORG1-0001" for r in other_org_list.json())
    assert (await api_client.get("/screenings/QS-ORG1-0001", headers=other_adm_headers)).status_code == 403

    # Admin updates researcher role -> CLINICIAN
    promote = await api_client.patch(
        f"/admin/users/{researcher_user.id}/role",
        json={"role": "CLINICIAN"},
        headers=adm_headers,
    )
    assert promote.status_code == 200
    assert promote.json()["role"] == "CLINICIAN"

    # Admin views audit logs and verifies NO PHI / biomarker values / JWTs / raw waveforms appear
    logs_resp = await api_client.get("/admin/audit-logs?limit=100", headers=adm_headers)
    assert logs_resp.status_code == 200
    logs = logs_resp.json()
    assert len(logs) > 0
    event_types = {entry["eventType"] for entry in logs}
    assert "authz.denied" in event_types
    assert "admin.role_change" in event_types

    serialized_logs = json.dumps(logs)
    assert "Confidential Secret Patient Name" not in serialized_logs
    assert "Bearer " not in serialized_logs
    assert "serum_creatinine" not in serialized_logs
