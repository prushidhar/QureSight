#!/usr/bin/env python3
"""
================================================================================
TRAIN DONAIRE ET AL. 2-QUBIT MINIMAL VQC PIPELINE (INDIAN LIVER PATIENT DATASET)
================================================================================
Uses QuantileTransformer + PCA(2) + monotone [0.15, pi - 0.15] scaling and
class-balanced BCE loss to properly resolve 7.2:1 class imbalance and heavy
enzyme outliers in ilpd_liver.csv.
Saves artifacts to Backend/models_v1/artifacts_v1/liver_ilpd/.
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
from sklearn.preprocessing import QuantileTransformer, MinMaxScaler
from sklearn.decomposition import PCA
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, confusion_matrix, roc_auc_score
import pennylane as qml

ARTIFACTS_DIR = Path(__file__).resolve().parents[1] / "models_v1" / "artifacts_v1" / "liver_ilpd"
ARTIFACTS_DIR.mkdir(parents=True, exist_ok=True)

FEATURE_KEYS = [
    "Age", "Gender", "Total_Bilirubin", "Direct_Bilirubin",
    "Alkaline_Phosphotase", "Alamine_Aminotransferase",
    "Aspartate_Aminotransferase", "Total_Protiens",
    "Albumin", "Albumin_and_Globulin_Ratio"
]


def load_ilpd_data():
    csv_path = Path(__file__).resolve().parents[2] / "quresight" / "data" / "raw" / "ilpd_liver.csv"
    if not csv_path.exists():
        csv_path = Path(__file__).resolve().parents[1] / "data" / "raw" / "ilpd_liver.csv"

    print(f"Loading Indian Liver Patient Dataset from: {csv_path}")
    df = pd.read_csv(csv_path)
    if df["Gender"].dtype == object:
        df["Gender"] = df["Gender"].apply(lambda g: 1.0 if str(g).strip().lower().startswith("m") else 0.0)
    for k in FEATURE_KEYS:
        df[k] = pd.to_numeric(df[k], errors="coerce").fillna(df[k].median())

    y = df["target"].values if "target" in df.columns else df.iloc[:, -1].values
    if set(np.unique(y)).issubset({1, 2}):
        y = np.where(y == 1, 1, 0)
    else:
        y = (y == 1).astype(int)

    return df[FEATURE_KEYS].values, y


print("1. Preparing Indian Liver Patient Dataset...")
X, y = load_ilpd_data()
n_neg, n_pos = int(np.sum(y == 0)), int(np.sum(y == 1))
print(f"Dataset shape: {X.shape}, Healthy={n_neg}, Disease={n_pos}")

scaler = QuantileTransformer(n_quantiles=120, output_distribution="normal", random_state=42)
X_scaled = np.clip(scaler.fit_transform(X), -3.5, 3.5)

pca = PCA(n_components=2, random_state=42)
X_pca = pca.fit_transform(X_scaled)

minmax = MinMaxScaler(feature_range=(0.15, math.pi - 0.15))
X_angles = np.clip(minmax.fit_transform(X_pca), 0.05, math.pi - 0.05)

N_QUBITS = 2
N_LAYERS = 2
dev = qml.device("default.qubit", wires=N_QUBITS)


@qml.qnode(dev, interface="torch", diff_method="backprop")
def liver_2q_torch(weights, angles):
    qml.RX(angles[0], wires=0)
    qml.RX(angles[1], wires=1)
    qml.StronglyEntanglingLayers(weights, wires=range(N_QUBITS))
    return [qml.expval(qml.PauliZ(0)), qml.expval(qml.PauliZ(1)), qml.expval(qml.PauliZ(0) @ qml.PauliZ(1))]


torch.manual_seed(42)
vqc_weights = nn.Parameter(torch.randn(N_LAYERS, N_QUBITS, 3, dtype=torch.float64) * 0.25)
head = nn.Linear(3, 1, dtype=torch.float64)
opt = torch.optim.AdamW([vqc_weights, *head.parameters()], lr=0.06, weight_decay=1e-4)

pos_w = torch.tensor([n_neg / max(n_pos, 1)], dtype=torch.float64)
loss_fn = nn.BCEWithLogitsLoss(pos_weight=pos_w)

X_t = torch.tensor(X_angles, dtype=torch.float64)
y_t = torch.tensor(y, dtype=torch.float64)

print("2. Optimizing 2-Qubit VQC for Liver ILPD (70 epochs, class-balanced)...")
for epoch in range(70):
    opt.zero_grad()
    exps = torch.stack(liver_2q_torch(vqc_weights, X_t.T), dim=1)
    logits = head(exps).squeeze(-1)
    loss = loss_fn(logits, y_t)
    loss.backward()
    opt.step()
    if (epoch + 1) % 15 == 0 or epoch == 0:
        acc_ep = ((torch.sigmoid(logits) >= 0.5).int().numpy() == y).mean()
        print(f"Epoch {epoch + 1:2d}/70 - Loss: {loss.item():.4f} | Acc: {acc_ep * 100:.2f}%")

with torch.no_grad():
    quantum_features = torch.stack(liver_2q_torch(vqc_weights, X_t.T), dim=1).numpy()

vqc_readout = LogisticRegression(C=2.0, class_weight="balanced", max_iter=1000, random_state=42)
vqc_readout.fit(quantum_features, y)

y_pred = vqc_readout.predict(quantum_features)
y_prob = vqc_readout.predict_proba(quantum_features)[:, 1]
acc = accuracy_score(y, y_pred)
tn, fp, fn, tp = confusion_matrix(y, y_pred).ravel()
sensitivity = tp / (tp + fn)
specificity = tn / (tn + fp)
auroc = roc_auc_score(y, y_prob)

print(f"\nILPD Final Metrics -> Acc: {acc*100:.2f}% | Sens: {sensitivity*100:.2f}% | Spec: {specificity*100:.2f}% | AUROC: {auroc:.4f}")

np.save(ARTIFACTS_DIR / "vqc_weights.npy", vqc_weights.detach().numpy())
joblib.dump(scaler, ARTIFACTS_DIR / "scaler.joblib")
joblib.dump(pca, ARTIFACTS_DIR / "pca.joblib")
joblib.dump(minmax, ARTIFACTS_DIR / "minmax.joblib")
joblib.dump(vqc_readout, ARTIFACTS_DIR / "vqc_readout.joblib")

with open(ARTIFACTS_DIR / "metrics_summary.json", "w") as f:
    json.dump({
        "module": "liver_ilpd",
        "architecture": "2-qubit Minimal VQC (StronglyEntangling 2 layers)",
        "n_samples": len(y),
        "accuracy": float(acc),
        "sensitivity": float(sensitivity),
        "specificity": float(specificity),
        "auroc": float(auroc),
    }, f, indent=2)
