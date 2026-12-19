"""
Reproducible MIT-BIH ECG Beat Detection & Normal-vs-Arrhythmia Evaluation Pipeline.

Strict Data Leakage Controls:
  1. Disjoint Record Split: 16 training records (TRAIN_RECORDS) vs 8 untouched test records (TEST_RECORDS).
     Zero beats from any held-out test record ever enter training, scaling, feature selection, or tuning.
  2. Grouped Cross-Validation: Inside TRAIN_RECORDS, 5-fold StratifiedGroupKFold grouped by record_id ensures
     every validation fold contains unseen patients/records and fits preprocessing/selection inside the fold.
  3. Signal-Only Beat Detection: NeuroKit2 R-peak detection runs purely on bandpass-filtered waveforms without
     peeking at `.atr` ground truth; `.atr` labels (AAMI N vs S/V/F) are matched solely within +/- 100 ms.
"""

from __future__ import annotations

import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Tuple

import joblib
import neurokit2 as nk
import numpy as np
import scipy
import sklearn
import wfdb
from sklearn.ensemble import ExtraTreesClassifier, HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.feature_selection import SelectKBest, f_classif
from sklearn.metrics import (
    accuracy_score,
    classification_report,
    confusion_matrix,
    f1_score,
    precision_recall_fscore_support,
    roc_auc_score,
)
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import RobustScaler

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from models_v1.ecg_signal.ecg_signal_pipeline import (  # noqa: E402
    ECG_ARTIFACT_DIR,
    ECG_EVAL_REPORT_PATH,
    ECG_MODEL_PATH,
    FEATURE_NAMES,
    MODEL_VERSION,
    clean_ecg_signal,
    detect_r_peaks,
    extract_beat_features,
    match_detected_beats_to_annotations,
)
from models_v1.ecg_signal.mitdb_loader import (  # noqa: E402
    ALL_CURATED_RECORDS,
    DEFAULT_CACHE_DIR,
    TEST_RECORDS,
    TRAIN_RECORDS,
    download_mitdb_subset,
    load_mitdb_record,
)

RANDOM_SEED = 42


def _extract_record_dataset(
    record_ids: Tuple[str, ...],
) -> Tuple[np.ndarray, np.ndarray, np.ndarray, List[Dict[str, Any]]]:
    """Loads WFDB signals, runs signal-based peak detection, matches `.atr` ground truth, and extracts features."""
    x_parts: List[np.ndarray] = []
    y_parts: List[np.ndarray] = []
    g_parts: List[np.ndarray] = []
    rec_stats: List[Dict[str, Any]] = []

    for rid in record_ids:
        rec = load_mitdb_record(rid, cache_dir=DEFAULT_CACHE_DIR, download_if_missing=False)
        cleaned = clean_ecg_signal(rec.signal_mv, sampling_rate=rec.sampling_rate_hz)
        detected = detect_r_peaks(cleaned, sampling_rate=rec.sampling_rate_hz)
        matched = match_detected_beats_to_annotations(
            detected_peaks=detected,
            ref_samples=rec.ref_samples,
            ref_symbols=rec.ref_symbols,
            tolerance_samples=36,
        )

        pos = matched["matched_detected_pos"]
        labels = matched["labels"]
        if pos.size == 0:
            continue

        all_feats = extract_beat_features(cleaned, detected, sampling_rate=rec.sampling_rate_hz)
        feats_matched = all_feats[pos]

        n_norm = int(np.sum(labels == 0))
        n_arrh = int(np.sum(labels == 1))
        x_parts.append(feats_matched)
        y_parts.append(labels)
        g_parts.append(np.full(labels.size, rid, dtype=object))
        rec_stats.append(
            {
                "record_id": rid,
                "lead": rec.lead_name,
                "sampling_rate_hz": rec.sampling_rate_hz,
                "detected_peaks": int(detected.size),
                "matched_beats": int(labels.size),
                "normal_beats": n_norm,
                "arrhythmia_beats": n_arrh,
                "detector_precision": matched["detector_precision"],
                "detector_recall": matched["detector_recall"],
            }
        )
        print(
            f"  [mitdb {rid}] matched={labels.size} (N={n_norm}, Arrh={n_arrh}) "
            f"| peak det P={matched['detector_precision']:.3f}, R={matched['detector_recall']:.3f}"
        )

    return np.vstack(x_parts), np.concatenate(y_parts), np.concatenate(g_parts), rec_stats


def _make_candidate_pipelines() -> Dict[str, Pipeline]:
    k_feat = min(30, len(FEATURE_NAMES))
    return {
        "random_forest_k30": Pipeline(
            [
                ("scaler", RobustScaler()),
                ("select", SelectKBest(score_func=f_classif, k=k_feat)),
                (
                    "clf",
                    RandomForestClassifier(
                        n_estimators=180,
                        max_depth=16,
                        min_samples_leaf=4,
                        class_weight="balanced_subsample",
                        n_jobs=-1,
                        random_state=RANDOM_SEED,
                    ),
                ),
            ]
        ),
        "extra_trees_k30": Pipeline(
            [
                ("scaler", RobustScaler()),
                ("select", SelectKBest(score_func=f_classif, k=k_feat)),
                (
                    "clf",
                    ExtraTreesClassifier(
                        n_estimators=220,
                        max_depth=18,
                        min_samples_leaf=4,
                        class_weight="balanced_subsample",
                        n_jobs=-1,
                        random_state=RANDOM_SEED,
                    ),
                ),
            ]
        ),
        "hist_gb_k30": Pipeline(
            [
                ("scaler", RobustScaler()),
                ("select", SelectKBest(score_func=f_classif, k=k_feat)),
                (
                    "clf",
                    HistGradientBoostingClassifier(
                        max_iter=180,
                        max_depth=8,
                        learning_rate=0.06,
                        min_samples_leaf=25,
                        l2_regularization=1.0,
                        class_weight="balanced",
                        random_state=RANDOM_SEED,
                    ),
                ),
            ]
        ),
    }


def main() -> int:
    t_start = time.perf_counter()
    assert set(TRAIN_RECORDS).isdisjoint(set(TEST_RECORDS)), "Train and test MIT-BIH record splits MUST be disjoint!"

    print("[Step 1/4] Verifying/downloading curated 24-record PhysioNet MIT-BIH cohort...")
    download_mitdb_subset(records=ALL_CURATED_RECORDS, cache_dir=DEFAULT_CACHE_DIR)

    print("\n[Step 2/4] Extracting NeuroKit2-detected beats from TRAIN_RECORDS (16 patients)...")
    X_train, y_train, g_train, train_stats = _extract_record_dataset(TRAIN_RECORDS)
    print(f"  Total TRAIN beats={len(y_train)} (Normal={int((y_train==0).sum())}, Arrhythmia={int((y_train==1).sum())})")

    print("\n[Step 3/4] Running 5-fold StratifiedGroupKFold (record-disjoint CV inside TRAIN_RECORDS)...")
    sgkf = StratifiedGroupKFold(n_splits=5)
    candidates = _make_candidate_pipelines()
    cv_summary: Dict[str, Any] = {}
    best_name = ""
    best_cv_score = -1.0

    for name, pipe in candidates.items():
        fold_metrics: List[Dict[str, Any]] = []
        for fold_idx, (tr_idx, val_idx) in enumerate(sgkf.split(X_train, y_train, groups=g_train), start=1):
            tr_recs = sorted(set(g_train[tr_idx].tolist()))
            val_recs = sorted(set(g_train[val_idx].tolist()))
            assert set(tr_recs).isdisjoint(set(val_recs)), "Fold record leakage detected!"

            pipe.fit(X_train[tr_idx], y_train[tr_idx])
            y_val_pred = pipe.predict(X_train[val_idx])
            acc = float(accuracy_score(y_train[val_idx], y_val_pred))
            macro_f1 = float(f1_score(y_train[val_idx], y_val_pred, average="macro", zero_division=0))
            weighted_f1 = float(f1_score(y_train[val_idx], y_val_pred, average="weighted", zero_division=0))
            fold_metrics.append(
                {
                    "fold": fold_idx,
                    "val_records": val_recs,
                    "val_beats": int(len(val_idx)),
                    "accuracy_pct": round(acc * 100.0, 2),
                    "macro_f1": round(macro_f1, 4),
                    "weighted_f1": round(weighted_f1, 4),
                }
            )

        mean_acc = float(np.mean([m["accuracy_pct"] for m in fold_metrics]))
        mean_f1 = float(np.mean([m["macro_f1"] for m in fold_metrics]))
        score = 0.5 * (mean_acc / 100.0) + 0.5 * mean_f1
        cv_summary[name] = {
            "mean_accuracy_pct": round(mean_acc, 2),
            "std_accuracy_pct": round(float(np.std([m["accuracy_pct"] for m in fold_metrics])), 2),
            "mean_macro_f1": round(mean_f1, 4),
            "folds": fold_metrics,
        }
        print(f"  CV [{name}]: Acc={mean_acc:.2f}% (+/- {cv_summary[name]['std_accuracy_pct']:.2f}%), Macro-F1={mean_f1:.4f}")
        if score > best_cv_score:
            best_cv_score = score
            best_name = name

    print(f"\n[Step 4/4] Fitting '{best_name}' on full TRAIN_RECORDS and evaluating on untouched TEST_RECORDS...")
    final_pipeline = _make_candidate_pipelines()[best_name]
    final_pipeline.fit(X_train, y_train)

    X_test, y_test, g_test, test_stats = _extract_record_dataset(TEST_RECORDS)
    y_test_pred = final_pipeline.predict(X_test)
    y_test_prob = final_pipeline.predict_proba(X_test)[:, 1]

    test_acc = float(accuracy_score(y_test, y_test_pred))
    test_macro_f1 = float(f1_score(y_test, y_test_pred, average="macro", zero_division=0))
    test_weighted_f1 = float(f1_score(y_test, y_test_pred, average="weighted", zero_division=0))
    test_auc = float(roc_auc_score(y_test, y_test_prob))
    cm = confusion_matrix(y_test, y_test_pred, labels=[0, 1]).tolist()
    prec, rec, f1_cls, sup = precision_recall_fscore_support(y_test, y_test_pred, labels=[0, 1], zero_division=0)

    per_record_eval: List[Dict[str, Any]] = []
    for rid in TEST_RECORDS:
        mask = g_test == rid
        if np.any(mask):
            r_acc = float(accuracy_score(y_test[mask], y_test_pred[mask]))
            per_record_eval.append(
                {
                    "record_id": rid,
                    "total_beats": int(mask.sum()),
                    "normal_beats": int((y_test[mask] == 0).sum()),
                    "arrhythmia_beats": int((y_test[mask] == 1).sum()),
                    "accuracy_pct": round(r_acc * 100.0, 2),
                }
            )

    ECG_ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    joblib.dump(final_pipeline, ECG_MODEL_PATH, compress=3)

    report: Dict[str, Any] = {
        "model_version": MODEL_VERSION,
        "selected_model": best_name,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "elapsed_seconds": round(time.perf_counter() - t_start, 2),
        "random_seed": RANDOM_SEED,
        "dataset_name": "PhysioNet MIT-BIH Arrhythmia Database (mitdb v1.0.0)",
        "dataset_url": "https://physionet.org/content/mitdb/1.0.0/",
        "license": "Open Data Commons Attribution License v1.0 (ODC-By 1.0)",
        "preprocessing": {
            "sampling_rate_hz": 360.0,
            "lead_selection": "Primary MLII lead (fallback channel 0)",
            "bandpass_filter": "0.5 - 40.0 Hz 4th-order zero-phase Butterworth (sosfiltfilt)",
            "beat_detector": "NeuroKit2 nk.ecg_peaks(method='neurokit') from filtered signal only",
            "annotation_match_tolerance_ms": 100.0,
            "label_mapping": {
                "0_Normal": ["N", "L", "R", "e", "j"],
                "1_Arrhythmia": ["A", "a", "J", "S", "V", "E", "F"],
                "excluded": ["Paced records 102,104,107,217 and non-beat/paced symbols (/ , f, Q, +, ~)"],
            },
            "feature_count": len(FEATURE_NAMES),
            "feature_names": list(FEATURE_NAMES),
            "leakage_guard": "RobustScaler and SelectKBest fit strictly inside training folds & full TRAIN_RECORDS only; all RR/template normalization computed locally within each record.",
        },
        "split": {
            "protocol": "Record-disjoint outer holdout (16 Train records vs 8 Held-out Test records) + 5-fold StratifiedGroupKFold inside Train",
            "train_records": list(TRAIN_RECORDS),
            "test_records": list(TEST_RECORDS),
            "train_total_beats": int(len(y_train)),
            "train_class_counts": {"Normal": int((y_train == 0).sum()), "Arrhythmia": int((y_train == 1).sum())},
            "test_total_beats": int(len(y_test)),
            "test_class_counts": {"Normal": int((y_test == 0).sum()), "Arrhythmia": int((y_test == 1).sum())},
            "train_record_stats": train_stats,
            "test_record_stats": test_stats,
        },
        "cross_validation_5fold": cv_summary,
        "held_out_evaluation": {
            "accuracy_pct": round(test_acc * 100.0, 2),
            "target_accuracy_pct": 85.0,
            "target_met": bool(test_acc >= 0.85),
            "macro_f1": round(test_macro_f1, 4),
            "weighted_f1": round(test_weighted_f1, 4),
            "roc_auc": round(test_auc, 4),
            "confusion_matrix_labels": ["Normal (0)", "Arrhythmia (1)"],
            "confusion_matrix": cm,
            "per_class_metrics": {
                "Normal": {
                    "label": 0,
                    "precision": round(float(prec[0]), 4),
                    "recall": round(float(rec[0]), 4),
                    "f1_score": round(float(f1_cls[0]), 4),
                    "support": int(sup[0]),
                },
                "Arrhythmia": {
                    "label": 1,
                    "precision": round(float(prec[1]), 4),
                    "recall": round(float(rec[1]), 4),
                    "f1_score": round(float(f1_cls[1]), 4),
                    "support": int(sup[1]),
                },
            },
            "per_record_accuracy": per_record_eval,
        },
        "software_versions": {
            "python": sys.version.split()[0],
            "wfdb": getattr(wfdb, "__version__", "unknown"),
            "neurokit2": getattr(nk, "__version__", "unknown"),
            "scikit_learn": getattr(sklearn, "__version__", "unknown"),
            "scipy": getattr(scipy, "__version__", "unknown"),
            "numpy": getattr(np, "__version__", "unknown"),
            "joblib": getattr(joblib, "__version__", "unknown"),
        },
    }

    with open(ECG_EVAL_REPORT_PATH, "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)

    print("\n================ HELD-OUT RECORD-DISJOINT TEST EVALUATION ================")
    print(f"Held-out Accuracy : {test_acc * 100.0:.2f}% (Target >= 85.0%: {'MET' if test_acc >= 0.85 else 'NOT MET'})")
    print(f"Macro F1 / AUC    : {test_macro_f1:.4f} / {test_auc:.4f}")
    print(f"Confusion Matrix  : {cm}")
    print(classification_report(y_test, y_test_pred, target_names=["Normal (0)", "Arrhythmia (1)"], digits=4))
    print(f"Saved model -> {ECG_MODEL_PATH}")
    print(f"Saved report -> {ECG_EVAL_REPORT_PATH}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
