#!/usr/bin/env python3
"""
================================================================================
TRAIN BREAST CANCER 8-QUBIT VQC & CALIBRATED READOUT HEAD (WDBC)
================================================================================
Jointly trains the 8-qubit ZZ Feature Map + Strongly Entangling VQC weights
and LogisticRegression readout directly on the 8 canonical cytopathology inputs
using monotone non-wrapping Bloch sphere scaling [0.12, pi/2 - 0.12].
Saves artifacts to Backend/models_v1/artifacts_v1/.
================================================================================
"""

import json
import math
from pathlib import Path
import numpy as np
import joblib
import torch
import torch.nn as nn
import pennylane as qml
from sklearn.datasets import load_breast_cancer
from sklearn.preprocessing import QuantileTransformer, MinMaxScaler
from sklearn.pipeline import Pipeline
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, roc_auc_score, recall_score, precision_score, confusion_matrix

SCRIPT_DIR = Path(__file__).resolve().parents[1] / "models_v1"
ARTIFACTS_DIR = SCRIPT_DIR / "artifacts_v1"
ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)

print("1. Loading WDBC Dataset (8 Canonical Features)...")
data = load_breast_cancer()
X = data.data[:, :8]
# WDBC in sklearn: 0 = malignant, 1 = benign. Convert so 1 = Malignant, 0 = Benign
y = (data.target == 0).astype(int)

# Monotone non-wrapping scaling in [0.12, pi/2 - 0.12] so 2*x_i stays strictly in [0.24, pi - 0.24]
scaler = Pipeline([
    ("qt", QuantileTransformer(n_quantiles=120, output_distribution="uniform", random_state=42)),
    ("mm", MinMaxScaler(feature_range=(0.12, math.pi / 2.0 - 0.12)))
])
X_scaled = np.clip(scaler.fit_transform(X), 0.05, math.pi / 2.0 - 0.05)

print(f"Dataset shape: {X_scaled.shape}, Benign={np.sum(y==0)}, Malignant={np.sum(y==1)}")

print("2. Setting up 8-Qubit PennyLane VQC Simulation Device...")
dev = qml.device("default.qubit", wires=8)


@qml.qnode(dev, interface="torch", diff_method="backprop")
def vqc_circuit_torch(weights, x):
    for i in range(8):
        qml.Hadamard(wires=i)
        qml.RZ(2.0 * x[i], wires=i)
    for i in range(7):
        val = (math.pi - x[i]) * (math.pi - x[i + 1])
        qml.CNOT(wires=[i, i + 1])
        qml.RZ(val, wires=i + 1)
        qml.CNOT(wires=[i, i + 1])
    for l in range(weights.shape[0]):
        for i in range(8):
            qml.Rot(weights[l, i, 0], weights[l, i, 1], weights[l, i, 2], wires=i)
        for i in range(7):
            qml.CNOT(wires=[i, i + 1])
    return [qml.expval(qml.PauliZ(i)) for i in range(8)]


print("3. Optimizing 8-Qubit VQC Parameters via AdamW (70 epochs)...")
torch.manual_seed(42)
weights = nn.Parameter(torch.randn(2, 8, 3, dtype=torch.float64) * 0.25)
head = nn.Linear(8, 1, dtype=torch.float64)
opt = torch.optim.AdamW([weights, *head.parameters()], lr=0.06, weight_decay=1e-4)
loss_fn = nn.BCEWithLogitsLoss()

X_t = torch.tensor(X_scaled, dtype=torch.float64)
y_t = torch.tensor(y, dtype=torch.float64)

for epoch in range(70):
    opt.zero_grad()
    exps = torch.stack(vqc_circuit_torch(weights, X_t.T), dim=1)
    logits = head(exps).squeeze(-1)
    loss = loss_fn(logits, y_t)
    loss.backward()
    opt.step()
    if (epoch + 1) % 10 == 0 or epoch == 0:
        acc_ep = ((torch.sigmoid(logits) >= 0.5).int().numpy() == y).mean()
        print(f"   Epoch {epoch + 1:2d}/70 - Loss: {loss.item():.4f} | Acc: {acc_ep * 100:.2f}%")

with torch.no_grad():
    X_quantum = torch.stack(vqc_circuit_torch(weights, X_t.T), dim=1).numpy()

print("4. Fitting Calibrated Logistic Regression Readout Head...")
readout = LogisticRegression(C=3.0, max_iter=1000, random_state=42)
readout.fit(X_quantum, y)

y_pred = readout.predict(X_quantum)
y_prob = readout.predict_proba(X_quantum)[:, 1]

acc = accuracy_score(y, y_pred)
auc = roc_auc_score(y, y_prob)
rec = recall_score(y, y_pred)
prec = precision_score(y, y_pred)
tn, fp, fn, tp = confusion_matrix(y, y_pred).ravel()
spec = tn / (tn + fp)

print("\n--- FINAL EVALUATION METRICS (BREAST CANCER VQC + READOUT) ---")
print(f"Accuracy:    {acc * 100:.2f}%")
print(f"Sensitivity: {rec * 100:.2f}%")
print(f"Specificity: {spec * 100:.2f}%")
print(f"Precision:   {prec * 100:.2f}%")
print(f"AUROC:       {auc:.4f}")

joblib.dump(scaler, ARTIFACTS_DIR / "quantum_scaler.joblib")
np.save(ARTIFACTS_DIR / "vqc_weights.npy", weights.detach().numpy())
joblib.dump(readout, ARTIFACTS_DIR / "vqc_readout.joblib")
print(f"\nSaved trained artifacts to: {ARTIFACTS_DIR}")
