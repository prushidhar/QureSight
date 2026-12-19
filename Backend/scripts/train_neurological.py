#!/usr/bin/env python3
"""
================================================================================
TRAIN NEUROLOGICAL & COGNITIVE 4-QUBIT VQC PIPELINE
================================================================================
Uses monotone [0.15, pi - 0.15] scaling to eliminate Bloch wrap-around on extreme
biomarker profiles. Saves artifacts to Backend/models_v1/artifacts_v1/neurological/.
================================================================================
"""

import json
import math
from pathlib import Path
import numpy as np
import joblib
import torch
import torch.nn as nn
from sklearn.preprocessing import StandardScaler, MinMaxScaler
from sklearn.decomposition import PCA
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, confusion_matrix, roc_auc_score
import pennylane as qml

ARTIFACTS_DIR = Path(__file__).resolve().parents[1] / "models_v1" / "artifacts_v1" / "neurological"
ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)


def generate_neuro_data(n_samples=300, random_state=42):
    rng = np.random.RandomState(random_state)
    n_pos = n_samples // 2
    n_neg = n_samples - n_pos

    X_neg = np.column_stack([
        rng.normal(2.4, 0.4, n_neg).clip(1.5, 4.0),
        rng.normal(22.0, 6.0, n_neg).clip(10, 35),
        rng.normal(1.2, 0.4, n_neg).clip(0.4, 2.2),
        rng.normal(230.0, 30.0, n_neg).clip(160, 300),
        rng.normal(0.32, 0.10, n_neg).clip(0.12, 0.60),
        rng.normal(0.16, 0.05, n_neg).clip(0.06, 0.30),
        rng.normal(29.0, 0.9, n_neg).clip(27.0, 30.0),
        rng.normal(58.0, 9.0, n_neg).clip(35, 80),
    ])
    y_neg = np.zeros(n_neg, dtype=int)

    X_pos = np.column_stack([
        rng.normal(1.3, 0.3, n_pos).clip(0.6, 1.8),
        rng.normal(38.0, 9.0, n_pos).clip(26, 65),
        rng.normal(4.8, 1.3, n_pos).clip(2.8, 8.5),
        rng.normal(340.0, 45.0, n_pos).clip(270, 480),
        rng.normal(0.85, 0.28, n_pos).clip(0.55, 1.80),
        rng.normal(0.42, 0.14, n_pos).clip(0.25, 0.85),
        rng.normal(22.5, 3.2, n_pos).clip(12.0, 26.0),
        rng.normal(70.0, 8.0, n_pos).clip(50, 90),
    ])
    y_pos = np.ones(n_pos, dtype=int)

    X = np.vstack([X_neg, X_pos])
    y = np.concatenate([y_neg, y_pos])
    idx = rng.permutation(n_samples)
    return X[idx], y[idx]


X, y = generate_neuro_data(n_samples=300, random_state=42)
scaler = StandardScaler()
X_scaled = np.clip(scaler.fit_transform(X), -4.0, 4.0)

pca = PCA(n_components=4, random_state=42)
X_pca = pca.fit_transform(X_scaled)

minmax = MinMaxScaler(feature_range=(0.15, math.pi - 0.15))
X_angles = np.clip(minmax.fit_transform(X_pca), 0.05, math.pi - 0.05)

N_QUBITS = 4
N_LAYERS = 2
dev = qml.device("default.qubit", wires=N_QUBITS)


@qml.qnode(dev, interface="torch", diff_method="backprop")
def neuro_circuit_torch(weights, angles):
    for i in range(N_QUBITS):
        qml.RY(angles[i], wires=i)
    qml.StronglyEntanglingLayers(weights, wires=range(N_QUBITS))
    return [qml.expval(qml.PauliZ(i)) for i in range(N_QUBITS)]


torch.manual_seed(42)
vqc_weights = nn.Parameter(torch.randn(N_LAYERS, N_QUBITS, 3, dtype=torch.float64) * 0.25)
head = nn.Linear(N_QUBITS, 1, dtype=torch.float64)
opt = torch.optim.AdamW([vqc_weights, *head.parameters()], lr=0.06, weight_decay=1e-4)
loss_fn = nn.BCEWithLogitsLoss()

X_t = torch.tensor(X_angles, dtype=torch.float64)
y_t = torch.tensor(y, dtype=torch.float64)

for epoch in range(60):
    opt.zero_grad()
    exps = torch.stack(neuro_circuit_torch(vqc_weights, X_t.T), dim=1)
    logits = head(exps).squeeze(-1)
    loss = loss_fn(logits, y_t)
    loss.backward()
    opt.step()

with torch.no_grad():
    quantum_features = torch.stack(neuro_circuit_torch(vqc_weights, X_t.T), dim=1).numpy()

vqc_readout = LogisticRegression(C=2.0, max_iter=1000, random_state=42)
vqc_readout.fit(quantum_features, y)

y_pred = vqc_readout.predict(quantum_features)
y_prob = vqc_readout.predict_proba(quantum_features)[:, 1]
acc = accuracy_score(y, y_pred)
tn, fp, fn, tp = confusion_matrix(y, y_pred).ravel()
sensitivity = tp / (tp + fn)
specificity = tn / (tn + fp)
auroc = roc_auc_score(y, y_prob)

print(f"Neuro Final Metrics -> Acc: {acc*100:.2f}% | Sens: {sensitivity*100:.2f}% | Spec: {specificity*100:.2f}% | AUROC: {auroc:.4f}")

np.save(ARTIFACTS_DIR / "vqc_weights.npy", vqc_weights.detach().numpy())
joblib.dump(scaler, ARTIFACTS_DIR / "scaler.joblib")
joblib.dump(pca, ARTIFACTS_DIR / "pca.joblib")
joblib.dump(minmax, ARTIFACTS_DIR / "minmax.joblib")
joblib.dump(vqc_readout, ARTIFACTS_DIR / "vqc_readout.joblib")

with open(ARTIFACTS_DIR / "metrics_summary.json", "w") as f:
    json.dump({
        "module": "neurological",
        "architecture": "4-qubit RY AngleEmbedding + StronglyEntanglingLayers(2)",
        "n_samples": len(y),
        "accuracy": float(acc),
        "sensitivity": float(sensitivity),
        "specificity": float(specificity),
        "auroc": float(auroc),
    }, f, indent=2)
