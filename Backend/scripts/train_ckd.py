#!/usr/bin/env python3
"""
================================================================================
TRAIN CKD (CHRONIC KIDNEY DISEASE) 4-QUBIT VQC PIPELINE
================================================================================
Uses RobustScaler -> PCA(4) -> monotone [0.15, pi - 0.15] scaling to eliminate
-pi == +pi Bloch sphere periodicity collisions, trained via PyTorch+PennyLane.
Saves artifacts to Backend/models_v1/artifacts_v1/ckd/.
================================================================================
"""

import json
import math
from pathlib import Path
import numpy as np
import joblib
import torch
import torch.nn as nn
from sklearn.preprocessing import RobustScaler, MinMaxScaler
from sklearn.decomposition import PCA
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, confusion_matrix, roc_auc_score
import pennylane as qml

ARTIFACTS_DIR = Path(__file__).resolve().parents[1] / "models_v1" / "artifacts_v1" / "ckd"
ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)


def generate_ckd_data(n_samples=400, random_state=42):
    rng = np.random.RandomState(random_state)
    n_pos = n_samples // 2
    n_neg = n_samples - n_pos

    X_neg = np.column_stack([
        rng.normal(42.0, 14.0, n_neg).clip(18, 90),
        rng.normal(74.0, 8.0, n_neg).clip(55, 110),
        rng.choice([1.020, 1.025], size=n_neg, p=[0.55, 0.45]),
        rng.choice([0, 1], size=n_neg, p=[0.95, 0.05]),
        rng.normal(100.0, 16.0, n_neg).clip(70, 150),
        rng.normal(28.0, 8.0, n_neg).clip(12, 48),
        rng.normal(0.9, 0.2, n_neg).clip(0.4, 1.3),
        rng.normal(15.0, 1.4, n_neg).clip(12.0, 18.0),
    ])
    y_neg = np.zeros(n_neg, dtype=int)

    X_pos = np.column_stack([
        rng.normal(60.0, 12.0, n_pos).clip(20, 90),
        rng.normal(88.0, 14.0, n_pos).clip(60, 140),
        rng.choice([1.005, 1.010, 1.015], size=n_pos, p=[0.3, 0.45, 0.25]),
        rng.choice([2, 3, 4, 5], size=n_pos, p=[0.25, 0.35, 0.25, 0.15]),
        rng.normal(185.0, 60.0, n_pos).clip(90, 380),
        rng.normal(78.0, 35.0, n_pos).clip(30, 210),
        rng.normal(4.4, 2.5, n_pos).clip(1.5, 14.0),
        rng.normal(9.8, 2.0, n_pos).clip(5.0, 13.5),
    ])
    y_pos = np.ones(n_pos, dtype=int)

    X = np.vstack([X_neg, X_pos])
    y = np.concatenate([y_neg, y_pos])
    idx = rng.permutation(n_samples)
    return X[idx], y[idx]


print("1. Preparing CKD Cohort Dataset...")
X, y = generate_ckd_data(n_samples=400, random_state=42)

scaler = RobustScaler()
X_scaled = np.clip(scaler.fit_transform(X), -5.0, 5.0)

pca = PCA(n_components=4, random_state=42)
X_pca = pca.fit_transform(X_scaled)

minmax = MinMaxScaler(feature_range=(0.15, math.pi - 0.15))
X_angles = np.clip(minmax.fit_transform(X_pca), 0.05, math.pi - 0.05)

N_QUBITS = 4
N_LAYERS = 2
dev = qml.device("default.qubit", wires=N_QUBITS)


@qml.qnode(dev, interface="torch", diff_method="backprop")
def ckd_circuit_torch(weights, angles):
    for i in range(N_QUBITS):
        qml.RX(angles[i], wires=i)
        qml.RZ(angles[i] * 0.5, wires=i)
    qml.StronglyEntanglingLayers(weights, wires=range(N_QUBITS))
    return [qml.expval(qml.PauliZ(i)) for i in range(N_QUBITS)]


torch.manual_seed(42)
vqc_weights = nn.Parameter(torch.randn(N_LAYERS, N_QUBITS, 3, dtype=torch.float64) * 0.25)
head = nn.Linear(N_QUBITS, 1, dtype=torch.float64)
opt = torch.optim.AdamW([vqc_weights, *head.parameters()], lr=0.06, weight_decay=1e-4)
loss_fn = nn.BCEWithLogitsLoss()

X_t = torch.tensor(X_angles, dtype=torch.float64)
y_t = torch.tensor(y, dtype=torch.float64)

print("2. Optimizing 4-Qubit VQC for CKD (60 epochs)...")
for epoch in range(60):
    opt.zero_grad()
    exps = torch.stack(ckd_circuit_torch(vqc_weights, X_t.T), dim=1)
    logits = head(exps).squeeze(-1)
    loss = loss_fn(logits, y_t)
    loss.backward()
    opt.step()
    if (epoch + 1) % 15 == 0 or epoch == 0:
        acc_ep = ((torch.sigmoid(logits) >= 0.5).int().numpy() == y).mean()
        print(f"Epoch {epoch + 1:2d}/60 - Loss: {loss.item():.4f} | Acc: {acc_ep * 100:.2f}%")

with torch.no_grad():
    quantum_features = torch.stack(ckd_circuit_torch(vqc_weights, X_t.T), dim=1).numpy()

vqc_readout = LogisticRegression(C=2.0, max_iter=1000, random_state=42)
vqc_readout.fit(quantum_features, y)

y_pred = vqc_readout.predict(quantum_features)
y_prob = vqc_readout.predict_proba(quantum_features)[:, 1]
acc = accuracy_score(y, y_pred)
tn, fp, fn, tp = confusion_matrix(y, y_pred).ravel()
sensitivity = tp / (tp + fn)
specificity = tn / (tn + fp)
auroc = roc_auc_score(y, y_prob)

print(f"\nCKD Final Metrics -> Acc: {acc*100:.2f}% | Sens: {sensitivity*100:.2f}% | Spec: {specificity*100:.2f}% | AUROC: {auroc:.4f}")

np.save(ARTIFACTS_DIR / "vqc_weights.npy", vqc_weights.detach().numpy())
joblib.dump(scaler, ARTIFACTS_DIR / "scaler.joblib")
joblib.dump(pca, ARTIFACTS_DIR / "pca.joblib")
joblib.dump(minmax, ARTIFACTS_DIR / "minmax.joblib")
joblib.dump(vqc_readout, ARTIFACTS_DIR / "vqc_readout.joblib")

with open(ARTIFACTS_DIR / "metrics_summary.json", "w") as f:
    json.dump({
        "module": "ckd",
        "architecture": "4-qubit RX+RZ + StronglyEntanglingLayers(2)",
        "n_samples": len(y),
        "accuracy": float(acc),
        "sensitivity": float(sensitivity),
        "specificity": float(specificity),
        "auroc": float(auroc),
    }, f, indent=2)
