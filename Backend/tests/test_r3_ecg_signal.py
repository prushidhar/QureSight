"""
R3 End-to-End Tests: PhysioNet MIT-BIH Loader, Beat Detection, Classifier,
Held-out Evaluation Metrics, API Integration, and Report Preservation.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from models_v1.ecg_signal.ecg_signal_pipeline import (
    ECG_EVAL_REPORT_PATH,
    ECG_MODEL_PATH,
    FEATURE_NAMES,
    clean_ecg_signal,
    detect_r_peaks,
    extract_beat_features,
    get_ecg_signal_classifier,
    match_detected_beats_to_annotations,
)
from models_v1.ecg_signal.mitdb_loader import (
    ALL_CURATED_RECORDS,
    DEFAULT_CACHE_DIR,
    TEST_RECORDS,
    TRAIN_RECORDS,
    DatasetNotAvailableError,
    get_cached_records,
    load_mitdb_record,
    load_mitdb_segment,
    map_annotation_symbol,
)
from tests.conftest import create_user_and_token


def test_mitdb_patient_split_zero_overlap():
    train_set = set(TRAIN_RECORDS)
    test_set = set(TEST_RECORDS)
    assert train_set.isdisjoint(test_set), "Patient/record leakage detected between train and test splits!"
    # Paced records excluded per AAMI EC57
    for paced_id in ("102", "104", "107", "217"):
        assert paced_id not in ALL_CURATED_RECORDS


def test_aami_beat_label_mapping():
    for sym in ("N", "L", "R", "e", "j"):
        assert map_annotation_symbol(sym) == 0
    for sym in ("A", "a", "J", "S", "V", "E", "F"):
        assert map_annotation_symbol(sym) == 1
    for non_beat in ("+", "~", "Q", "|", '"'):
        assert map_annotation_symbol(non_beat) is None


def test_missing_dataset_raises_honest_error(tmp_path):
    """Verify uncached offline state fails explicitly instead of fabricating ECG signals."""
    with pytest.raises(DatasetNotAvailableError) as exc_info:
        load_mitdb_segment(
            record_id="100",
            start_sec=0.0,
            duration_sec=10.0,
            cache_dir=tmp_path,
            download_if_missing=False,
        )
    msg = str(exc_info.value).lower()
    assert "not cached in" in msg or "download_mitdb" in msg


def test_real_mitdb_loader_and_deterministic_signal_processing():
    cached = get_cached_records(cache_dir=DEFAULT_CACHE_DIR, candidate_records=ALL_CURATED_RECORDS)
    if "100" not in cached or "119" not in cached:
        pytest.skip("MIT-BIH PhysioNet records not yet cached locally")

    rec_100 = load_mitdb_record("100", cache_dir=DEFAULT_CACHE_DIR, download_if_missing=False)
    assert rec_100.sampling_rate_hz == pytest.approx(360.0)
    assert rec_100.lead_name == "MLII"
    assert rec_100.signal_mv.ndim == 1 and rec_100.signal_mv.size > 100000
    assert len(rec_100.ref_samples) == len(rec_100.ref_symbols) > 1000

    seg = load_mitdb_segment("119", start_sec=0.0, duration_sec=12.0, cache_dir=DEFAULT_CACHE_DIR, download_if_missing=False)
    cleaned_a = clean_ecg_signal(seg["signal_mv"], sampling_rate=seg["sampling_rate_hz"])
    cleaned_b = clean_ecg_signal(seg["signal_mv"], sampling_rate=seg["sampling_rate_hz"])
    assert np.allclose(cleaned_a, cleaned_b)

    peaks_a = detect_r_peaks(cleaned_a, sampling_rate=seg["sampling_rate_hz"])
    peaks_b = detect_r_peaks(cleaned_b, sampling_rate=seg["sampling_rate_hz"])
    assert peaks_a.size >= 8
    assert np.array_equal(peaks_a, peaks_b)

    feats = extract_beat_features(cleaned_a, peaks_a, sampling_rate=seg["sampling_rate_hz"])
    assert feats.shape[0] == peaks_a.size and feats.shape[1] == len(FEATURE_NAMES)
    assert np.all(np.isfinite(feats))

    ann_samples = np.asarray(
        [a["sample_idx"] for a in seg["reference_annotations"]], dtype=np.int64
    )
    ann_symbols = [a["symbol"] for a in seg["reference_annotations"]]
    matched_res = match_detected_beats_to_annotations(peaks_a, ann_samples, ann_symbols, tolerance_samples=36)
    assert matched_res["labels"].shape == matched_res["matched_detected_pos"].shape
    assert matched_res["matched_detected_pos"].size >= int(peaks_a.size * 0.7)


def test_saved_ecg_evaluation_report_and_model_artifact():
    assert ECG_MODEL_PATH.exists(), "Trained MIT-BIH classifier artifact missing"
    assert ECG_EVAL_REPORT_PATH.exists(), "Reproducible MIT-BIH evaluation report missing"

    with open(ECG_EVAL_REPORT_PATH, "r", encoding="utf-8") as f:
        report = json.load(f)

    assert report["dataset_name"].startswith("PhysioNet MIT-BIH")
    assert report["random_seed"] == 42
    assert set(report["split"]["train_records"]).isdisjoint(set(report["split"]["test_records"]))
    ho = report["held_out_evaluation"]
    assert ho["accuracy_pct"] >= 85.0
    assert ho["target_met"] is True
    assert len(ho["confusion_matrix"]) == 2
    assert "Normal" in ho["per_class_metrics"] and "Arrhythmia" in ho["per_class_metrics"]
    assert report["split"]["test_class_counts"]["Normal"] > 0
    assert report["split"]["test_class_counts"]["Arrhythmia"] > 0
    assert len(report["cross_validation_5fold"][report["selected_model"]]["folds"]) == 5
    assert "scikit_learn" in report["software_versions"] and "neurokit2" in report["software_versions"]


@pytest.mark.anyio
async def test_api_ecg_real_record_analyze_save_and_report_integration(api_client):
    cached = get_cached_records(cache_dir=DEFAULT_CACHE_DIR, candidate_records=TEST_RECORDS)
    if "233" not in cached:
        pytest.skip("Held-out MIT-BIH record 233 not cached locally")

    _, headers = await create_user_and_token(role="CLINICIAN", full_name="ECG Integration Clinician")

    status_resp = await api_client.get("/ecg/status", headers=headers)
    assert status_resp.status_code == 200
    st = status_resp.json()
    assert st["dataset_cached"] is True
    assert st["model_ready"] is True
    assert st["evaluation_report"]["held_out_evaluation"]["accuracy_pct"] >= 85.0

    rec_list = await api_client.get("/ecg/records", headers=headers)
    assert rec_list.status_code == 200
    assert any(r["record_id"] == "233" and r["split_cohort"] == "held_out_test" for r in rec_list.json()["records"])

    seg_resp = await api_client.get("/ecg/records/233?start_sec=0&duration_sec=10", headers=headers)
    assert seg_resp.status_code == 200
    seg_data = seg_resp.json()
    assert seg_data["sampling_rate_hz"] == 360.0
    assert len(seg_data["signal_mv"]) >= 3500
    assert len(seg_data["reference_annotations"]) >= 5

    analyze_resp = await api_client.post(
        "/ecg/analyze",
        json={"record_id": "233", "start_sec": 0.0, "duration_sec": 12.0, "save_record": True},
        headers=headers,
    )
    assert analyze_resp.status_code == 200
    analysis = analyze_resp.json()
    assert analysis["success"] is True
    assert analysis["is_research_demo"] is True
    assert "not a cleared medical device" in analysis["research_disclaimer"].lower()
    assert analysis["record_id"] == "233"
    assert analysis["beat_counts"]["total_beats"] >= 8
    assert len(analysis["detected_beats"]) == analysis["beat_counts"]["total_beats"]
    assert len(analysis["reference_annotations"]) >= 5
    saved_id = analysis["saved_analysis_id"]
    assert saved_id and saved_id.startswith("ECG-")

    uploads_resp = await api_client.get("/ecg/uploads", headers=headers)
    assert uploads_resp.status_code == 200
    assert any(row["id"] == saved_id for row in uploads_resp.json())

    # Integrate ECG summary into existing screening/report workflow + verify non-ECG still works
    screening_resp = await api_client.post(
        "/screenings",
        json={
            "patientId": "MITDB-233-DEMO",
            "patientName": "MIT-BIH Record 233 Demo",
            "diseaseType": "PhysioNet MIT-BIH Arrhythmia ECG",
            "quantumPrediction": analysis["prediction"]["predicted_rhythm"],
            "quantumConfidence": analysis["prediction"]["confidence_pct"],
            "classicalPrediction": analysis["prediction"]["predicted_rhythm"],
            "classicalConfidence": analysis["prediction"]["confidence_pct"],
            "riskLevel": "HIGH" if analysis["prediction"]["is_abnormal"] else "LOW",
            "riskScore": analysis["prediction"]["risk_score"],
            "inputFeatures": {
                "ecg_context": {
                    "record_id": analysis["record_id"],
                    "beat_counts": analysis["beat_counts"],
                    "prediction": analysis["prediction"],
                    "model_version": analysis["model_version"],
                }
            },
        },
        headers=headers,
    )
    assert screening_resp.status_code == 201
    scr_id = screening_resp.json()["id"]

    report_resp = await api_client.get(f"/screenings/{scr_id}/report", headers=headers)
    assert report_resp.status_code == 200
    rep = report_resp.json()
    assert rep["ecg_context"]["record_id"] == "233"
    assert "research/demo output" in rep["research_disclaimer"].lower()

    # Non-ECG screening report must remain cleanly functional with ecg_context=None
    tabular_resp = await api_client.post(
        "/screenings",
        json={
            "patientId": "CKD-ONLY-1",
            "diseaseType": "Chronic Kidney Disease (CKD)",
            "quantumPrediction": "Non-CKD",
            "quantumConfidence": 92.0,
            "classicalPrediction": "Non-CKD",
            "classicalConfidence": 89.0,
            "riskLevel": "LOW",
            "riskScore": 11.0,
            "inputFeatures": {"serum_creatinine": 1.1},
        },
        headers=headers,
    )
    assert tabular_resp.status_code == 201
    tab_id = tabular_resp.json()["id"]
    tab_report = await api_client.get(f"/screenings/{tab_id}/report", headers=headers)
    assert tab_report.status_code == 200
    assert tab_report.json()["ecg_context"] is None


@pytest.mark.anyio
async def test_api_ecg_validation_and_unknown_record(api_client, clinician_headers):
    bad_empty = await api_client.post("/ecg/analyze", json={}, headers=clinician_headers)
    assert bad_empty.status_code == 422

    bad_short = await api_client.post("/ecg/analyze", json={"signal_mv": [0.1] * 25}, headers=clinician_headers)
    assert bad_short.status_code == 422

    bad_voltage = await api_client.post(
        "/ecg/analyze", json={"signal_mv": [100.0] * 360}, headers=clinician_headers
    )
    assert bad_voltage.status_code == 422

    unknown_rec = await api_client.post(
        "/ecg/analyze", json={"record_id": "99999"}, headers=clinician_headers
    )
    assert unknown_rec.status_code == 404

    clf = get_ecg_signal_classifier()
    assert clf.is_ready
