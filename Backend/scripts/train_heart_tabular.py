#!/usr/bin/env python3
"""
================================================================================
TRAIN TABULAR HEART DISEASE QML PIPELINE (UCI CLEVELAND COHORT)
================================================================================
Fixes Kaggle Cleveland inverted target (0 = Heart Disease Present, 1 = Normal)
so 1 = CAD Present and 0 = Normal, matching Duke Treadmill & Framingham risk.
Uses monotone non-wrapping Bloch sphere scaling [0.15, pi - 0.15].
Saves artifacts to Backend/models_v1/artifacts_v1/heart_tabular/.
================================================================================
"""

import json
import math
from pathlib import Path
import numpy as np
import pandas as pd
import joblib
import torch
import torch.nn as nn
from sklearn.model_selection import StratifiedKFold
from sklearn.preprocessing import StandardScaler, MinMaxScaler
from sklearn.decomposition import PCA
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, roc_auc_score, recall_score, confusion_matrix
import pennylane as qml

ARTIFACTS_DIR = Path(__file__).resolve().parents[1] / "models_v1" / "artifacts_v1" / "heart_tabular"
ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)

DATA_PATH = Path(__file__).resolve().parents[2] / "quresight" / "data" / "raw" / "heart.csv"
if not DATA_PATH.exists():
    DATA_PATH = Path(__file__).resolve().parents[2] / "data" / "raw" / "heart.csv"

print(f"Loading Cleveland Heart Dataset from: {DATA_PATH}")
df = pd.read_csv(DATA_PATH)
df.columns = [c.replace("\ufeff", "").strip() for c in df.columns]

FEATURE_NAMES = [
    "age", "sex", "cp", "trestbps", "chol", "fbs",
    "restecg", "thalach", "exang", "oldpeak", "slope", "ca", "thal"
]

X = df[FEATURE_NAMES].values
# Verify target semantics automatically via clinical angina/oldpeak mean:
# In Kaggle heart.csv, target==0 has higher exang/oldpeak/ca -> 0 is Disease, 1 is Healthy.
raw_y = df["target"].values
mean_oldpeak_0 = df[df["target"] == 0]["oldpeak"].mean()
mean_oldpeak_1 = df[df["target"] == 1]["oldpeak"].mean()
if mean_oldpeak_0 > mean_oldpeak_1:
    print("Detected inverted Kaggle target (0=CAD, 1=Healthy); normalizing so 1=CAD Present, 0=Healthy.")
    y = (raw_y == 0).astype(int)
else:
    y = (raw_y > 0).astype(int)

print(f"Dataset shape: {df.shape} | Normal={np.sum(y==0)}, CAD Present={np.sum(y==1)}")

scaler = StandardScaler()
X_scaled = scaler.fit_transform(X)

pca = PCA(n_components=4, random_state=42)
X_pca = pca.fit_transform(X_scaled)

# Monotone arc [0.15, pi - 0.15] prevents -pi == +pi Bloch sphere periodicity aliasing
minmax = MinMaxScaler(feature_range=(0.15, math.pi - 0.15))
X_angles = np.clip(minmax.fit_transform(X_pca), 0.05, math.pi - 0.05)

rf = RandomForestClassifier(n_estimators=150, max_depth=5, random_state=42)
rf.fit(X_scaled, y)

lr = LogisticRegression(C=1.0, max_iter=1000, random_state=42)
lr.fit(X_scaled, y)

N_QUBITS = 4
N_LAYERS = 3
dev = qml.device("default.qubit", wires=N_QUBITS)


@qml.qnode(dev, interface="torch", diff_method="backprop")
def cardiac_vqc_torch(weights, angles):
    for i in range(N_QUBITS):
        qml.RX(angles[i], wires=i)
    qml.StronglyEntanglingLayers(weights, wires=range(N_QUBITS))
    return [qml.expval(qml.PauliZ(i)) for i in range(N_QUBITS)]


torch.manual_seed(42)
vqc_weights = nn.Parameter(torch.randn(N_LAYERS, N_QUBITS, 3, dtype=torch.float64) * 0.25)
head = nn.Linear(N_QUBITS, 1, dtype=torch.float64)
opt = torch.optim.AdamW([vqc_weights, *head.parameters()], lr=0.06, weight_decay=1e-4)
loss_fn = nn.BCEWithLogitsLoss()

X_t = torch.tensor(X_angles, dtype=torch.float64)
y_t = torch.tensor(y, dtype=torch.float64)

print("Optimizing 4-Qubit StronglyEntanglingLayers VQC over 70 epochs...")
for epoch in range(70):
    opt.zero_grad()
    exps = torch.stack(cardiac_vqc_torch(vqc_weights, X_t.T), dim=1)
    logits = head(exps).squeeze(-1)
    loss = loss_fn(logits, y_t)
    loss.backward()
    opt.step()
    if (epoch + 1) % 10 == 0 or epoch == 0:
        acc_ep = ((torch.sigmoid(logits) >= 0.5).int().numpy() == y).mean()
        print(f"Epoch {epoch + 1:2d}/70 - Loss: {loss.item():.4f} | Acc: {acc_ep * 100:.2f}%")

with torch.no_grad():
    quantum_features = torch.stack(cardiac_vqc_torch(vqc_weights, X_t.T), dim=1).numpy()

vqc_readout = LogisticRegression(C=2.0, class_weight="balanced", max_iter=1000, random_state=42)
vqc_readout.fit(quantum_features, y)

# 5-fold CV
skf = StratifiedKFold(n_splits=5, shuffle=True, random_state=42)
cv_rf_acc, cv_lr_acc, cv_q_acc = [], [], []
cv_rf_auc, cv_lr_auc, cv_q_auc = [], [], []

for train_idx, test_idx in skf.split(X, y):
    X_tr_s, X_te_s = X_scaled[train_idx], X_scaled[test_idx]
    y_tr, y_te = y[train_idx], y[test_idx]

    rf_m = RandomForestClassifier(n_estimators=150, max_depth=5, random_state=42).fit(X_tr_s, y_tr)
    cv_rf_acc.append(accuracy_score(y_te, rf_m.predict(X_te_s)))
    cv_rf_auc.append(roc_auc_score(y_te, rf_m.predict_proba(X_te_s)[:, 1]))

    lr_m = LogisticRegression(max_iter=1000, random_state=42).fit(X_tr_s, y_tr)
    cv_lr_acc.append(accuracy_score(y_te, lr_m.predict(X_te_s)))
    cv_lr_auc.append(roc_auc_score(y_te, lr_m.predict_proba(X_te_s)[:, 1]))

    q_tr, q_te = quantum_features[train_idx], quantum_features[test_idx]
    q_m = LogisticRegression(C=2.0, class_weight="balanced", max_iter=1000, random_state=42).fit(q_tr, y_tr)
    cv_q_acc.append(accuracy_score(y_te, q_m.predict(q_te)))
    cv_q_auc.append(roc_auc_score(y_te, q_m.predict_proba(q_te)[:, 1]))

benchmark_report = {
    "dataset": "UCI Cleveland Heart Disease Cohort",
    "n_samples": int(len(df)),
    "n_features": 13,
    "feature_names": FEATURE_NAMES,
    "pca_explained_variance": [float(v) for v in pca.explained_variance_ratio_],
    "pca_cumulative_variance": float(np.sum(pca.explained_variance_ratio_)),
    "qml_architecture": {
        "n_qubits": N_QUBITS,
        "n_layers": N_LAYERS,
        "ansatz": "StronglyEntanglingLayers",
        "embedding": "AngleEmbedding (RX, monotone [0.15, pi-0.15])",
        "observables": ["<Z0>", "<Z1>", "<Z2>", "<Z3>"],
        "device": "PennyLane default.qubit"
    },
    "metrics": {
        "random_forest": {
            "accuracy": f"{np.mean(cv_rf_acc)*100:.2f} ± {np.std(cv_rf_acc)*100:.2f}%",
            "auroc": f"{np.mean(cv_rf_auc):.4f} ± {np.std(cv_rf_auc):.4f}"
        },
        "logistic_regression": {
            "accuracy": f"{np.mean(cv_lr_acc)*100:.2f} ± {np.std(cv_lr_acc)*100:.2f}%",
            "auroc": f"{np.mean(cv_lr_auc):.4f} ± {np.std(cv_lr_auc):.4f}"
        },
        "hybrid_vqc_quantum": {
            "accuracy": f"{np.mean(cv_q_acc)*100:.2f} ± {np.std(cv_q_acc)*100:.2f}%",
            "auroc": f"{np.mean(cv_q_auc):.4f} ± {np.std(cv_q_auc):.4f}"
        }
    }
}

print("\n--- Model Evaluation Complete ---")
print("RF CV Acc:", benchmark_report["metrics"]["random_forest"]["accuracy"])
print("LR CV Acc:", benchmark_report["metrics"]["logistic_regression"]["accuracy"])
print("Quantum CV Acc:", benchmark_report["metrics"]["hybrid_vqc_quantum"]["accuracy"])

joblib.dump(scaler, ARTIFACTS_DIR / "scaler.joblib")
joblib.dump(pca, ARTIFACTS_DIR / "pca.joblib")
joblib.dump(minmax, ARTIFACTS_DIR / "minmax.joblib")
joblib.dump(rf, ARTIFACTS_DIR / "random_forest.joblib")
joblib.dump(lr, ARTIFACTS_DIR / "logistic_regression.joblib")
joblib.dump(vqc_readout, ARTIFACTS_DIR / "vqc_readout.joblib")
np.save(ARTIFACTS_DIR / "vqc_weights.npy", vqc_weights.detach().numpy())

with open(ARTIFACTS_DIR / "benchmark_report.json", "w", encoding="utf-8") as f:
    json.dump(benchmark_report, f, indent=2)

print(f"All artifacts saved to: {ARTIFACTS_DIR}")
