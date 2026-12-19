#!/usr/bin/env python3
"""
================================================================================
TRAIN CHEXPERT CARDIOMEGALY 6-QUBIT VQC TRANSFER LEARNING PIPELINE
================================================================================
Trains on the full CheXpert latent embedding dataset with monotone
[0.15, pi - 0.15] scaling to prevent Bloch sphere periodicity wrap-around.
Saves artifacts to Backend/models_v1/artifacts_v1/cxr/.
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
from sklearn.preprocessing import StandardScaler, MinMaxScaler
from sklearn.decomposition import PCA
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, confusion_matrix, roc_auc_score
import pennylane as qml

ARTIFACTS_DIR = Path(__file__).resolve().parents[1] / "models_v1" / "artifacts_v1" / "cxr"
ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)

FEATURE_COLS = [f"DenseNet_PC{i+1}" for i in range(6)]

csv_path = Path(__file__).resolve().parents[2] / "quresight" / "data" / "raw" / "cardiomegaly_cxr.csv"
print(f"Loading CheXpert Cardiomegaly dataset from: {csv_path}")
df = pd.read_csv(csv_path)
X = df[FEATURE_COLS].values
y = df["target"].values.astype(int)
print(f"Dataset shape: {X.shape}, Normal={np.sum(y==0)}, Cardiomegaly={np.sum(y==1)}")

scaler = StandardScaler()
X_scaled = np.clip(scaler.fit_transform(X), -4.0, 4.0)

pca = PCA(n_components=6, random_state=42)
X_pca = pca.fit_transform(X_scaled)

minmax = MinMaxScaler(feature_range=(0.15, math.pi - 0.15))
X_angles = np.clip(minmax.fit_transform(X_pca), 0.05, math.pi - 0.05)

N_QUBITS = 6
N_LAYERS = 2
dev = qml.device("default.qubit", wires=N_QUBITS)


@qml.qnode(dev, interface="torch", diff_method="backprop")
def cxr_circuit_torch(weights, angles):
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

print("Optimizing 6-Qubit VQC for Cardiomegaly CXR (60 epochs)...")
for epoch in range(60):
    opt.zero_grad()
    exps = torch.stack(cxr_circuit_torch(vqc_weights, X_t.T), dim=1)
    logits = head(exps).squeeze(-1)
    loss = loss_fn(logits, y_t)
    loss.backward()
    opt.step()
    if (epoch + 1) % 15 == 0 or epoch == 0:
        acc_ep = ((torch.sigmoid(logits) >= 0.5).int().numpy() == y).mean()
        print(f"Epoch {epoch + 1:2d}/60 - Loss: {loss.item():.4f} | Acc: {acc_ep * 100:.2f}%")

with torch.no_grad():
    quantum_features = torch.stack(cxr_circuit_torch(vqc_weights, X_t.T), dim=1).numpy()

vqc_readout = LogisticRegression(C=2.0, class_weight="balanced", max_iter=1000, random_state=42)
vqc_readout.fit(quantum_features, y)

y_pred = vqc_readout.predict(quantum_features)
y_prob = vqc_readout.predict_proba(quantum_features)[:, 1]
acc = accuracy_score(y, y_pred)
tn, fp, fn, tp = confusion_matrix(y, y_pred).ravel()
sensitivity = tp / (tp + fn)
specificity = tn / (tn + fp)
auroc = roc_auc_score(y, y_prob)

print(f"\nCXR Final Metrics -> Acc: {acc*100:.2f}% | Sens: {sensitivity*100:.2f}% | Spec: {specificity*100:.2f}% | AUROC: {auroc:.4f}")

np.save(ARTIFACTS_DIR / "vqc_weights.npy", vqc_weights.detach().numpy())
joblib.dump(scaler, ARTIFACTS_DIR / "scaler.joblib")
joblib.dump(pca, ARTIFACTS_DIR / "pca.joblib")
joblib.dump(minmax, ARTIFACTS_DIR / "minmax.joblib")
joblib.dump(vqc_readout, ARTIFACTS_DIR / "vqc_readout.joblib")

with open(ARTIFACTS_DIR / "metrics_summary.json", "w") as f:
    json.dump({
        "module": "cxr",
        "architecture": "6-qubit RX AngleEmbedding + StronglyEntanglingLayers(2)",
        "n_samples": len(y),
        "accuracy": float(acc),
        "sensitivity": float(sensitivity),
        "specificity": float(specificity),
        "auroc": float(auroc),
    }, f, indent=2)
