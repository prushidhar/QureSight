import json
from pathlib import Path

from scripts.benchmark_performance import (
    _build_breast_cancer_payloads,
    _build_ckd_payloads,
    _percentile,
    summarize_latencies_ms,
)


def test_percentile_and_latency_summary_helpers():
    assert _percentile([], 95) == 0.0
    assert _percentile([10.0], 50) == 10.0
    assert _percentile([10.0, 20.0, 30.0, 40.0], 50) == 25.0
    assert round(_percentile([10.0, 20.0, 30.0, 40.0], 95), 2) == 38.5

    empty = summarize_latencies_ms([], 0.5, failures=2)
    assert empty["count"] == 0
    assert empty["failures"] == 2

    summary = summarize_latencies_ms([100.0, 200.0, 300.0, 400.0], 2.0, failures=0)
    assert summary["count"] == 4
    assert summary["failures"] == 0
    assert summary["throughput_per_sec"] == 2.0
    assert summary["mean_ms"] == 250.0
    assert summary["p50_ms"] == 250.0
    assert summary["p95_ms"] == 385.0


def test_benchmark_payload_builders_produce_valid_counts():
    bc = _build_breast_cancer_payloads(50)
    ckd = _build_ckd_payloads(50)
    assert len(bc) == 50
    assert len(ckd) == 50
    assert all(p["biomarkers"]["radius_mean"] >= 4.0 for p in bc)
    assert all(10.0 <= p["age"] <= 100.0 for p in ckd)


def test_measured_performance_report_exists_and_meets_targets():
    report_path = Path(__file__).resolve().parents[2] / "results" / "performance_benchmark.json"
    assert report_path.exists(), "Run Backend/scripts/benchmark_performance.py to produce measured results."
    report = json.loads(report_path.read_text(encoding="utf-8"))
    assert report["protocol"]["batch_size"] == 100
    assert report["single_patient"]["breast_cancer"]["failures"] == 0
    assert report["single_patient"]["chronic_kidney"]["failures"] == 0
    assert report["batch_100_mixed"]["failures"] == 0
    assert report["targets"]["first_production_request_target_met"] is True
    assert report["targets"]["single_patient_target_met"] is True
    assert report["targets"]["batch_100_target_met"] is True


def test_warmup_core_models_succeeds_without_errors():
    from app.api.routes.inference import warmup_core_models

    summary = warmup_core_models(include_cardiac_onnx=True)
    assert summary["errors"] == {}
    assert "breast_cancer_cx_01" in summary["models_ms"]
    assert "breast_cancer_transfinite_1" in summary["models_ms"]
    assert "chronic_kidney" in summary["models_ms"]
    assert summary["total_warmup_ms"] >= 0.0
