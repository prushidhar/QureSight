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
