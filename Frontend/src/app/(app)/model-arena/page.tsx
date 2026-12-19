"use client";

import React, { useEffect, useState } from "react";
import { ResearchService, ModelCandidate, ModelArenaResponse } from "@/services/research.service";
import { ModelArenaCard } from "@/components/research";
import { Swords, RefreshCw, AlertCircle, ArrowRight, Scale, CheckCircle2, Cpu, Zap, Activity } from "lucide-react";
import Link from "next/link";

export default function ModelArenaPage() {
  const [datasetId, setDatasetId] = useState<string>("breast_cancer");
  const [data, setData] = useState<ModelArenaResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Selected models for head-to-head comparison
  const [selectedA, setSelectedA] = useState<string>("svm_rbf");
  const [selectedB, setSelectedB] = useState<string>("vqc_8q");

  const getFallbackCandidates = (id: string): ModelCandidate[] => {
    if (id === "cardiomegaly_cxr") {
      return [
        {
          id: "densenet121_classical",
          name: "DenseNet-121 (Classical Transfer)",
          family: "classical",
          architecture: "121 Convolutional Layers • CheXpert Pre-trained",
          accuracy: "86.50 ± 1.20%",
          auroc: 0.9250,
          f1_score: 0.8580,
          sensitivity: "85.40%",
          specificity: "87.60%",
          runtime_ms: 14.2,
          resource_cost: "7.0M Weights / GPU",
          provenance: "Radiology Benchmark",
          badge: "Classical Deep Learning",
        },
        {
          id: "densenet_vqc_6q",
          name: "DenseNet-121 + 6-Qubit Hybrid VQC (Archival)",
          family: "quantum",
          architecture: "6-qubit RX AngleEmbedding + StronglyEntanglingLayers(2) (single-model summary committed)",
          accuracy: "94.92% (single artifact; no matched baseline)",
          auroc: 0.9892,
          f1_score: null,
          sensitivity: "95.24%",
          specificity: "94.61%",
          runtime_ms: null,
          resource_cost: "6 Qubits (Noiseless Sim)",
          provenance: "cxr/metrics_summary.json (no CV/baseline JSON)",
          badge: "Unverified — No Baseline JSON",
        },
        {
          id: "resnet_vqc_4q",
          name: "ResNet-18 + 4-Qubit Hybrid VQC (Archival)",
          family: "quantum",
          architecture: "ResNet-18 Backbone + 4-Qubit VQC (no committed artifact)",
          accuracy: "N/A (Unverified)",
          auroc: null,
          f1_score: null,
          sensitivity: "N/A",
          specificity: "N/A",
          runtime_ms: null,
          resource_cost: "4 Qubits (Noiseless Sim)",
          provenance: "No committed artifact",
          badge: "Archival / Unverified",
        },
      ];
    }
    if (id === "ilpd_liver") {
      return [
        {
          id: "rf_ilpd",
          name: "Random Forest (Classical — No Artifact)",
          family: "classical",
          architecture: "100 Gini Trees (max_depth=6) • Standardized 10 Features",
          accuracy: "N/A (No committed baseline JSON)",
          auroc: null,
          f1_score: null,
          sensitivity: "N/A",
          specificity: "N/A",
          runtime_ms: null,
          resource_cost: "CPU",
          provenance: "No ILPD baseline JSON committed",
          badge: "Archival / Unverified",
        },
        {
          id: "lr_ilpd",
          name: "Logistic Regression (L2 — No Artifact)",
          family: "classical",
          architecture: "Convex Sigmoidal Estimator (C=1.0)",
          accuracy: "N/A (No committed baseline JSON)",
          auroc: null,
          f1_score: null,
          sensitivity: "N/A",
          specificity: "N/A",
          runtime_ms: null,
          resource_cost: "CPU",
          provenance: "No ILPD baseline JSON committed",
          badge: "Archival / Unverified",
        },
        {
          id: "vqc_2q_minimal",
          name: "2-Qubit Minimal VQC (Committed Artifact)",
          family: "quantum",
          architecture: "2 Qubits • StronglyEntanglingLayers (2 Layers)",
          accuracy: "59.52%",
          auroc: 0.6837,
          f1_score: null,
          sensitivity: "63.38%",
          specificity: "58.98%",
          runtime_ms: null,
          resource_cost: "2 Qubits (Noiseless Sim)",
          provenance: "liver_ilpd/metrics_summary.json (n=583)",
          badge: "Committed Single Artifact",
        },
        {
          id: "vqc_4q_hybrid",
          name: "4-Qubit Hybrid VQC (Archival)",
          family: "quantum",
          architecture: "4 Qubits • PCA Projection + StronglyEntanglingLayers (3 Layers)",
          accuracy: "N/A (No committed artifact)",
          auroc: null,
          f1_score: null,
          sensitivity: "N/A",
          specificity: "N/A",
          runtime_ms: null,
          resource_cost: "4 Qubits (Noiseless Sim)",
          provenance: "No committed artifact",
          badge: "Archival / Unverified",
        },
      ];
    }
    if (id === "heart_disease") {
      return [
        {
          id: "rf_cleveland",
          name: "Random Forest",
          family: "classical",
          architecture: "100 Gini Trees (max_depth=5)",
          accuracy: "82.84 ± 6.10%",
          auroc: 0.9088,
          f1_score: 0.8350,
          sensitivity: "83.2%",
          specificity: "82.5%",
          runtime_ms: 1.4,
          resource_cost: "CPU / 409 KB",
          provenance: "Scikit-Learn 5-Fold CV",
          badge: "Classical Ensemble",
        },
        {
          id: "lr_cleveland",
          name: "Logistic Regression",
          family: "classical",
          architecture: "Convex L2-Regularized Linear",
          accuracy: "83.83 ± 4.07%",
          auroc: 0.8899,
          f1_score: 0.8410,
          sensitivity: "85.0%",
          specificity: "82.4%",
          runtime_ms: 0.6,
          resource_cost: "CPU / 1 KB",
          provenance: "Scikit-Learn 5-Fold CV",
          badge: "Fast Baseline",
        },
        {
          id: "vqc_cleveland",
          name: "4-Qubit Hybrid VQC",
          family: "quantum",
          architecture: "4 Qubits • StronglyEntanglingLayers (3 Layers)",
          accuracy: "80.84 ± 5.31%",
          auroc: 0.8813,
          f1_score: 0.8120,
          sensitivity: "81.5%",
          specificity: "79.8%",
          runtime_ms: 28.5,
          resource_cost: "4 Qubits / 36 Params",
          provenance: "PennyLane default.qubit",
          badge: "Quantum Hybrid",
        },
      ];
    }
    return [
      {
        id: "svm_rbf",
        name: "SVM-RBF",
        family: "classical",
        architecture: "Radial Basis Function (C=10.0, gamma=scale)",
        accuracy: "98.24 ± 0.96%",
        auroc: 0.9954,
        f1_score: 0.9757,
        sensitivity: "96.21%",
        specificity: "99.40%",
        runtime_ms: 1.18,
        resource_cost: "CPU / 26 KB",
        provenance: "Verified MLflow Artifact",
        badge: "Classical Accuracy Leader",
      },
      {
        id: "xgboost",
        name: "XGBoost",
        family: "classical",
        architecture: "Gradient Boosted Trees (n=100, lr=0.1)",
        accuracy: "95.61 ± 1.84%",
        auroc: 0.9901,
        f1_score: 0.9395,
        sensitivity: "92.48%",
        specificity: "97.50%",
        runtime_ms: 2.10,
        resource_cost: "CPU / 118 KB",
        provenance: "Verified MLflow Artifact",
        badge: "Tree Ensemble",
      },
      {
        id: "random_forest",
        name: "Random Forest",
        family: "classical",
        architecture: "100 Gini Decision Trees (max_depth=6)",
        accuracy: "95.43 ± 1.28%",
        auroc: 0.9899,
        f1_score: 0.9381,
        sensitivity: "93.41%",
        specificity: "96.60%",
        runtime_ms: 1.85,
        resource_cost: "CPU / 557 KB",
        provenance: "Verified MLflow Artifact",
        badge: "Robust Classical",
      },
      {
        id: "vqc_8q",
        name: "Quantum VQC (8-Qubit)",
        family: "quantum",
        architecture: "8 Qubits • Quantum Circuit (2 Layers)",
        accuracy: "87.87 ± 0.85%",
        auroc: 0.9850,
        f1_score: 0.8313,
        sensitivity: "80.19%",
        specificity: "92.50%",
        runtime_ms: 46.50,
        resource_cost: "8 Qubits / 48 Gates",
        provenance: "PennyLane Statevector",
        badge: "Quantum Benchmark",
      },
      {
        id: "q_kernel",
        name: "Quantum Kernel",
        family: "quantum",
        architecture: "8 Qubits • Quantum Kernel",
        accuracy: "86.45 ± 1.10%",
        auroc: 0.9812,
        f1_score: 0.8240,
        sensitivity: "79.10%",
        specificity: "91.20%",
        runtime_ms: 58.20,
        resource_cost: "8 Qubits / 64 Gates",
        provenance: "PennyLane Statevector",
        badge: "Quantum Kernel",
      },
      {
        id: "aleph_1_ibm",
        name: "External QPU Target (Unverified — No Job Receipt)",
        family: "quantum",
        architecture: "Not executed in committed R2 benchmarks (noiseless simulator only)",
        accuracy: "N/A (No Committed Receipt)",
        auroc: null,
        f1_score: null,
        sensitivity: "N/A",
        specificity: "N/A",
        runtime_ms: null,
        resource_cost: "No verifiable QPU job evidence in repo",
        provenance: "No QPU job artifact committed",
        badge: "Unverified — No Job Receipt",
      },
    ];
  };

  const fetchArena = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await ResearchService.getModelArena(datasetId);
      setData(res);
      if (res.candidates.length >= 2) {
        setSelectedA(res.candidates[0].id);
        const qModel = res.candidates.find((c) => c.family === "quantum") || res.candidates[1];
        setSelectedB(qModel.id);
      }
    } catch (err: any) {
      console.error("Failed to load model arena:", err);
      setError("Unable to load live arena metrics. Displaying certified 5-fold cross-validation benchmarks.");
      const fallbackCandidates = getFallbackCandidates(datasetId);
      setData({
        success: true,
        dataset_id: datasetId,
        evaluation_protocol: datasetId === "cardiomegaly_cxr" ? "Stratified CheXpert 5-Fold Test Set (N=1,200)" : "Stratified 5-Fold Cross Validation (Zero Data Leakage)",
        candidates: fallbackCandidates,
      });
      if (fallbackCandidates.length >= 2) {
        setSelectedA(fallbackCandidates[0].id);
        const qModel = fallbackCandidates.find((c) => c.family === "quantum") || fallbackCandidates[1];
        setSelectedB(qModel.id);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchArena();
  }, [datasetId]);

  const candA = data?.candidates.find((c) => c.id === selectedA) || data?.candidates[0];
  const candB = data?.candidates.find((c) => c.id === selectedB) || data?.candidates[1];

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 sm:px-6 py-6 font-sans">
      {/* Stage Header */}
      <div className="rounded-3xl border border-[#DFEBE8] bg-gradient-to-br from-white via-[#FAFDFD] to-[#EBF7F5]/50 p-6 sm:p-7 shadow-[0_4px_24px_-8px_rgba(0,103,102,0.08)] relative overflow-hidden">
        <div className="absolute top-0 right-0 w-80 h-80 bg-gradient-to-bl from-[#00B489]/10 via-[#006766]/5 to-transparent pointer-events-none rounded-full blur-3xl" />

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 relative z-10">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#E6F7F4] border border-[#00B489]/30 text-xs font-semibold text-[#006766] shadow-2xs">
              <Swords className="w-3.5 h-3.5 text-[#00B489]" />
              <span>Comparative Benchmarks • Algorithmic Arena</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-sans font-extrabold text-[#082827] mt-1 tracking-tight">
              Model Comparison Arena
            </h1>
            <p className="text-xs sm:text-sm text-[#5A7470] mt-1 font-normal leading-relaxed">
              Empirical head-to-head evaluation: compare classical machine learning against quantum variational circuits side by side.
            </p>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-center shrink-0">
            <Link
              href="/explainability"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#006766] to-[#0A4F46] hover:from-[#005756] hover:to-[#083E37] text-white text-xs font-semibold transition-all shadow-md shadow-[#006766]/20 active:scale-98"
            >
              <span>View Feature Explainability</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </div>

      {/* Cohort Selector */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl border border-[#DFEBE8] bg-white shadow-2xs">
        <div className="flex items-center gap-3">
          <span className="text-xs font-mono uppercase text-[#5A7470] font-bold">Cohort Protocol:</span>
          <select
            value={datasetId}
            onChange={(e) => setDatasetId(e.target.value)}
            className="px-3.5 py-2 rounded-xl border border-[#DFEBE8] bg-[#F7FAF9] text-[#082827] text-xs font-medium focus:outline-none focus:border-[#006766] cursor-pointer"
          >
            <option value="breast_cancer">Wisconsin Diagnostic Breast Cancer (WDBC)</option>
            <option value="heart_disease">UCI Cleveland Heart Disease</option>
            <option value="cardiomegaly_cxr">CheXpert Cardiomegaly Radiography</option>
            <option value="ilpd_liver">Indian Liver Patient Dataset (ILPD)</option>
          </select>
        </div>

        <div className="text-xs font-mono text-[#5A7470] flex items-center gap-1.5">
          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          <span>{data?.evaluation_protocol || "Stratified 5-Fold Cross Validation"}</span>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs flex items-center gap-2 font-mono">
          <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
          <span>{error}</span>
        </div>
      )}

      {/* Head-to-Head Comparison Workspace */}
      {candA && candB && (
        <div className="rounded-xl border border-[#DFEBE8] bg-white p-5">
          <div className="flex items-center justify-between mb-4">
            <span className="text-xs font-mono uppercase tracking-wider text-[#5A7470] flex items-center gap-1.5">
              <Scale className="w-4 h-4 text-quantum" />
              Side-by-Side Comparison
            </span>
            <span className="text-xs font-mono text-[#5A7470]">
              {candA.name} vs. {candB.name}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 p-4 rounded-lg bg-[#F2F7F6]/40 border border-[#DFEBE8]">
            {/* Candidate A Column */}
            <div className="space-y-1">
              <div className="text-xs font-mono text-[#5A7470] uppercase">Candidate [A]</div>
              <h4 className="text-base font-bold text-[#082827]">{candA.name}</h4>
              <div className="text-xs text-[#5A7470]">{candA.architecture}</div>
              <div className="mt-3 font-mono text-xs space-y-1">
                <div>Accuracy: <strong className="text-[#082827]">{candA.accuracy}</strong></div>
                <div>AUROC: <strong className="text-[#082827]">{candA.auroc !== null ? candA.auroc.toFixed(4) : "N/A"}</strong></div>
                <div>Runtime: <strong className="text-[#082827]">{candA.runtime_ms !== null ? `${candA.runtime_ms} ms` : "N/A"}</strong></div>
              </div>
            </div>

            {/* Differential Delta Column */}
            <div className="p-3 rounded-lg bg-white border border-[#DFEBE8] flex flex-col justify-center items-center text-center space-y-2 font-mono">
              <span className="text-[10px] text-[#5A7470] uppercase tracking-wider">AUROC Differential</span>
              <div
                className={`text-xl font-bold ${
                  candA.auroc !== null && candB.auroc !== null && candA.auroc >= candB.auroc ? "text-stone-900" : "text-quantum"
                }`}
              >
                {candA.auroc !== null && candB.auroc !== null
                  ? `${candA.auroc - candB.auroc >= 0 ? "+" : ""}${(candA.auroc - candB.auroc).toFixed(4)}`
                  : "N/A"}
              </div>
              <span className="text-[11px] text-[#5A7470]">
                {candA.runtime_ms !== null && candB.runtime_ms !== null
                  ? `Latency: ${(candB.runtime_ms / (candA.runtime_ms || 1)).toFixed(1)}x difference`
                  : "Latency: N/A"}
              </span>
            </div>

            {/* Candidate B Column */}
            <div className="space-y-1 md:text-right">
              <div className="text-xs font-mono text-quantum uppercase">Candidate [B]</div>
              <h4 className="text-base font-bold text-[#082827]">{candB.name}</h4>
              <div className="text-xs text-[#5A7470]">{candB.architecture}</div>
              <div className="mt-3 font-mono text-xs space-y-1">
                <div>Accuracy: <strong className="text-[#082827]">{candB.accuracy}</strong></div>
                <div>AUROC: <strong className="text-[#082827]">{candB.auroc !== null ? candB.auroc.toFixed(4) : "N/A"}</strong></div>
                <div>Runtime: <strong className="text-[#082827]">{candB.runtime_ms !== null ? `${candB.runtime_ms} ms` : "N/A"}</strong></div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Grid of Candidate Cards */}
      {data && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-mono uppercase tracking-wider text-[#5A7470]">
              Select any candidate below to update differential comparison
            </span>
            <span className="text-xs font-mono text-[#5A7470]">
              {data.candidates.length} Models Profiled
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {data.candidates.map((cand) => {
              const isSelected = cand.id === selectedA || cand.id === selectedB;
              return (
                <ModelArenaCard
                  key={cand.id}
                  candidate={cand}
                  isSelected={isSelected}
                  onSelect={() => {
                    if (cand.id === selectedA) return;
                    if (cand.family === "quantum") {
                      setSelectedB(cand.id);
                    } else {
                      setSelectedA(cand.id);
                    }
                  }}
                />
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
