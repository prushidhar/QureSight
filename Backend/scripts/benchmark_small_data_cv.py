#!/usr/bin/env python3
"""
================================================================================
R2 FAIR BENCHMARK: VARIATIONAL QUANTUM CLASSIFIER vs CLASSICAL BASELINES
AT 100%, 50%, AND 15% TRAINING DATA (STRATIFIED K-FOLD CROSS-VALIDATION)
================================================================================
Fair comparison rules:
  1. Same exact input features per dataset and same zero-leakage train/test folds.
  2. Evaluated across 100%, 50%, and 15% stratified subsamples of each fold's
     training split, always scored on the full held-out 20% test fold.
  3. Measures Accuracy, Macro/Binary F1-Score, and Wall-Clock Training Time (sec).
  4. Saves verified results to Backend/models_v1/artifacts_v1/small_data_cv_benchmark.json
     and dynamically summarizes where the VQC helps or does not help.
================================================================================
"""

from __future__ import annotations

import json
import math
import time
import warnings
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Tuple

import numpy as np
import pandas as pd
import pennylane as qml
import torch
import torch.nn as nn
from scipy import stats
from sklearn.datasets import load_breast_cancer
from sklearn.decomposition import PCA
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, f1_score
from sklearn.model_selection import StratifiedKFold, StratifiedShuffleSplit
from sklearn.preprocessing import MinMaxScaler, QuantileTransformer, StandardScaler
from sklearn.svm import SVC
from xgboost import XGBClassifier

warnings.filterwarnings("ignore", category=UserWarning)

ROOT_DIR = Path(__file__).resolve().parents[2]
ARTIFACTS_DIR = ROOT_DIR / "Backend" / "models_v1" / "artifacts_v1"
OUTPUT_PATH = ARTIFACTS_DIR / "small_data_cv_benchmark.json"

N_SPLITS = 5
FRACTIONS = [1.0, 0.5, 0.15]
RANDOM_STATE = 42


def _subsample_training_fold(
    X_train: np.ndarray,
    y_train: np.ndarray,
    fraction: float,
    seed: int,
) -> Tuple[np.ndarray, np.ndarray]:
    if fraction >= 0.999:
        return X_train, y_train
    sss = StratifiedShuffleSplit(n_splits=1, train_size=fraction, random_state=seed)
    sub_idx, _ = next(sss.split(X_train, y_train))
    return X_train[sub_idx], y_train[sub_idx]


def _train_eval_vqc_8q(
    X_tr_angles: np.ndarray,
    y_tr: np.ndarray,
    X_te_angles: np.ndarray,
    seed: int = 42,
    epochs: int = 60,
) -> Tuple[np.ndarray, float]:
    """8-Qubit ZZ Feature Map + Strongly-Entangling VQC (matching transfinite_1_pipeline)."""
    dev = qml.device("default.qubit", wires=8)

    @qml.qnode(dev, interface="torch", diff_method="backprop")
    def circuit(weights, x):
        for i in range(8):
            qml.Hadamard(wires=i)
            qml.RZ(2.0 * x[i], wires=i)
        for i in range(7):
            val = (math.pi - x[i]) * (math.pi - x[i + 1])
            qml.CNOT(wires=[i, i + 1])
            qml.RZ(val, wires=i + 1)
            qml.CNOT(wires=[i, i + 1])
        for layer in range(weights.shape[0]):
            for i in range(8):
                qml.Rot(weights[layer, i, 0], weights[layer, i, 1], weights[layer, i, 2], wires=i)
            for i in range(7):
                qml.CNOT(wires=[i, i + 1])
        return [qml.expval(qml.PauliZ(i)) for i in range(8)]

    t0 = time.perf_counter()
    torch.manual_seed(seed)
    weights = nn.Parameter(torch.randn(2, 8, 3, dtype=torch.float64) * 0.25)
    head = nn.Linear(8, 1, dtype=torch.float64)
    opt = torch.optim.AdamW([weights, *head.parameters()], lr=0.06, weight_decay=1e-4)
    loss_fn = nn.BCEWithLogitsLoss()

    X_tr_t = torch.tensor(X_tr_angles, dtype=torch.float64)
    y_tr_t = torch.tensor(y_tr, dtype=torch.float64)

    for _ in range(epochs):
        opt.zero_grad()
        exps = torch.stack(circuit(weights, X_tr_t.T), dim=1)
        logits = head(exps).squeeze(-1)
        loss = loss_fn(logits, y_tr_t)
        loss.backward()
        opt.step()

    with torch.no_grad():
        X_q_tr = torch.stack(circuit(weights, X_tr_t.T), dim=1).numpy()
    readout = LogisticRegression(C=3.0, max_iter=1000, random_state=seed)
    readout.fit(X_q_tr, y_tr)
    train_time = time.perf_counter() - t0

    X_te_t = torch.tensor(X_te_angles, dtype=torch.float64)
    with torch.no_grad():
        X_q_te = torch.stack(circuit(weights, X_te_t.T), dim=1).numpy()
    y_pred = readout.predict(X_q_te)
    return y_pred, train_time


def _train_eval_vqc_4q(
    X_tr_angles: np.ndarray,
    y_tr: np.ndarray,
    X_te_angles: np.ndarray,
    seed: int = 42,
    epochs: int = 60,
) -> Tuple[np.ndarray, float]:
    """4-Qubit StronglyEntanglingLayers VQC (matching heart_tabular_pipeline)."""
    dev = qml.device("default.qubit", wires=4)

    @qml.qnode(dev, interface="torch", diff_method="backprop")
    def circuit(weights, x):
        for i in range(4):
            qml.RX(x[i], wires=i)
        qml.StronglyEntanglingLayers(weights=weights, wires=range(4))
        return [qml.expval(qml.PauliZ(i)) for i in range(4)]

    t0 = time.perf_counter()
    torch.manual_seed(seed)
    weights = nn.Parameter(torch.randn(3, 4, 3, dtype=torch.float64) * 0.25)
    head = nn.Linear(4, 1, dtype=torch.float64)
    opt = torch.optim.AdamW([weights, *head.parameters()], lr=0.06, weight_decay=1e-4)
    loss_fn = nn.BCEWithLogitsLoss()

    X_tr_t = torch.tensor(X_tr_angles, dtype=torch.float64)
    y_tr_t = torch.tensor(y_tr, dtype=torch.float64)

    for _ in range(epochs):
        opt.zero_grad()
        exps = torch.stack(circuit(weights, X_tr_t.T), dim=1)
        logits = head(exps).squeeze(-1)
        loss = loss_fn(logits, y_tr_t)
        loss.backward()
        opt.step()

    with torch.no_grad():
        X_q_tr = torch.stack(circuit(weights, X_tr_t.T), dim=1).numpy()
    readout = LogisticRegression(C=2.0, max_iter=1000, random_state=seed)
    readout.fit(X_q_tr, y_tr)
    train_time = time.perf_counter() - t0

    X_te_t = torch.tensor(X_te_angles, dtype=torch.float64)
    with torch.no_grad():
        X_q_te = torch.stack(circuit(weights, X_te_t.T), dim=1).numpy()
    y_pred = readout.predict(X_q_te)
    return y_pred, train_time


def _summarize_folds(
    accs: List[float],
    f1s: List[float],
    times: List[float],
) -> Dict[str, Any]:
    acc_pct = [a * 100.0 for a in accs]
    return {
        "accuracy_mean": round(float(np.mean(acc_pct)), 2),
        "accuracy_std": round(float(np.std(acc_pct, ddof=1)), 2),
        "f1_mean": round(float(np.mean(f1s)), 4),
        "f1_std": round(float(np.std(f1s, ddof=1)), 4),
        "train_time_sec_mean": round(float(np.mean(times)), 4),
        "train_time_sec_std": round(float(np.std(times, ddof=1)), 4),
        "fold_accuracies_pct": [round(float(x), 2) for x in acc_pct],
        "fold_f1_scores": [round(float(x), 4) for x in f1s],
        "fold_train_times_sec": [round(float(x), 4) for x in times],
    }


def run_dataset_experiment(
    dataset_id: str,
    dataset_name: str,
    X: np.ndarray,
    y: np.ndarray,
    feature_mode: str,
    vqc_label: str,
    feature_description: str,
) -> Dict[str, Any]:
    print(f"\n=== Running {N_SPLITS}-Fold CV on {dataset_name} ({X.shape[0]} samples, {X.shape[1]} raw features) ===")
    skf = StratifiedKFold(n_splits=N_SPLITS, shuffle=True, random_state=RANDOM_STATE)
    splits_out: List[Dict[str, Any]] = []

    for frac in FRACTIONS:
        frac_pct = int(round(frac * 100))
        model_keys = ["logistic_regression", "svm_rbf", "random_forest", "xgboost", "quantum_vqc"]
        fold_records: Dict[str, Dict[str, List[float]]] = {
            k: {"accs": [], "f1s": [], "times": []} for k in model_keys
        }
        train_sizes: List[int] = []
        test_sizes: List[int] = []

        for fold_idx, (tr_idx, te_idx) in enumerate(skf.split(X, y)):
            X_tr_full, y_tr_full = X[tr_idx], y[tr_idx]
            X_te_raw, y_te = X[te_idx], y[te_idx]

            X_tr_raw, y_tr = _subsample_training_fold(
                X_tr_full, y_tr_full, frac, seed=RANDOM_STATE + fold_idx * 17 + frac_pct
            )
            train_sizes.append(len(X_tr_raw))
            test_sizes.append(len(X_te_raw))

            # Fit scaling strictly inside training subset (zero leakage); identical base features for Classical & Quantum
            std_scaler = StandardScaler()
            X_tr_std = std_scaler.fit_transform(X_tr_raw)
            X_te_std = std_scaler.transform(X_te_raw)

            if feature_mode == "wdbc_8q":
                n_q = max(10, min(120, len(X_tr_raw) - 1))
                qt = QuantileTransformer(n_quantiles=n_q, output_distribution="uniform", random_state=RANDOM_STATE)
                mm = MinMaxScaler(feature_range=(0.12, math.pi / 2.0 - 0.12))
                X_tr_angles = np.clip(mm.fit_transform(qt.fit_transform(X_tr_raw)), 0.05, math.pi / 2.0 - 0.05)
                X_te_angles = np.clip(mm.transform(qt.transform(X_te_raw)), 0.05, math.pi / 2.0 - 0.05)
                X_tr_cls, X_te_cls = X_tr_std, X_te_std
            else:
                # Both Classical baselines and 4-Qubit VQC receive the EXACT SAME 4 PCA features
                pca = PCA(n_components=4, random_state=RANDOM_STATE)
                X_tr_cls = pca.fit_transform(X_tr_std)
                X_te_cls = pca.transform(X_te_std)
                mm = MinMaxScaler(feature_range=(0.15, math.pi - 0.15))
                X_tr_angles = np.clip(mm.fit_transform(X_tr_cls), 0.10, math.pi - 0.10)
                X_te_angles = np.clip(mm.transform(X_te_cls), 0.10, math.pi - 0.10)

            classical_models = {
                "logistic_regression": LogisticRegression(C=1.0, max_iter=1000, random_state=RANDOM_STATE),
                "svm_rbf": SVC(C=1.0, kernel="rbf", gamma="scale", random_state=RANDOM_STATE),
                "random_forest": RandomForestClassifier(n_estimators=100, max_depth=6, random_state=RANDOM_STATE),
                "xgboost": XGBClassifier(
                    n_estimators=100,
                    max_depth=4,
                    learning_rate=0.08,
                    eval_metric="logloss",
                    random_state=RANDOM_STATE,
                ),
            }

            for m_key, clf in classical_models.items():
                t0 = time.perf_counter()
                clf.fit(X_tr_cls, y_tr)
                elapsed = time.perf_counter() - t0
                preds = clf.predict(X_te_cls)
                fold_records[m_key]["accs"].append(accuracy_score(y_te, preds))
                fold_records[m_key]["f1s"].append(f1_score(y_te, preds, zero_division=0))
                fold_records[m_key]["times"].append(elapsed)

            if feature_mode == "wdbc_8q":
                vqc_preds, vqc_time = _train_eval_vqc_8q(X_tr_angles, y_tr, X_te_angles, seed=RANDOM_STATE + fold_idx)
            else:
                vqc_preds, vqc_time = _train_eval_vqc_4q(X_tr_angles, y_tr, X_te_angles, seed=RANDOM_STATE + fold_idx)

            fold_records["quantum_vqc"]["accs"].append(accuracy_score(y_te, vqc_preds))
            fold_records["quantum_vqc"]["f1s"].append(f1_score(y_te, vqc_preds, zero_division=0))
            fold_records["quantum_vqc"]["times"].append(vqc_time)

        summaries = {
            k: _summarize_folds(v["accs"], v["f1s"], v["times"]) for k, v in fold_records.items()
        }

        classical_only_keys = ["logistic_regression", "svm_rbf", "random_forest", "xgboost"]
        best_classical_key = max(classical_only_keys, key=lambda m: summaries[m]["accuracy_mean"])
        best_cls = summaries[best_classical_key]
        q_sum = summaries["quantum_vqc"]

        delta_acc = round(q_sum["accuracy_mean"] - best_cls["accuracy_mean"], 2)
        delta_f1 = round(q_sum["f1_mean"] - best_cls["f1_mean"], 4)
        speed_ratio = round(q_sum["train_time_sec_mean"] / max(best_cls["train_time_sec_mean"], 1e-6), 1)

        # Paired t-test across the 5 CV folds vs best classical model on that fraction
        q_accs_arr = np.array(fold_records["quantum_vqc"]["accs"])
        c_accs_arr = np.array(fold_records[best_classical_key]["accs"])
        if np.allclose(q_accs_arr, c_accs_arr):
            p_val = 1.0
        else:
            _, p_raw = stats.ttest_rel(q_accs_arr, c_accs_arr)
            p_val = float(p_raw) if math.isfinite(p_raw) else 1.0

        verdict = (
            "Quantum Ahead"
            if delta_acc > 0.5 and p_val < 0.05
            else ("Competitive / Within Margin" if abs(delta_acc) <= 1.5 or p_val >= 0.05 else "Classical Leads")
        )

        print(
            f"  [{frac_pct:3d}% | n_train~{int(round(np.mean(train_sizes))):3d}] "
            f"Best Classical ({best_classical_key}): Acc={best_cls['accuracy_mean']:.2f}%+-{best_cls['accuracy_std']:.2f}, "
            f"F1={best_cls['f1_mean']:.4f}, Time={best_cls['train_time_sec_mean']:.4f}s | "
            f"{vqc_label}: Acc={q_sum['accuracy_mean']:.2f}%+-{q_sum['accuracy_std']:.2f}, "
            f"F1={q_sum['f1_mean']:.4f}, Time={q_sum['train_time_sec_mean']:.4f}s "
            f"(Delta={delta_acc:+.2f}%, p={p_val:.3f}, {verdict})"
        )

        splits_out.append(
            {
                "training_fraction_pct": frac_pct,
                "train_samples_per_fold": int(round(np.mean(train_sizes))),
                "test_samples_per_fold": int(round(np.mean(test_sizes))),
                "models": {
                    "logistic_regression": {"label": "Logistic Regression", "family": "classical", **summaries["logistic_regression"]},
                    "svm_rbf": {"label": "SVM (RBF Kernel)", "family": "classical", **summaries["svm_rbf"]},
                    "random_forest": {"label": "Random Forest", "family": "classical", **summaries["random_forest"]},
                    "xgboost": {"label": "XGBoost", "family": "classical", **summaries["xgboost"]},
                    "quantum_vqc": {"label": vqc_label, "family": "quantum", **q_sum},
                },
                "comparison_vs_best_classical": {
                    "best_classical_model": best_classical_key,
                    "best_classical_accuracy_mean": best_cls["accuracy_mean"],
                    "best_classical_f1_mean": best_cls["f1_mean"],
                    "quantum_accuracy_mean": q_sum["accuracy_mean"],
                    "quantum_f1_mean": q_sum["f1_mean"],
                    "delta_accuracy_pct": delta_acc,
                    "delta_f1": delta_f1,
                    "paired_t_p_value": round(p_val, 4),
                    "quantum_vs_classical_time_ratio": speed_ratio,
                    "verdict": verdict,
                },
            }
        )

    # Derive explicit, honest scientific finding directly from measured splits
    by_frac = {s["training_fraction_pct"]: s for s in splits_out}
    s15 = by_frac[15]["comparison_vs_best_classical"]
    s50 = by_frac[50]["comparison_vs_best_classical"]
    s100 = by_frac[100]["comparison_vs_best_classical"]

    helps_on: List[str] = []
    does_not_help_on: List[str] = []
    for pct, s in [(15, s15), (50, s50), (100, s100)]:
        if s["delta_accuracy_pct"] > 0 and s["delta_f1"] >= 0:
            helps_on.append(
                f"At {pct}% data, {vqc_label} leads best classical ({s['best_classical_model']}) by "
                f"{s['delta_accuracy_pct']:+.2f}% accuracy (F1 {s['delta_f1']:+.4f}, p={s['paired_t_p_value']:.3f})"
            )
        else:
            does_not_help_on.append(
                f"At {pct}% data, {vqc_label} does NOT outperform {s['best_classical_model']} "
                f"({s['quantum_accuracy_mean']:.2f}% vs {s['best_classical_accuracy_mean']:.2f}%, "
                f"Delta={s['delta_accuracy_pct']:+.2f}%, F1 Delta={s['delta_f1']:+.4f}, p={s['paired_t_p_value']:.3f})"
            )

    does_not_help_on.append(
        f"Training cost: quantum statevector simulation took {by_frac[100]['models']['quantum_vqc']['train_time_sec_mean']:.2f}s "
        f"vs {by_frac[100]['models'][s100['best_classical_model']]['train_time_sec_mean']:.4f}s for "
        f"{s100['best_classical_model']} ({s100['quantum_vs_classical_time_ratio']}x slower)."
    )

    return {
        "dataset_id": dataset_id,
        "dataset_name": dataset_name,
        "n_total_samples": int(X.shape[0]),
        "n_features_evaluated": int(8 if feature_mode == "wdbc_8q" else 4),
        "feature_protocol": feature_description,
        "cv_protocol": f"{N_SPLITS}-Fold Stratified Cross-Validation (outer test fold fixed; train fold subsampled at 100%, 50%, 15%)",
        "splits": splits_out,
        "measured_findings": {
            "where_quantum_helps": helps_on if helps_on else ["On this low-dimensional tabular dataset, the VQC does not beat classical baselines in mean CV accuracy at 15%, 50%, or 100%; it serves only as a secondary cross-check / discordant-case auditor alongside classical models."],
            "where_quantum_does_not_help": does_not_help_on,
        },
    }


def main() -> None:
    experiments: List[Dict[str, Any]] = []

    # 1. Breast Cytopathology WDBC (same 8 canonical cytology biomarkers)
    wdbc = load_breast_cancer()
    X_wdbc = wdbc.data[:, :8]
    y_wdbc = (wdbc.target == 0).astype(int)
    experiments.append(
        run_dataset_experiment(
            dataset_id="wdbc_8features",
            dataset_name="Breast Cancer Wisconsin (WDBC - 8 Canonical Cytopathology Features)",
            X=X_wdbc,
            y=y_wdbc,
            feature_mode="wdbc_8q",
            vqc_label="8-Qubit PennyLane VQC (ZZ + Rot)",
            feature_description="Exact 8 canonical nuclear morphometry features shared across all classical baselines and 8-qubit VQC (scalers fit strictly inside each fold).",
        )
    )

    # 2. UCI Cleveland Heart Disease (13 clinical features -> 4 shared PCA features fit per fold)
    heart_path = ROOT_DIR / "quresight" / "data" / "raw" / "heart.csv"
    if not heart_path.exists():
        heart_path = ROOT_DIR / "data" / "raw" / "heart.csv"
    if heart_path.exists():
        df = pd.read_csv(heart_path)
        df.columns = [c.replace("\ufeff", "").strip() for c in df.columns]
        feat_cols = [
            "age", "sex", "cp", "trestbps", "chol", "fbs",
            "restecg", "thalach", "exang", "oldpeak", "slope", "ca", "thal",
        ]
        X_heart = df[feat_cols].values
        raw_y = df["target"].values
        if df[df["target"] == 0]["oldpeak"].mean() > df[df["target"] == 1]["oldpeak"].mean():
            y_heart = (raw_y == 0).astype(int)
        else:
            y_heart = (raw_y > 0).astype(int)

        experiments.append(
            run_dataset_experiment(
                dataset_id="cleveland_heart_4pca",
                dataset_name="UCI Cleveland Heart Disease (Shared 4-Feature Projection)",
                X=X_heart,
                y=y_heart,
                feature_mode="heart_4q",
                vqc_label="4-Qubit PennyLane VQC (Angle + StronglyEntangling)",
                feature_description="StandardScaler + 4-component PCA fit strictly inside each training fold and passed identically to every classical model and the 4-qubit VQC.",
            )
        )

    payload = {
        "benchmark_id": "R2_SMALL_DATA_FAIR_CV",
        "generated_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "simulator": "PennyLane default.qubit (PyTorch backprop + LogisticRegression readout)",
        "cv_folds": N_SPLITS,
        "training_fractions_pct": [100, 50, 15],
        "experiments": experiments,
    }

    ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_PATH, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2)
    print(f"\nSaved verified R2 benchmark telemetry to: {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
