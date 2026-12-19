import pytest
from httpx import AsyncClient, ASGITransport
from app.main import app


VALID_BREAST_CANCER = {
    "radius_mean": 12.20,
    "texture_mean": 17.39,
    "perimeter_mean": 78.18,
    "area_mean": 458.70,
    "smoothness_mean": 0.0908,
    "compactness_mean": 0.0645,
    "concavity_mean": 0.0371,
    "concave_points_mean": 0.0234,
}

VALID_CKD = {
    "age": 52.0,
    "blood_pressure": 80.0,
    "specific_gravity": 1.020,
    "albumin": 0.0,
    "blood_glucose_random": 115.0,
    "blood_urea": 36.0,
    "serum_creatinine": 1.1,
    "hemoglobin": 14.8,
}


INVALID_BREAST_CANCER_CASES = [
    ("bc_negative_radius", {**VALID_BREAST_CANCER, "radius_mean": -3.5}, "radius"),
    ("bc_zero_perimeter", {**VALID_BREAST_CANCER, "perimeter_mean": 0.0}, "perimeter"),
    ("bc_low_radius", {**VALID_BREAST_CANCER, "radius_mean": 1.2}, "radius"),
    ("bc_excessive_area", {**VALID_BREAST_CANCER, "area_mean": 9999.0}, "area"),
    ("bc_negative_concavity", {**VALID_BREAST_CANCER, "concavity_mean": -0.15}, "concav"),
    ("bc_excessive_compactness", {**VALID_BREAST_CANCER, "compactness_mean": 2.5}, "compactness"),
    ("bc_excessive_texture", {**VALID_BREAST_CANCER, "texture_mean": 120.0}, "texture"),
    ("bc_excessive_concave_points", {**VALID_BREAST_CANCER, "concave_points_mean": 0.9}, "concave"),
    ("bc_string_value", {**VALID_BREAST_CANCER, "radius_mean": "not_a_number"}, "radius"),
    ("bc_boolean_value", {**VALID_BREAST_CANCER, "area_mean": True}, "area"),
]


INVALID_CKD_CASES = [
    ("ckd_negative_creatinine", {**VALID_CKD, "serum_creatinine": -1.2}, "creatinine"),
    ("ckd_zero_age", {**VALID_CKD, "age": 0.0}, "age"),
    ("ckd_excessive_age", {**VALID_CKD, "age": 165.0}, "age"),
    ("ckd_invalid_specific_gravity", {**VALID_CKD, "specific_gravity": 2.500}, "gravity"),
    ("ckd_excessive_albumin", {**VALID_CKD, "albumin": 9.0}, "albumin"),
    ("ckd_impossible_low_bp", {**VALID_CKD, "blood_pressure": 10.0}, "pressure"),
    ("ckd_excessive_hemoglobin", {**VALID_CKD, "hemoglobin": 42.0}, "hemoglobin"),
    ("ckd_non_numeric_urea", {**VALID_CKD, "blood_urea": "bad_urea"}, "urea"),
]


@pytest.mark.anyio
@pytest.mark.parametrize("case_name,biomarkers,expected_keyword", INVALID_BREAST_CANCER_CASES)
async def test_rejects_invalid_breast_cancer_inputs(case_name, biomarkers, expected_keyword, clinician_auth_headers):
    payload = {"model_name": "transfinite_1", "biomarkers": biomarkers}
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        response = await ac.post("/inference/breast-cancer", json=payload, headers=clinician_auth_headers)
    assert response.status_code == 422, f"{case_name} was not rejected: {response.status_code}"
    data = response.json()
    msg = (data.get("detail") or data.get("message") or "").lower()
    assert len(msg) > 10, f"{case_name} returned empty validation message: {data}"
    assert expected_keyword in msg or "clinical" in msg or "finite" in msg or "numeric" in msg, (
        f"{case_name} message unclear: {data}"
    )


@pytest.mark.anyio
@pytest.mark.parametrize("case_name,payload,expected_keyword", INVALID_CKD_CASES)
async def test_rejects_invalid_ckd_inputs(case_name, payload, expected_keyword, clinician_auth_headers):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        response = await ac.post("/inference/chronic-kidney", json=payload, headers=clinician_auth_headers)
    assert response.status_code == 422, f"{case_name} was not rejected: {response.status_code}"
    data = response.json()
    msg = (data.get("detail") or data.get("message") or "").lower()
    assert len(msg) > 10, f"{case_name} returned empty validation message: {data}"
    assert expected_keyword in msg or "clinical" in msg or "finite" in msg or "number" in msg, (
        f"{case_name} message unclear: {data}"
    )


VALID_HEART_TABULAR = {
    "age": 63.0,
    "sex": 1.0,
    "cp": 3.0,
    "trestbps": 145.0,
    "chol": 233.0,
    "fbs": 1.0,
    "restecg": 0.0,
    "thalach": 150.0,
    "exang": 0.0,
    "oldpeak": 2.3,
    "slope": 0.0,
    "ca": 0.0,
    "thal": 1.0,
}

VALID_HEPATITIS = {
    "Age": 45.0,
    "Sex": "m",
    "ALB": 41.6,
    "ALP": 68.3,
    "ALT": 28.4,
    "AST": 34.7,
    "BIL": 11.4,
    "CHE": 8.2,
    "CHOL": 5.4,
    "CREA": 81.3,
    "GGT": 39.5,
    "PROT": 72.0,
}

VALID_LIVER_ILPD = {
    "Age": 45.0,
    "Gender": 1.0,
    "Total_Bilirubin": 2.4,
    "Direct_Bilirubin": 1.1,
    "Alkaline_Phosphotase": 280.0,
    "Alamine_Aminotransferase": 52.0,
    "Aspartate_Aminotransferase": 64.0,
    "Total_Protiens": 6.8,
    "Albumin": 3.1,
    "Albumin_and_Globulin_Ratio": 0.85,
}

VALID_NEURO = {
    "eeg_alpha_beta_ratio": 2.2,
    "eeg_theta_power": 25.0,
    "motor_tremor_hz": 1.2,
    "reaction_time_ms": 240.0,
    "speech_jitter_pct": 0.38,
    "speech_shimmer_db": 0.18,
    "cognitive_mmse": 29.0,
    "age": 62.0,
}


INVALID_COMMON_SENSE_AND_AGE_CASES = [
    ("bc_age_zero", "/inference/breast-cancer", {"model_name": "transfinite_1", "biomarkers": VALID_BREAST_CANCER, "patient_age": 0}),
    ("bc_age_negative", "/inference/breast-cancer", {"model_name": "transfinite_1", "biomarkers": VALID_BREAST_CANCER, "patient_age": -5}),
    ("bc_age_child", "/inference/breast-cancer", {"model_name": "transfinite_1", "biomarkers": VALID_BREAST_CANCER, "patient_age": 12}),
    ("bc_age_excessive", "/inference/breast-cancer", {"model_name": "transfinite_1", "biomarkers": VALID_BREAST_CANCER, "patient_age": 150}),
    ("heart_age_zero", "/inference/heart-disease-tabular", {**VALID_HEART_TABULAR, "age": 0}),
    ("heart_age_child", "/inference/heart-disease-tabular", {**VALID_HEART_TABULAR, "age": 6}),
    ("heart_age_excessive", "/inference/heart-disease-tabular", {**VALID_HEART_TABULAR, "age": 150}),
    ("heart_invalid_sex_code", "/inference/heart-disease-tabular", {**VALID_HEART_TABULAR, "sex": 5}),
    ("heart_fractional_cp_code", "/inference/heart-disease-tabular", {**VALID_HEART_TABULAR, "cp": 1.5}),
    ("heart_impossible_bp", "/inference/heart-disease-tabular", {**VALID_HEART_TABULAR, "trestbps": 400}),
    ("hep_age_negative", "/inference/hepatitis-c", {**VALID_HEPATITIS, "Age": -4}),
    ("hep_age_excessive", "/inference/hepatitis-c", {**VALID_HEPATITIS, "Age": 140}),
    ("hep_invalid_sex", "/inference/hepatitis-c", {**VALID_HEPATITIS, "Sex": "unknown"}),
    ("hep_alb_exceeds_prot", "/inference/hepatitis-c", {**VALID_HEPATITIS, "ALB": 60.0, "PROT": 50.0}),
    ("liver_age_zero", "/inference/liver-ilpd", {**VALID_LIVER_ILPD, "Age": 0}),
    ("liver_age_excessive", "/inference/liver-ilpd", {**VALID_LIVER_ILPD, "Age": 155}),
    ("liver_direct_bil_exceeds_total", "/inference/liver-ilpd", {**VALID_LIVER_ILPD, "Direct_Bilirubin": 5.0, "Total_Bilirubin": 2.4}),
    ("liver_albumin_exceeds_protein", "/inference/liver-ilpd", {**VALID_LIVER_ILPD, "Albumin": 5.8, "Total_Protiens": 4.2}),
    ("neuro_age_child", "/inference/neurological", {**VALID_NEURO, "age": 5}),
    ("neuro_age_excessive", "/inference/neurological", {**VALID_NEURO, "age": 160}),
    ("neuro_mmse_above_30", "/inference/neurological", {**VALID_NEURO, "cognitive_mmse": 45.0}),
    ("cxr_ctr_above_1", "/inference/cardiomegaly-cxr", {"measured_ctr": 1.25}),
    ("cxr_age_negative", "/inference/cardiomegaly-cxr", {"measured_ctr": 0.52, "patient_age": -2}),
    ("cardiac_demo_age_excessive", "/inference/cardiac-demo", {"sample_type": "mi", "patient_age": 190}),
]


@pytest.mark.anyio
@pytest.mark.parametrize("case_name,endpoint,payload", INVALID_COMMON_SENSE_AND_AGE_CASES)
async def test_rejects_invalid_age_and_common_sense_inputs(case_name, endpoint, payload, clinician_auth_headers):
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        response = await ac.post(endpoint, json=payload, headers=clinician_auth_headers)
    assert response.status_code == 422, f"{case_name} on {endpoint} was not rejected: {response.status_code} {response.text}"
    data = response.json()
    msg = (data.get("detail") or data.get("message") or "").lower()
    assert len(msg) > 10, f"{case_name} returned empty validation message: {data}"
