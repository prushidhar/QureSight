import json
from pathlib import Path
import pytest
from httpx import AsyncClient, ASGITransport
from app.main import app


BENCHMARK_JSON = (
    Path(__file__).resolve().parents[1]
    / "models_v1"
    / "artifacts_v1"
    / "small_data_cv_benchmark.json"
)


def test_r2_artifact_contains_complete_cv_metrics():
    assert BENCHMARK_JSON.exists(), "small_data_cv_benchmark.json missing — run benchmark_small_data_cv.py"
    with open(BENCHMARK_JSON, "r", encoding="utf-8") as f:
        data = json.load(f)

    assert data["cv_folds"] == 5
    assert set(data["training_fractions_pct"]) == {100, 50, 15}
    assert len(data["experiments"]) >= 2

    for exp in data["experiments"]:
        splits = {sp["training_fraction_pct"]: sp for sp in exp["splits"]}
        assert set(splits.keys()) == {100, 50, 15}

        for frac, sp in splits.items():
            assert sp["train_samples_per_fold"] > 0
            assert sp["test_samples_per_fold"] > 0
            models = sp["models"]
            assert "quantum_vqc" in models
            assert "svm_rbf" in models
            assert "logistic_regression" in models
            assert "random_forest" in models
            assert "xgboost" in models

            for m_key, m_val in models.items():
                assert 0.0 <= m_val["accuracy_mean"] <= 100.0
                assert m_val["accuracy_std"] >= 0.0
                assert 0.0 <= m_val["f1_mean"] <= 1.0
                assert m_val["f1_std"] >= 0.0
                assert m_val["train_time_sec_mean"] > 0.0
                assert len(m_val["fold_accuracies_pct"]) == 5
                assert len(m_val["fold_f1_scores"]) == 5
                assert len(m_val["fold_train_times_sec"]) == 5

        findings = exp["measured_findings"]
        assert len(findings["where_quantum_helps"]) >= 1
        assert len(findings["where_quantum_does_not_help"]) >= 1


@pytest.mark.anyio
async def test_benchmarks_and_research_endpoints_serve_measured_r2_data():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        resp_cv = await ac.get("/benchmarks/small-data-cv")
        assert resp_cv.status_code == 200
        cv_data = resp_cv.json()
        assert cv_data["status"] == "success"
        assert len(cv_data["experiments"]) >= 2

        resp_sum = await ac.get("/benchmarks/summary")
        assert resp_sum.status_code == 200
        sum_data = resp_sum.json()
        assert "small_data_cv" in sum_data
        splits = {r["trainingSplit"]: r for r in sum_data["scarce_data_curves"]}
        assert set(splits.keys()) == {15, 50, 100}
        for r in splits.values():
            assert "quantumF1" in r and "classicalF1" in r
            assert "quantumTimeSec" in r and "classicalTimeSec" in r

        resp_overview = await ac.get("/research/overview")
        assert resp_overview.status_code == 200
        assert "+8.3%" not in resp_overview.text

        resp_feas = await ac.get("/research/quantum/feasibility")
        assert resp_feas.status_code == 200
        assert "+8.3%" not in resp_feas.text

        resp_matrix = await ac.get("/research/evidence/matrix")
        assert resp_matrix.status_code == 200
        assert "+8.3%" not in resp_matrix.text

        resp_vault = await ac.get("/research/vault")
        assert resp_vault.status_code == 200
        assert "+8.3%" not in resp_vault.text

        # Verify audited /benchmarks/summary removes unverified QPU & ResNet-34 / +6.7% claims
        assert sum_data["qas_leaderboard_meta"]["verified"] is False
        assert sum_data["latency_breakdown"]["quantum_hardware"]["verified"] is False
        assert sum_data["latency_breakdown"]["quantum_hardware"]["inferenceTimeMs"] is None
        assert "1240" not in json.dumps(sum_data["latency_breakdown"])
        assert "ResNet-34" not in json.dumps(sum_data["cardiac_image_benchmark"])
        assert "ResNet-18" in sum_data["cardiac_image_benchmark"]["architecture"]
        assert sum_data["cardiac_image_benchmark"]["holdout_metrics"]["accuracy"] == 66.6667
        assert sum_data["cardiac_image_benchmark"]["data_integrity"]["patient_or_ecg_level_leakage_verified"] is False
        assert sum_data["ecg_mitdb_benchmark"]["held_out_evaluation"]["accuracy_pct"] == 97.09
        assert round(sum_data["cxr_metrics_summary"]["accuracy"], 4) == 0.9492
        assert round(sum_data["liver_ilpd_metrics_summary"]["accuracy"], 4) == 0.5952


@pytest.mark.anyio
async def test_r2_live_classical_and_vqc_same_input():
    """Verify real classical (cx_01) and PennyLane VQC (transfinite_1) inference on the exact same WDBC #0 row."""
    from sklearn.datasets import load_breast_cancer
    from app.core.database import AsyncSessionLocal
    from app.core.security import ROLE_CLINICIAN, create_access_token, hash_password
    from app.models.user import User

    async with AsyncSessionLocal() as db:
        user = User(
            email="r2_live_test@example.org",
            username="r2_live_test",
            full_name="R2 Live Test",
            password_hash=hash_password("R2Strong!Pass9"),
            role=ROLE_CLINICIAN,
            auth_provider="LOCAL",
            is_active=True,
            is_email_verified=True,
        )
        db.add(user)
        await db.commit()

    row = load_breast_cancer().data[0]
    biomarkers = {
        "radius_mean": float(row[0]),
        "texture_mean": float(row[1]),
        "perimeter_mean": float(row[2]),
        "area_mean": float(row[3]),
        "smoothness_mean": float(row[4]),
        "compactness_mean": float(row[5]),
        "concavity_mean": float(row[6]),
        "concave_points_mean": float(row[7]),
    }
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        login = await ac.post(
            "/auth/login",
            json={"email": "r2_live_test@example.org", "password": "R2Strong!Pass9", "expectedRole": ROLE_CLINICIAN},
        )
        assert login.status_code == 200
        headers = {"Authorization": f"Bearer {login.json()['accessToken']}"}
        r_cx = await ac.post("/inference/breast-cancer", json={"model_name": "cx_01", "biomarkers": biomarkers}, headers=headers)
        r_tf = await ac.post("/inference/breast-cancer", json={"model_name": "transfinite_1", "biomarkers": biomarkers}, headers=headers)

    assert r_cx.status_code == 200
    assert r_tf.status_code == 200
    t_cx = r_cx.json()["telemetry"]
    t_tf = r_tf.json()["telemetry"]
    assert t_cx["model_name"] != t_tf["model_name"]
    assert "Classical" in t_cx["model_name"]
    assert "VQC" in t_tf["model_name"]
    assert 0.0 <= float(t_cx["calibrated_malignancy_prob"]) <= 100.0
    assert 0.0 <= float(t_tf["calibrated_malignancy_prob"]) <= 100.0
    assert float(t_cx["latency_ms"]) > 0.0
    assert float(t_tf["latency_ms"]) > 0.0
    assert len(t_cx.get("shap_attributions") or []) >= 1
    assert "quantum_expectation_val" in t_tf


@pytest.mark.anyio
async def test_no_stale_positive_advantage_or_unverified_qpu_claims_in_apis():
    """Regression guard ensuring stale advantage/QPU claims cannot reappear in R2/research APIs."""
    forbidden = [
        "+8.3%",
        "+6.7%",
        "+10.6%",
        "65.1",
        "71.8",
        "96.8%",
        "89.2%",
        "0.972",
        "1240",
        "1,240",
        "1,840",
        "1840",
        "1024 Shots",
        "Hardware Run Receipt",
        "+0.005 AUROC",
        "Quantum Hybrid Champion",
    ]
    endpoints = [
        "/benchmarks/small-data-cv",
        "/benchmarks/summary",
        "/research/overview",
        "/research/models/arena?dataset_id=breast_cancer",
        "/research/models/arena?dataset_id=cardiomegaly_cxr",
        "/research/models/arena?dataset_id=ilpd_liver",
        "/research/quantum/feasibility",
        "/research/evidence/matrix",
        "/research/vault",
    ]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as ac:
        for ep in endpoints:
            resp = await ac.get(ep)
            assert resp.status_code == 200, f"{ep} returned {resp.status_code}"
            body = resp.text
            for bad in forbidden:
                # Ignore vault/research explanatory notes only where explicitly stating removal
                if bad in ("96.8%", "89.2%", "+0.005 AUROC") and ep == "/research/vault":
                    continue
                assert bad not in body, f"Stale claim '{bad}' reappeared in {ep}"

        # Enforce measured R2 deltas stay strictly non-positive vs best classical (no fabricated quantum win)
        cv = (await ac.get("/benchmarks/small-data-cv")).json()
        for exp in cv["experiments"]:
            for sp in exp["splits"]:
                assert sp["comparison_vs_best_classical"]["delta_accuracy_pct"] <= 0.0


def test_readme_no_unverified_qpu_or_stale_claims():
    """Regression guard ensuring README does not reintroduce unverified QPU/100%/legacy claims."""
    import re

    readme_path = Path(__file__).resolve().parents[2] / "README.md"
    text = readme_path.read_text(encoding="utf-8")

    forbidden_phrases = [
        "Delivered & Verified (100%)",
        "Real QPUs — IBM Quantum, extensible to others",
        "[x] Real QPU validation",
        "Real IBM QPU batch fine-tuning",
        "sub-200ms latency",
        "99.1% Malignancy Recall",
        "proving theoretical quantum separation",
        "zero-mock verification",
        "HIPAA/SaMD certified",
    ]
    for phrase in forbidden_phrases:
        assert phrase not in text, f"Unverified/stale phrase reappeared in README.md: {phrase}"

    assert not re.search(r"(?<!Not )Certified SaMD/HIPAA", text), (
        "Unqualified 'Certified SaMD/HIPAA' claim found in README.md"
    )

    required_disclosures = [
        "simulator-only verified evidence",
        "no physical QPU job receipt JSON is committed",
        "[ ] Real QPU validation",
        "NOT proof of empirical quantum advantage",
        "Not Certified SaMD/HIPAA",
    ]
    for req in required_disclosures:
        assert req in text, f"Required honest disclosure missing from README.md: {req}"
