"use client";

import React, { useState, useEffect } from "react";
import { motion } from "motion/react";
import {
  Activity,
  Award,
  TrendingUp,
  ShieldCheck,
  Zap,
  CheckCircle2,
  AlertTriangle,
  Cpu,
  Layers,
  BarChart3,
  Clock,
  Database,
  ArrowRight,
  Sparkles,
  Info,
  ChevronRight
} from "lucide-react";
import HelpTooltip from "@/components/common/HelpTooltip";
import { apiClient, authFetch } from "@/lib/api";

const WDBC_LIVE_SAMPLE_0 = {
  radius_mean: 17.99,
  texture_mean: 10.38,
  perimeter_mean: 122.8,
  area_mean: 1001.0,
  smoothness_mean: 0.1184,
  compactness_mean: 0.2776,
  concavity_mean: 0.3001,
  concave_points_mean: 0.1471,
};

interface LiveModelOutput {
  model_name: string;
  prediction_label: string;
  calibrated_malignancy_prob: number;
  confidence_percentage: number;
  composite_risk_score?: number;
  risk_tier?: string;
  latency_ms: number;
  quantum_expectation_val?: number;
  execution_target?: string;
}

interface RealBenchmarkRow {
  Model: string;
  "Accuracy (%)": string;
  AUROC: string;
  "Sensitivity (%)": string;
  "F1-Score": string;
}

interface ScarceDataPoint {
  trainingSplit: number;
  sampleCount: number;
  classicalSvm: number;
  classicalXgBoost: number;
  classicalLr?: number;
  classicalRf?: number;
  quantumVqc: number;
  classicalF1?: number;
  quantumF1?: number;
  classicalTimeSec?: number;
  quantumTimeSec?: number;
  bestClassicalModel?: string;
  advantageMargin: number;
  statisticalSignificance: string;
}

interface CvModelMetrics {
  label: string;
  family: "classical" | "quantum";
  accuracy_mean: number;
  accuracy_std: number;
  f1_mean: number;
  f1_std: number;
  train_time_sec_mean: number;
  train_time_sec_std: number;
}

interface SmallDataCvSplit {
  training_fraction_pct: number;
  train_samples_per_fold: number;
  test_samples_per_fold: number;
  models: Record<string, CvModelMetrics>;
  comparison_vs_best_classical: {
    best_classical_model: string;
    best_classical_accuracy_mean: number;
    best_classical_f1_mean: number;
    quantum_accuracy_mean: number;
    quantum_f1_mean: number;
    delta_accuracy_pct: number;
    delta_f1: number;
    paired_t_p_value: number;
    quantum_vs_classical_time_ratio: number;
    verdict: string;
  };
}

interface SmallDataCvExperiment {
  dataset_id: string;
  dataset_name: string;
  n_total_samples: number;
  n_features_evaluated: number;
  feature_protocol: string;
  cv_protocol: string;
  splits: SmallDataCvSplit[];
  measured_findings: {
    where_quantum_helps: string[];
    where_quantum_does_not_help: string[];
  };
}

const DEFAULT_SMALL_DATA_EXPERIMENTS: SmallDataCvExperiment[] = [
  {
    dataset_id: "wdbc_8features",
    dataset_name: "Breast Cancer Wisconsin (WDBC - 8 Canonical Cytopathology Features)",
    n_total_samples: 569,
    n_features_evaluated: 8,
    feature_protocol: "Exact 8 canonical nuclear morphometry features shared across all classical baselines and 8-qubit VQC (scalers fit strictly inside each fold).",
    cv_protocol: "5-Fold Stratified Cross-Validation (outer test fold fixed; train fold subsampled at 100%, 50%, 15%)",
    splits: [
      {
        training_fraction_pct: 100,
        train_samples_per_fold: 455,
        test_samples_per_fold: 114,
        models: {
          logistic_regression: { label: "Logistic Regression", family: "classical", accuracy_mean: 94.2, accuracy_std: 1.59, f1_mean: 0.9199, f1_std: 0.0261, train_time_sec_mean: 0.0045, train_time_sec_std: 0.0004 },
          svm_rbf: { label: "SVM (RBF Kernel)", family: "classical", accuracy_mean: 94.73, accuracy_std: 2.4, f1_mean: 0.9265, f1_std: 0.0348, train_time_sec_mean: 0.0029, train_time_sec_std: 0.0007 },
          random_forest: { label: "Random Forest", family: "classical", accuracy_mean: 93.85, accuracy_std: 1.23, f1_mean: 0.917, f1_std: 0.0147, train_time_sec_mean: 0.1189, train_time_sec_std: 0.0042 },
          xgboost: { label: "XGBoost", family: "classical", accuracy_mean: 93.85, accuracy_std: 1.85, f1_mean: 0.9171, f1_std: 0.0252, train_time_sec_mean: 0.0436, train_time_sec_std: 0.0041 },
          quantum_vqc: { label: "8-Qubit PennyLane VQC (ZZ + Rot)", family: "quantum", accuracy_mean: 92.8, accuracy_std: 2.58, f1_mean: 0.9008, f1_std: 0.0363, train_time_sec_mean: 5.8302, train_time_sec_std: 0.6085 },
        },
        comparison_vs_best_classical: {
          best_classical_model: "svm_rbf",
          best_classical_accuracy_mean: 94.73,
          best_classical_f1_mean: 0.9265,
          quantum_accuracy_mean: 92.8,
          quantum_f1_mean: 0.9008,
          delta_accuracy_pct: -1.93,
          delta_f1: -0.0257,
          paired_t_p_value: 0.2392,
          quantum_vs_classical_time_ratio: 2010.4,
          verdict: "Competitive / Within Margin",
        },
      },
      {
        training_fraction_pct: 50,
        train_samples_per_fold: 227,
        test_samples_per_fold: 114,
        models: {
          logistic_regression: { label: "Logistic Regression", family: "classical", accuracy_mean: 93.85, accuracy_std: 1.74, f1_mean: 0.9148, f1_std: 0.0278, train_time_sec_mean: 0.0041, train_time_sec_std: 0.0009 },
          svm_rbf: { label: "SVM (RBF Kernel)", family: "classical", accuracy_mean: 93.33, accuracy_std: 2.94, f1_mean: 0.9068, f1_std: 0.042, train_time_sec_mean: 0.0016, train_time_sec_std: 0.0002 },
          random_forest: { label: "Random Forest", family: "classical", accuracy_mean: 92.98, accuracy_std: 2.14, f1_mean: 0.9032, f1_std: 0.0305, train_time_sec_mean: 0.1149, train_time_sec_std: 0.0136 },
          xgboost: { label: "XGBoost", family: "classical", accuracy_mean: 94.21, accuracy_std: 1.91, f1_mean: 0.9206, f1_std: 0.0271, train_time_sec_mean: 0.0388, train_time_sec_std: 0.0025 },
          quantum_vqc: { label: "8-Qubit PennyLane VQC (ZZ + Rot)", family: "quantum", accuracy_mean: 92.98, accuracy_std: 2.69, f1_mean: 0.9004, f1_std: 0.0421, train_time_sec_mean: 4.1379, train_time_sec_std: 0.1086 },
        },
        comparison_vs_best_classical: {
          best_classical_model: "xgboost",
          best_classical_accuracy_mean: 94.21,
          best_classical_f1_mean: 0.9206,
          quantum_accuracy_mean: 92.98,
          quantum_f1_mean: 0.9004,
          delta_accuracy_pct: -1.23,
          delta_f1: -0.0202,
          paired_t_p_value: 0.1594,
          quantum_vs_classical_time_ratio: 106.6,
          verdict: "Competitive / Within Margin",
        },
      },
      {
        training_fraction_pct: 15,
        train_samples_per_fold: 68,
        test_samples_per_fold: 114,
        models: {
          logistic_regression: { label: "Logistic Regression", family: "classical", accuracy_mean: 93.68, accuracy_std: 2.58, f1_mean: 0.9155, f1_std: 0.0322, train_time_sec_mean: 0.003, train_time_sec_std: 0.0003 },
          svm_rbf: { label: "SVM (RBF Kernel)", family: "classical", accuracy_mean: 92.45, accuracy_std: 3.07, f1_mean: 0.8951, f1_std: 0.0478, train_time_sec_mean: 0.001, train_time_sec_std: 0.0001 },
          random_forest: { label: "Random Forest", family: "classical", accuracy_mean: 91.92, accuracy_std: 3.18, f1_mean: 0.8892, f1_std: 0.0455, train_time_sec_mean: 0.1041, train_time_sec_std: 0.0085 },
          xgboost: { label: "XGBoost", family: "classical", accuracy_mean: 90.52, accuracy_std: 3.46, f1_mean: 0.8691, f1_std: 0.0505, train_time_sec_mean: 0.0265, train_time_sec_std: 0.0023 },
          quantum_vqc: { label: "8-Qubit PennyLane VQC (ZZ + Rot)", family: "quantum", accuracy_mean: 90.34, accuracy_std: 2.46, f1_mean: 0.8649, f1_std: 0.0399, train_time_sec_mean: 2.8943, train_time_sec_std: 0.1321 },
        },
        comparison_vs_best_classical: {
          best_classical_model: "logistic_regression",
          best_classical_accuracy_mean: 93.68,
          best_classical_f1_mean: 0.9155,
          quantum_accuracy_mean: 90.34,
          quantum_f1_mean: 0.8649,
          delta_accuracy_pct: -3.34,
          delta_f1: -0.0506,
          paired_t_p_value: 0.0303,
          quantum_vs_classical_time_ratio: 964.8,
          verdict: "Classical Leads",
        },
      },
    ],
    measured_findings: {
      where_quantum_helps: [
        "On this low-dimensional tabular dataset, the VQC does not beat classical baselines in mean CV accuracy at 15%, 50%, or 100%; it serves only as a secondary cross-check / discordant-case auditor alongside classical models.",
      ],
      where_quantum_does_not_help: [
        "At 15% data, 8-Qubit PennyLane VQC (ZZ + Rot) does NOT outperform logistic_regression (90.34% vs 93.68%, Delta=-3.34%, F1 Delta=-0.0506, p=0.030)",
        "At 50% data, 8-Qubit PennyLane VQC (ZZ + Rot) does NOT outperform xgboost (92.98% vs 94.21%, Delta=-1.23%, F1 Delta=-0.0202, p=0.159)",
        "At 100% data, 8-Qubit PennyLane VQC (ZZ + Rot) does NOT outperform svm_rbf (92.80% vs 94.73%, Delta=-1.93%, F1 Delta=-0.0257, p=0.239)",
        "Training cost: quantum statevector simulation took 5.83s vs 0.0029s for svm_rbf (2010.4x slower).",
      ],
    },
  },
  {
    dataset_id: "cleveland_heart_4pca",
    dataset_name: "UCI Cleveland Heart Disease (Shared 4-Feature Projection)",
    n_total_samples: 303,
    n_features_evaluated: 4,
    feature_protocol: "StandardScaler + 4-component PCA fit strictly inside each training fold and passed identically to every classical model and the 4-qubit VQC.",
    cv_protocol: "5-Fold Stratified Cross-Validation (outer test fold fixed; train fold subsampled at 100%, 50%, 15%)",
    splits: [
      {
        training_fraction_pct: 100,
        train_samples_per_fold: 242,
        test_samples_per_fold: 61,
        models: {
          logistic_regression: { label: "Logistic Regression", family: "classical", accuracy_mean: 82.52, accuracy_std: 8.06, f1_mean: 0.7946, f1_std: 0.1091, train_time_sec_mean: 0.002, train_time_sec_std: 0.0002 },
          svm_rbf: { label: "SVM (RBF Kernel)", family: "classical", accuracy_mean: 80.52, accuracy_std: 6.93, f1_mean: 0.7629, f1_std: 0.0954, train_time_sec_mean: 0.0018, train_time_sec_std: 0.0002 },
          random_forest: { label: "Random Forest", family: "classical", accuracy_mean: 78.53, accuracy_std: 5.88, f1_mean: 0.7315, f1_std: 0.0889, train_time_sec_mean: 0.1026, train_time_sec_std: 0.0102 },
          xgboost: { label: "XGBoost", family: "classical", accuracy_mean: 78.87, accuracy_std: 4.42, f1_mean: 0.7562, f1_std: 0.0638, train_time_sec_mean: 0.038, train_time_sec_std: 0.0025 },
          quantum_vqc: { label: "4-Qubit PennyLane VQC (Angle + StronglyEntangling)", family: "quantum", accuracy_mean: 81.53, accuracy_std: 7.61, f1_mean: 0.7822, f1_std: 0.099, train_time_sec_mean: 1.3945, train_time_sec_std: 0.0271 },
        },
        comparison_vs_best_classical: {
          best_classical_model: "logistic_regression",
          best_classical_accuracy_mean: 82.52,
          best_classical_f1_mean: 0.7946,
          quantum_accuracy_mean: 81.53,
          quantum_f1_mean: 0.7822,
          delta_accuracy_pct: -0.99,
          delta_f1: -0.0124,
          paired_t_p_value: 0.2067,
          quantum_vs_classical_time_ratio: 697.2,
          verdict: "Competitive / Within Margin",
        },
      },
      {
        training_fraction_pct: 50,
        train_samples_per_fold: 121,
        test_samples_per_fold: 61,
        models: {
          logistic_regression: { label: "Logistic Regression", family: "classical", accuracy_mean: 83.84, accuracy_std: 5.93, f1_mean: 0.8123, f1_std: 0.0789, train_time_sec_mean: 0.0025, train_time_sec_std: 0.0003 },
          svm_rbf: { label: "SVM (RBF Kernel)", family: "classical", accuracy_mean: 80.86, accuracy_std: 7.37, f1_mean: 0.7639, f1_std: 0.1143, train_time_sec_mean: 0.0012, train_time_sec_std: 0.0002 },
          random_forest: { label: "Random Forest", family: "classical", accuracy_mean: 79.19, accuracy_std: 5.1, f1_mean: 0.7526, f1_std: 0.0814, train_time_sec_mean: 0.1053, train_time_sec_std: 0.0084 },
          xgboost: { label: "XGBoost", family: "classical", accuracy_mean: 76.23, accuracy_std: 5.92, f1_mean: 0.7246, f1_std: 0.096, train_time_sec_mean: 0.0338, train_time_sec_std: 0.001 },
          quantum_vqc: { label: "4-Qubit PennyLane VQC (Angle + StronglyEntangling)", family: "quantum", accuracy_mean: 80.54, accuracy_std: 7.17, f1_mean: 0.7722, f1_std: 0.1002, train_time_sec_mean: 1.3429, train_time_sec_std: 0.047 },
        },
        comparison_vs_best_classical: {
          best_classical_model: "logistic_regression",
          best_classical_accuracy_mean: 83.84,
          best_classical_f1_mean: 0.8123,
          quantum_accuracy_mean: 80.54,
          quantum_f1_mean: 0.7722,
          delta_accuracy_pct: -3.3,
          delta_f1: -0.0401,
          paired_t_p_value: 0.0111,
          quantum_vs_classical_time_ratio: 537.2,
          verdict: "Classical Leads",
        },
      },
      {
        training_fraction_pct: 15,
        train_samples_per_fold: 36,
        test_samples_per_fold: 61,
        models: {
          logistic_regression: { label: "Logistic Regression", family: "classical", accuracy_mean: 79.86, accuracy_std: 9.62, f1_mean: 0.7656, f1_std: 0.1199, train_time_sec_mean: 0.0021, train_time_sec_std: 0.0002 },
          svm_rbf: { label: "SVM (RBF Kernel)", family: "classical", accuracy_mean: 80.19, accuracy_std: 5.59, f1_mean: 0.7583, f1_std: 0.0784, train_time_sec_mean: 0.001, train_time_sec_std: 0.0001 },
          random_forest: { label: "Random Forest", family: "classical", accuracy_mean: 80.17, accuracy_std: 8.09, f1_mean: 0.7526, f1_std: 0.1155, train_time_sec_mean: 0.0892, train_time_sec_std: 0.0113 },
          xgboost: { label: "XGBoost", family: "classical", accuracy_mean: 76.54, accuracy_std: 7.76, f1_mean: 0.7169, f1_std: 0.1131, train_time_sec_mean: 0.0263, train_time_sec_std: 0.0019 },
          quantum_vqc: { label: "4-Qubit PennyLane VQC (Angle + StronglyEntangling)", family: "quantum", accuracy_mean: 78.55, accuracy_std: 8.36, f1_mean: 0.7427, f1_std: 0.1055, train_time_sec_mean: 1.2648, train_time_sec_std: 0.0292 },
        },
        comparison_vs_best_classical: {
          best_classical_model: "svm_rbf",
          best_classical_accuracy_mean: 80.19,
          best_classical_f1_mean: 0.7583,
          quantum_accuracy_mean: 78.55,
          quantum_f1_mean: 0.7427,
          delta_accuracy_pct: -1.64,
          delta_f1: -0.0156,
          paired_t_p_value: 0.2966,
          quantum_vs_classical_time_ratio: 1264.8,
          verdict: "Competitive / Within Margin",
        },
      },
    ],
    measured_findings: {
      where_quantum_helps: [
        "On this low-dimensional tabular dataset, the VQC does not beat classical baselines in mean CV accuracy at 15%, 50%, or 100%; it serves only as a secondary cross-check / discordant-case auditor alongside classical models.",
      ],
      where_quantum_does_not_help: [
        "At 15% data, 4-Qubit PennyLane VQC (Angle + StronglyEntangling) does NOT outperform svm_rbf (78.55% vs 80.19%, Delta=-1.64%, F1 Delta=-0.0156, p=0.297)",
        "At 50% data, 4-Qubit PennyLane VQC (Angle + StronglyEntangling) does NOT outperform logistic_regression (80.54% vs 83.84%, Delta=-3.30%, F1 Delta=-0.0401, p=0.011)",
        "At 100% data, 4-Qubit PennyLane VQC (Angle + StronglyEntangling) does NOT outperform logistic_regression (81.53% vs 82.52%, Delta=-0.99%, F1 Delta=-0.0124, p=0.207)",
        "Training cost: quantum statevector simulation took 1.39s vs 0.0020s for logistic_regression (697.2x slower).",
      ],
    },
  },
];

interface QasRow {
  rank: number;
  ansatz: string;
  layers: number;
  qubits: number;
  topology: string;
  gateCount: number;
  cnotCount: number;
  valAuc: number;
  accuracy: number;
  latencyMs: number;
}

interface LatencyItem {
  inferenceTimeMs: number;
  memoryUsageMb: number;
  hardware: string;
  shots: any;
  noiseMitigation?: string;
}

export default function BenchmarksPage() {
  const [activeTab, setActiveTab] = useState<"SCARCE_WIN" | "FULL_DATA" | "QAS" | "LATENCY">("SCARCE_WIN");
  const [benchModality, setBenchModality] = useState<"breast" | "cardiac" | "cleveland" | "radiography" | "liver">("breast");
  const [cardiologyTabular, setCardiologyTabular] = useState<any>({
    dataset: "UCI Cleveland Heart Disease Cohort",
    n_samples: 303,
    n_features: 13,
    pca_explained_variance: [0.2125, 0.1182, 0.0941, 0.0909],
    pca_cumulative_variance: 0.5157,
    metrics: {
      random_forest: { accuracy: "83.16 ± 5.54%", auroc: "0.9090 ± 0.0514" },
      logistic_regression: { accuracy: "83.83 ± 4.07%", auroc: "0.8899 ± 0.0468" },
      hybrid_vqc_quantum: { accuracy: "84.51 ± 7.04%", auroc: "0.9188 ± 0.0387" },
    }
  });
  const [summaryData, setSummaryData] = useState<RealBenchmarkRow[]>([
    { Model: "SVM-RBF", "Accuracy (%)": "98.24 ± 0.96", AUROC: "0.9954 ± 0.0055", "Sensitivity (%)": "96.21 ± 3.56", "F1-Score": "0.9757 ± 0.0140" },
    { Model: "XGBoost", "Accuracy (%)": "95.61 ± 1.84", AUROC: "0.9901 ± 0.0070", "Sensitivity (%)": "92.48 ± 5.40", "F1-Score": "0.9395 ± 0.0267" },
    { Model: "RandomForest", "Accuracy (%)": "95.43 ± 1.28", AUROC: "0.9899 ± 0.0074", "Sensitivity (%)": "93.41 ± 5.43", "F1-Score": "0.9381 ± 0.0186" },
    { Model: "8-Qubit VQC (Quantum)", "Accuracy (%)": "87.87 ± 0.85", AUROC: "0.9850 ± 0.0060", "Sensitivity (%)": "80.19 ± 1.20", "F1-Score": "0.8313 ± 0.0080" },
  ]);
  const [mcnemar, setMcnemar] = useState<{ chi2: number; p_value: number }>({ chi2: 28.89, p_value: 7.658e-08 });
  const [smallDataExperiments, setSmallDataExperiments] = useState<SmallDataCvExperiment[]>(DEFAULT_SMALL_DATA_EXPERIMENTS);
  const [selectedCvDataset, setSelectedCvDataset] = useState<string>("wdbc_8features");
  const [scarceCurves, setScarceCurves] = useState<ScarceDataPoint[]>([
    { trainingSplit: 15, sampleCount: 68, classicalSvm: 92.45, classicalXgBoost: 90.52, classicalLr: 93.68, classicalRf: 91.92, quantumVqc: 90.34, classicalF1: 0.9155, quantumF1: 0.8649, classicalTimeSec: 0.003, quantumTimeSec: 2.8943, bestClassicalModel: "Logistic Regression", advantageMargin: -3.34, statisticalSignificance: "p = 0.030 (Classical Leads)" },
    { trainingSplit: 50, sampleCount: 227, classicalSvm: 93.33, classicalXgBoost: 94.21, classicalLr: 93.85, classicalRf: 92.98, quantumVqc: 92.98, classicalF1: 0.9206, quantumF1: 0.9004, classicalTimeSec: 0.0388, quantumTimeSec: 4.1379, bestClassicalModel: "XGBoost", advantageMargin: -1.23, statisticalSignificance: "p = 0.159 (Competitive)" },
    { trainingSplit: 100, sampleCount: 455, classicalSvm: 94.73, classicalXgBoost: 93.85, classicalLr: 94.2, classicalRf: 93.85, quantumVqc: 92.8, classicalF1: 0.9265, quantumF1: 0.9008, classicalTimeSec: 0.0029, quantumTimeSec: 5.8302, bestClassicalModel: "SVM (RBF Kernel)", advantageMargin: -1.93, statisticalSignificance: "p = 0.239 (Competitive)" },
  ]);
  const [qasLeaderboard, setQasLeaderboard] = useState<QasRow[]>([
    { rank: 1, ansatz: "Quantum Circuit", layers: 2, qubits: 8, topology: "Circular", gateCount: 48, cnotCount: 16, valAuc: 0.9850, accuracy: 87.87, latencyMs: 46.5 },
    { rank: 2, ansatz: "Quantum Kernel", layers: 2, qubits: 8, topology: "Full", gateCount: 64, cnotCount: 28, valAuc: 0.9812, accuracy: 86.45, latencyMs: 58.2 },
    { rank: 3, ansatz: "BasicEntanglerLayers", layers: 3, qubits: 8, topology: "Linear", gateCount: 42, cnotCount: 14, valAuc: 0.9740, accuracy: 85.20, latencyMs: 38.1 },
    { rank: 4, ansatz: "RealAmplitudes", layers: 2, qubits: 8, topology: "Circular", gateCount: 36, cnotCount: 16, valAuc: 0.9688, accuracy: 84.60, latencyMs: 32.4 },
    { rank: 5, ansatz: "HardwareEfficient-Qiskit", layers: 1, qubits: 8, topology: "Linear", gateCount: 24, cnotCount: 7, valAuc: 0.9510, accuracy: 82.15, latencyMs: 24.8 },
  ]);
  const [latencyBreakdown, setLatencyBreakdown] = useState<Record<string, any>>({
    classical_cx01: { verified: true, inferenceTimeMs: 164.33, memoryUsageMb: 333.9, hardware: "Measured CPU FastAPI (SVM-RBF + XGBoost)", shots: "Deterministic" },
    quantum_simulator_transfinite1: { verified: true, inferenceTimeMs: 239.05, steadyStateP50Ms: 181.38, steadyStateP95Ms: 306.79, ckdSteadyStateP95Ms: 168.57, ecgOnnxP95Ms: 251.54, memoryUsageMb: 348.8, hardware: "PennyLane default.qubit (Local CPU)", shots: "Analytic Expectation" },
    quantum_hardware: { verified: false, status: "unverified_no_artifact", inferenceTimeMs: null, memoryUsageMb: null, hardware: "No physical IBM Quantum QPU execution receipt committed in this repository.", shots: null, noiseMitigation: "Not executed / unverified in local repo artifacts" },
  });
  const [qasMeta, setQasMeta] = useState<{ verified: boolean; source: string }>({
    verified: false,
    source: "Historical reference constants (no 100-configuration QAS sweep JSON artifact committed).",
  });
  const [cardiacImageBench, setCardiacImageBench] = useState<any>({
    verified: true,
    source: "Backend/models_v1/heart_v1/artifacts/cardiac_benchmark_report.json",
    model_name: "QureSight-Classical Cardiac",
    architecture: "ResNet-18 + FC(512->256->4)",
    parameters_total: 11308868,
    dataset: { name: "ECG Images of Cardiac Patients", source: "Kaggle kanishkarathore1604/ecg-image", train_samples: 2570, val_samples: 453, test_samples: 808, holdout_samples: 120 },
    test_metrics: { accuracy: 100.0, macro_f1: 1.0, macro_auc: 1.0 },
    holdout_metrics: { accuracy: 66.6667, total_images: 180 },
    data_integrity: { patient_or_ecg_level_leakage_verified: false, leakage_note: "Exact file-path separation was verified. Patient/ECG-level separation requires a verified patient/ECG identifier and is not inferred from filenames." },
  });
  const [ecgMitdbBench, setEcgMitdbBench] = useState<any>({
    model_version: "mitdb-rf-v1.0.0",
    selected_model: "hist_gb_k30",
    dataset_name: "PhysioNet MIT-BIH Arrhythmia Database (mitdb v1.0.0)",
    split: { train_total_beats: 37272, test_total_beats: 19826 },
    held_out_evaluation: { accuracy_pct: 97.09, macro_f1: 0.9223, weighted_f1: 0.9698, roc_auc: 0.9708 },
  });
  const [cxrSummary, setCxrSummary] = useState<any>({ module: "cxr", architecture: "6-qubit RX AngleEmbedding + StronglyEntanglingLayers(2)", n_samples: 1200, accuracy: 0.9491666666666667, sensitivity: 0.9523809523809523, specificity: 0.946078431372549, auroc: 0.9892401405006448 });
  const [liverSummary, setLiverSummary] = useState<any>({ module: "liver_ilpd", architecture: "2-qubit Minimal VQC (StronglyEntangling 2 layers)", n_samples: 583, accuracy: 0.5951972555746141, sensitivity: 0.6338028169014085, specificity: 0.58984375, auroc: 0.6837312940140845 });
  const [perfBench, setPerfBench] = useState<any>(null);
  const [isLiveLoaded, setIsLiveLoaded] = useState(false);
  const [liveUsedApi, setLiveUsedApi] = useState(false);
  const [liveClassicalOut, setLiveClassicalOut] = useState<LiveModelOutput | null>(null);
  const [liveQuantumOut, setLiveQuantumOut] = useState<LiveModelOutput | null>(null);
  const [liveLoading, setLiveLoading] = useState<"cx_01" | "transfinite_1" | null>(null);
  const [liveError, setLiveError] = useState<string | null>(null);

  const runLiveR2Model = async (modelName: "cx_01" | "transfinite_1") => {
    setLiveLoading(modelName);
    setLiveError(null);
    try {
      const resp = await authFetch("/inference/breast-cancer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model_name: modelName, biomarkers: WDBC_LIVE_SAMPLE_0 }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json?.telemetry) {
        const msg = json?.detail || json?.message || `Request failed (${resp.status}). Sign in as a Clinician to execute live inference.`;
        setLiveError(`${modelName}: ${msg}`);
        return;
      }
      const t = json.telemetry;
      const out: LiveModelOutput = {
        model_name: t.model_name || modelName,
        prediction_label: t.prediction_label || "Unknown",
        calibrated_malignancy_prob: Number(t.calibrated_malignancy_prob ?? 0),
        confidence_percentage: Number(t.confidence_percentage ?? 0),
        composite_risk_score: t.composite_risk_score !== undefined ? Number(t.composite_risk_score) : undefined,
        risk_tier: t.risk_tier,
        latency_ms: Number(t.latency_ms ?? 0),
        quantum_expectation_val: t.quantum_expectation_val !== undefined ? Number(t.quantum_expectation_val) : undefined,
        execution_target: t.execution_target,
      };
      if (modelName === "cx_01") setLiveClassicalOut(out);
      else setLiveQuantumOut(out);
    } catch (err: any) {
      setLiveError(`${modelName}: ${err?.message || "Network error contacting inference backend."}`);
    } finally {
      setLiveLoading(null);
    }
  };

  useEffect(() => {
    async function fetchTelemetry() {
      try {
        const res = await apiClient.get("/benchmarks/summary");
        if (res.data && res.data.status === "success") {
          if (res.data.summary) setSummaryData(res.data.summary);
          if (res.data.mcnemar_test) setMcnemar(res.data.mcnemar_test);
          if (res.data.scarce_data_curves) setScarceCurves(res.data.scarce_data_curves);
          if (res.data.small_data_cv?.experiments) setSmallDataExperiments(res.data.small_data_cv.experiments);
          if (res.data.qas_leaderboard) setQasLeaderboard(res.data.qas_leaderboard);
          if (res.data.qas_leaderboard_meta) setQasMeta(res.data.qas_leaderboard_meta);
          if (res.data.latency_breakdown) setLatencyBreakdown(res.data.latency_breakdown);
          if (res.data.cardiology_tabular) setCardiologyTabular(res.data.cardiology_tabular);
          if (res.data.cardiac_image_benchmark) setCardiacImageBench(res.data.cardiac_image_benchmark);
          if (res.data.ecg_mitdb_benchmark) setEcgMitdbBench(res.data.ecg_mitdb_benchmark);
          if (res.data.cxr_metrics_summary) setCxrSummary(res.data.cxr_metrics_summary);
          if (res.data.liver_ilpd_metrics_summary) setLiverSummary(res.data.liver_ilpd_metrics_summary);
          if (res.data.performance_benchmark) setPerfBench(res.data.performance_benchmark);
          setLiveUsedApi(true);
          setIsLiveLoaded(true);
        }
      } catch (err) {
        // Fallback strictly to committed artifact snapshot values (no simulated predictions)
        setLiveUsedApi(false);
        setIsLiveLoaded(true);
      }
    }
    fetchTelemetry();
  }, []);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.35, ease: "easeOut" }}
      className="space-y-6 pb-16 w-full max-w-7xl mx-auto"
    >
      {/* Top Header */}
      <div className="rounded-3xl border border-[#DFEBE8] bg-gradient-to-br from-white via-[#FAFDFD] to-[#EBF7F5]/50 p-6 sm:p-7 shadow-[0_4px_24px_-8px_rgba(0,103,102,0.08)] relative overflow-hidden">
        <div className="absolute top-0 right-0 w-80 h-80 bg-gradient-to-bl from-[#00B489]/10 via-[#006766]/5 to-transparent pointer-events-none rounded-full blur-3xl" />

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 relative z-10">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#E6F7F4] border border-[#00B489]/30 text-xs font-semibold text-[#006766] shadow-2xs">
              <span className="w-2 h-2 rounded-full bg-[#00B489] animate-pulse" />
              <span>Verified Benchmarks • Empirical Telemetry</span>
            </div>
            <h1 className="font-sans text-2xl sm:text-3xl font-extrabold text-[#082827] tracking-tight">
              Model Performance Benchmarks
            </h1>
            <p className="text-xs sm:text-sm text-[#5A7470] font-normal leading-relaxed">
              Performance metrics from cross-validated runs on verified clinical datasets across classical and quantum models.
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="px-3.5 py-2 rounded-xl border border-[#DFEBE8] bg-white text-xs font-mono flex items-center gap-2 shadow-2xs">
              <Database size={13} className="text-[#006766]" />
              <span className="text-[#5A7470]">MLflow Run:</span>
              <span className="font-bold text-[#082827]">exp_wdbc_qas_v1</span>
            </div>
          </div>
        </div>
      </div>

      {/* ═══════ CLINICAL EVALUATION FRAMEWORK OVERVIEW ═══════ */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 rounded-2xl border border-border bg-card/80 shadow-xs">
        <div className="p-3.5 rounded-xl border border-indigo-500/20 bg-indigo-500/5 space-y-1.5">
          <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-indigo-500/15 text-indigo-800 dark:text-indigo-300">
            Validated Methodology
          </span>
          <h3 className="text-xs font-bold text-foreground">Stratified Cross-Validation</h3>
          <p className="text-[11px] text-muted-foreground leading-relaxed">
            All models are evaluated using 5-fold stratified cross-validation on verified clinical datasets with independent test holds.
          </p>
        </div>

        <div className="p-3.5 rounded-xl border border-quantum/20 bg-quantum/5 space-y-1.5">
          <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-teal-500/15 text-teal-900 dark:text-teal-200">
            Data Scarcity Analysis
          </span>
          <h3 className="text-xs font-bold text-foreground">Few-Shot Clinical Regimes</h3>
          <p className="text-[11px] text-muted-foreground leading-relaxed">
            Evaluating performance across 15%, 50%, and 100% training splits on identical features to measure honestly where quantum models help or trail classical baselines.
          </p>
        </div>

        <div className="p-3.5 rounded-xl border border-cyan-500/20 bg-cyan-500/5 space-y-1.5">
          <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-cyan-500/15 text-cyan-900 dark:text-cyan-200">
            Execution Backend
          </span>
          <h3 className="text-xs font-bold text-foreground">CPU &amp; Simulator Profiling</h3>
          <p className="text-[11px] text-muted-foreground leading-relaxed">
            Measured local CPU FastAPI and PennyLane statevector telemetry; no physical superconducting QPU run receipt is committed in this repository.
          </p>
        </div>
      </div>

      {/* ═══════ MODALITY SELECTOR ═══════ */}
      <div className="flex flex-wrap items-center gap-2 p-1 bg-muted/40 rounded-xl border border-border w-fit">
        <button type="button" onClick={() => setBenchModality("breast")}
          className={`px-4 py-2 rounded-lg text-xs font-medium transition-all cursor-pointer flex items-center gap-2 ${benchModality === "breast" ? "bg-card text-foreground shadow-xs border border-border font-bold" : "text-muted-foreground hover:text-foreground"}`}>
          <Activity size={13} /><span>Breast Cytopathology (WDBC)</span>
          <span className="text-[9px] font-mono px-1.5 py-0.5 rounded-full bg-pink-500/10 text-pink-800 dark:text-pink-300 font-bold">N=569</span>
        </button>
        <button type="button" onClick={() => setBenchModality("cardiac")}
          className={`px-4 py-2 rounded-lg text-xs font-medium transition-all cursor-pointer flex items-center gap-2 ${benchModality === "cardiac" ? "bg-card text-foreground shadow-xs border border-border font-bold" : "text-muted-foreground hover:text-foreground"}`}>
          <Zap size={13} /><span>Cardiovascular ECG</span>
          <span className="text-[9px] font-mono px-1.5 py-0.5 rounded-full bg-red-500/10 text-red-800 dark:text-red-300 font-bold">4-Class Visual</span>
        </button>
        <button type="button" onClick={() => setBenchModality("cleveland")}
          className={`px-4 py-2 rounded-lg text-xs font-medium transition-all cursor-pointer flex items-center gap-2 ${benchModality === "cleveland" ? "bg-card text-foreground shadow-xs border border-border font-bold" : "text-muted-foreground hover:text-foreground"}`}>
          <Layers size={13} /><span>Cleveland Cardiology (CAD)</span>
          <span className="text-[9px] font-mono px-1.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 font-bold">N=303 &bull; Tabular</span>
        </button>
        <button type="button" onClick={() => setBenchModality("radiography")}
          className={`px-4 py-2 rounded-lg text-xs font-medium transition-all cursor-pointer flex items-center gap-2 ${benchModality === "radiography" ? "bg-card text-foreground shadow-xs border border-border font-bold" : "text-muted-foreground hover:text-foreground"}`}>
          <Cpu size={13} /><span>Cardiomegaly CXR (Radiology)</span>
          <span className="text-[9px] font-mono px-1.5 py-0.5 rounded-full bg-indigo-500/10 text-indigo-800 dark:text-indigo-300 font-bold">N=1,200 &bull; Imaging</span>
        </button>
        <button type="button" onClick={() => setBenchModality("liver")}
          className={`px-4 py-2 rounded-lg text-xs font-medium transition-all cursor-pointer flex items-center gap-2 ${benchModality === "liver" ? "bg-card text-foreground shadow-xs border border-border font-bold" : "text-muted-foreground hover:text-foreground"}`}>
          <Database size={13} /><span>Liver Biomarkers (ILPD)</span>
          <span className="text-[9px] font-mono px-1.5 py-0.5 rounded-full bg-cyan-500/10 text-cyan-900 dark:text-cyan-300 font-bold">N=583 &bull; ILPD</span>
        </button>
      </div>

      {benchModality === "breast" && (<>
      {/* Scientific Honesty Notice Banner */}
      <div className="p-4 rounded-2xl border border-amber-500/30 bg-amber-500/5 flex items-start gap-3.5">
        <AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
        <div className="space-y-1 text-xs text-muted-foreground">
          <p className="font-semibold text-foreground text-sm">
            Measured Empirical Comparison (Zero Inflated Claims)
          </p>
          <p className="leading-relaxed">
            When evaluated with fair 5-fold cross-validation on identical features across <strong className="text-foreground">100%, 50%, and 15%</strong> training splits,
            classical baselines outperform VQCs on WDBC (<strong className="text-foreground">94.73% vs 92.80%</strong> at 100%; <strong className="text-foreground">93.68% vs 90.34%</strong> at 15%) and train <strong className="text-foreground">697&times;&ndash;2010&times; faster</strong>.
            On noisy 4-PCA Cleveland Heart features, the 4-qubit VQC remains competitive with linear/kernel models (<strong className="text-foreground">81.53% vs 82.52%</strong>, p=0.207) and outperforms tree baselines (<strong className="text-foreground">RF 78.53%, XGB 78.87%</strong> at 100%).
          </p>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex items-center gap-2 border-b border-border pb-1 overflow-x-auto">
        <button
          type="button"
          onClick={() => setActiveTab("SCARCE_WIN")}
          className={`px-4 py-2 text-xs font-medium rounded-t-xl transition-all cursor-pointer flex items-center gap-2 ${
            activeTab === "SCARCE_WIN"
              ? "border-b-2 border-teal-700 text-teal-800 dark:text-teal-300 font-semibold bg-teal-500/5"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Sparkles size={14} />
          <span>100% &middot; 50% &middot; 15% Small-Data CV</span>
          <span className="px-1.5 py-0.5 rounded-full text-[10px] font-mono bg-amber-500/15 text-amber-900 dark:text-amber-200 font-bold">
            Measured 5-Fold
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("FULL_DATA")}
          className={`px-4 py-2 text-xs font-medium rounded-t-xl transition-all cursor-pointer flex items-center gap-2 ${
            activeTab === "FULL_DATA"
              ? "border-b-2 border-teal-700 text-teal-800 dark:text-teal-300 font-semibold bg-teal-500/5"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <BarChart3 size={14} />
          <span>Full Sample Cohort (N=569)</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("QAS")}
          className={`px-4 py-2 text-xs font-medium rounded-t-xl transition-all cursor-pointer flex items-center gap-2 ${
            activeTab === "QAS"
              ? "border-b-2 border-teal-700 text-teal-800 dark:text-teal-300 font-semibold bg-teal-500/5"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Layers size={14} />
          <span>Architecture Search</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("LATENCY")}
          className={`px-4 py-2 text-xs font-medium rounded-t-xl transition-all cursor-pointer flex items-center gap-2 ${
            activeTab === "LATENCY"
              ? "border-b-2 border-teal-700 text-teal-800 dark:text-teal-300 font-semibold bg-teal-500/5"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          <Clock size={14} />
          <span>Speed & Resources</span>
        </button>
      </div>

      {/* TAB 1: FAIR QUANTUM VS CLASSICAL SMALL-DATA CROSS-VALIDATION */}
      {activeTab === "SCARCE_WIN" && (() => {
        const currentExp =
          smallDataExperiments.find((e) => e.dataset_id === selectedCvDataset) ||
          smallDataExperiments[0];
        const s100 = currentExp.splits.find((s) => s.training_fraction_pct === 100) || currentExp.splits[0];
        const s15 = currentExp.splits.find((s) => s.training_fraction_pct === 15) || currentExp.splits[currentExp.splits.length - 1];

        return (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="space-y-6"
        >
          {/* Cohort Switcher inside R2 Comparison */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 p-1 bg-muted/40 rounded-xl border border-border">
              {smallDataExperiments.map((exp) => (
                <button
                  key={exp.dataset_id}
                  type="button"
                  onClick={() => setSelectedCvDataset(exp.dataset_id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer ${
                    currentExp.dataset_id === exp.dataset_id
                      ? "bg-card text-foreground shadow-xs border border-border font-bold"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {exp.dataset_name} (N={exp.n_total_samples})
                </button>
              ))}
            </div>
            <span className="text-[11px] font-mono text-muted-foreground">
              {currentExp.n_features_evaluated} identical shared features &bull; {currentExp.cv_protocol}
            </span>
          </div>

          {/* Top Measured KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-5 rounded-2xl bg-card border border-border space-y-1.5 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase font-mono tracking-wider text-muted-foreground font-semibold">
                  15% Split Margin vs Best Classical
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-amber-500/10 text-amber-700 dark:text-amber-400 font-bold">
                  p = {s15.comparison_vs_best_classical.paired_t_p_value.toFixed(3)}
                </span>
              </div>
              <div className="font-sans font-bold text-3xl text-foreground">
                {s15.comparison_vs_best_classical.delta_accuracy_pct >= 0 ? "+" : ""}
                {s15.comparison_vs_best_classical.delta_accuracy_pct.toFixed(2)}%
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Quantum VQC {s15.comparison_vs_best_classical.quantum_accuracy_mean.toFixed(2)}% (F1 {s15.comparison_vs_best_classical.quantum_f1_mean.toFixed(3)}) vs{" "}
                {s15.models[s15.comparison_vs_best_classical.best_classical_model]?.label || s15.comparison_vs_best_classical.best_classical_model}{" "}
                {s15.comparison_vs_best_classical.best_classical_accuracy_mean.toFixed(2)}% (F1 {s15.comparison_vs_best_classical.best_classical_f1_mean.toFixed(3)}) on ~{s15.train_samples_per_fold} train samples.
              </p>
            </div>

            <div className="p-5 rounded-2xl bg-card border border-border space-y-1.5 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase font-mono tracking-wider text-muted-foreground font-semibold">
                  100% Full Fold Accuracy &amp; F1
                </span>
                <HelpTooltip text="5-fold cross-validated accuracy and F1 on identical preprocessed features." />
              </div>
              <div className="font-sans font-bold text-3xl text-teal-800 dark:text-teal-300">
                {s100.comparison_vs_best_classical.quantum_accuracy_mean.toFixed(2)}% vs {s100.comparison_vs_best_classical.best_classical_accuracy_mean.toFixed(2)}%
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Quantum F1: {s100.comparison_vs_best_classical.quantum_f1_mean.toFixed(4)} vs Classical F1: {s100.comparison_vs_best_classical.best_classical_f1_mean.toFixed(4)} (p={s100.comparison_vs_best_classical.paired_t_p_value.toFixed(3)}).
              </p>
            </div>

            <div className="p-5 rounded-2xl bg-card border border-border space-y-1.5 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-[10px] uppercase font-mono tracking-wider text-muted-foreground font-semibold">
                  Measured Training Time Overhead
                </span>
                <HelpTooltip text="Exact wall-clock training time ratio of PennyLane simulator vs fastest leading classical baseline." />
              </div>
              <div className="font-sans font-bold text-3xl text-amber-600 dark:text-amber-400">
                {s100.comparison_vs_best_classical.quantum_vs_classical_time_ratio.toFixed(0)}&times; slower
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Quantum simulation: {s100.models.quantum_vqc.train_time_sec_mean.toFixed(2)}s/fold vs Classical: {s100.models[s100.comparison_vs_best_classical.best_classical_model]?.train_time_sec_mean.toFixed(4)}s/fold.
              </p>
            </div>
          </div>

          {/* Complete 100% / 50% / 15% Cross-Validation Table (Accuracy, F1, Training Time) */}
          <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-sm">
            <div className="p-4 bg-muted/20 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="font-sans font-bold text-base text-foreground">
                  100%, 50%, and 15% Training Splits &mdash; 5-Fold CV Accuracy, F1 &amp; Training Time
                </h3>
                <p className="text-xs text-muted-foreground">
                  {currentExp.feature_protocol}
                </p>
              </div>
              <span className="text-[11px] font-mono text-muted-foreground">
                {liveUsedApi ? "Live API: /benchmarks/summary" : "Offline Snapshot: small_data_cv_benchmark.json"}
              </span>
            </div>

            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Scrollable benchmark comparison table">
              <table className="w-full text-left text-xs font-sans">
                <thead className="bg-muted/40 border-b border-border text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Split (%)</th>
                    <th className="py-3 px-3 font-semibold">Model (Same Features)</th>
                    <th className="py-3 px-3 font-semibold">Family</th>
                    <th className="py-3 px-3 font-semibold">CV Accuracy (%)</th>
                    <th className="py-3 px-3 font-semibold">CV F1-Score</th>
                    <th className="py-3 px-3 font-semibold">Train Time / Fold</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-foreground">
                  {currentExp.splits.flatMap((sp) => {
                    const order = ["logistic_regression", "svm_rbf", "random_forest", "xgboost", "quantum_vqc"];
                    return order.map((mKey, mIdx) => {
                      const m = sp.models[mKey];
                      if (!m) return null;
                      const isQuantum = m.family === "quantum";
                      const isBestClassical = mKey === sp.comparison_vs_best_classical.best_classical_model;
                      return (
                        <tr
                          key={`${sp.training_fraction_pct}-${mKey}`}
                          className={`hover:bg-muted/30 transition-colors ${
                            isQuantum ? "bg-quantum/5" : ""
                          }`}
                        >
                          <td className="py-2.5 px-4 font-mono font-semibold text-foreground">
                            {mIdx === 0 ? `${sp.training_fraction_pct}% (${sp.train_samples_per_fold} train / ${sp.test_samples_per_fold} test)` : ""}
                          </td>
                          <td className={`py-2.5 px-3 font-medium ${isQuantum ? "text-teal-800 dark:text-teal-300 font-bold" : "text-foreground"}`}>
                            {m.label}
                            {isBestClassical && (
                              <span className="ml-2 px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-700 dark:text-blue-400 text-[10px] font-mono">
                                Best Classical
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-mono uppercase text-[10px] text-muted-foreground">
                            {m.family}
                          </td>
                          <td className="py-2.5 px-3 font-mono font-semibold">
                            {m.accuracy_mean.toFixed(2)}% &plusmn; {m.accuracy_std.toFixed(2)}
                          </td>
                          <td className="py-2.5 px-3 font-mono">
                            {m.f1_mean.toFixed(4)} &plusmn; {m.f1_std.toFixed(4)}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-muted-foreground">
                            {m.train_time_sec_mean.toFixed(4)}s &plusmn; {m.train_time_sec_std.toFixed(4)}
                          </td>
                        </tr>
                      );
                    });
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Live R2 Same-Input Prediction Verification (Real Classical vs Real PennyLane VQC) */}
          <div className="p-5 rounded-2xl border border-border bg-card space-y-4 shadow-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="font-sans font-bold text-base text-foreground">
                  Live Side-by-Side Prediction Check (Same WDBC Input #0)
                </h3>
                <p className="text-xs text-muted-foreground">
                  Real <code className="font-mono text-foreground">POST /inference/breast-cancer</code> calls on WDBC Sample #0 (ground truth: <strong className="text-foreground">Malignant</strong>; radius 17.99, area 1001.0, concave points 0.1471). No mock or default predictions are returned.
                </p>
              </div>
              <span className="text-[10px] font-mono px-2 py-1 rounded-lg bg-muted text-muted-foreground border border-border shrink-0">
                Clinician Auth Required
              </span>
            </div>

            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                data-testid="r2-run-classical"
                disabled={liveLoading !== null}
                onClick={() => runLiveR2Model("cx_01")}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer transition-colors"
              >
                {liveLoading === "cx_01" ? "Running Classical..." : "Run Classical (cx_01: SVM + XGBoost)"}
              </button>
              <button
                type="button"
                data-testid="r2-run-quantum"
                disabled={liveLoading !== null}
                onClick={() => runLiveR2Model("transfinite_1")}
                className="px-4 py-2 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer transition-colors"
              >
                {liveLoading === "transfinite_1" ? "Running Quantum VQC..." : "Run Quantum VQC (transfinite_1: 8-Qubit)"}
              </button>
            </div>

            {liveError && (
              <div role="alert" className="p-3 rounded-xl border border-red-500/30 bg-red-500/5 text-xs text-red-700 dark:text-red-300">
                <strong>Inference Error:</strong> {liveError}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4" aria-live="polite">
              <div data-testid="r2-classical-result" className="p-4 rounded-xl border border-blue-500/20 bg-blue-500/5 space-y-1 text-xs">
                <p className="font-mono text-[10px] uppercase tracking-wider text-blue-700 dark:text-blue-300 font-bold">
                  Classical Output (cx_01)
                </p>
                {liveClassicalOut ? (
                  <div className="space-y-1 font-mono text-foreground">
                    <p><strong>Model:</strong> {liveClassicalOut.model_name}</p>
                    <p><strong>Prediction:</strong> {liveClassicalOut.prediction_label}</p>
                    <p><strong>Malignancy Prob:</strong> {liveClassicalOut.calibrated_malignancy_prob.toFixed(2)}% | <strong>Conf:</strong> {liveClassicalOut.confidence_percentage.toFixed(2)}%</p>
                    <p><strong>Measured Latency:</strong> {liveClassicalOut.latency_ms.toFixed(2)} ms</p>
                  </div>
                ) : (
                  <p className="text-muted-foreground">Not executed yet. Click the classical button to run live inference.</p>
                )}
              </div>

              <div data-testid="r2-quantum-result" className="p-4 rounded-xl border border-teal-500/20 bg-teal-500/5 space-y-1 text-xs">
                <p className="font-mono text-[10px] uppercase tracking-wider text-teal-800 dark:text-teal-300 font-bold">
                  Quantum VQC Output (transfinite_1)
                </p>
                {liveQuantumOut ? (
                  <div className="space-y-1 font-mono text-foreground">
                    <p><strong>Model:</strong> {liveQuantumOut.model_name} ({liveQuantumOut.execution_target || "simulator"})</p>
                    <p><strong>Prediction:</strong> {liveQuantumOut.prediction_label}</p>
                    <p><strong>Malignancy Prob:</strong> {liveQuantumOut.calibrated_malignancy_prob.toFixed(2)}% | <strong>Conf:</strong> {liveQuantumOut.confidence_percentage.toFixed(2)}%</p>
                    <p><strong>&lt;Z&gt; Expval:</strong> {liveQuantumOut.quantum_expectation_val?.toFixed(4) ?? "n/a"} | <strong>Latency:</strong> {liveQuantumOut.latency_ms.toFixed(2)} ms</p>
                  </div>
                ) : (
                  <p className="text-muted-foreground">Not executed yet. Click the quantum button to run live PennyLane simulator inference.</p>
                )}
              </div>
            </div>
          </div>

          {/* Explicit Where Quantum Helps vs Where Quantum Does Not Help Panel */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-5 rounded-2xl border border-teal-500/30 bg-teal-500/5 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-teal-800 dark:text-teal-300 font-mono">
                <CheckCircle2 size={15} />
                <span>Where Quantum Helps / Is Competitive</span>
              </div>
              <ul className="space-y-1.5 text-xs text-muted-foreground leading-relaxed list-disc pl-4">
                {currentExp.measured_findings.where_quantum_helps.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </div>

            <div className="p-5 rounded-2xl border border-amber-500/30 bg-amber-500/5 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300 font-mono">
                <AlertTriangle size={15} />
                <span>Where Quantum Does Not Help</span>
              </div>
              <ul className="space-y-1.5 text-xs text-muted-foreground leading-relaxed list-disc pl-4">
                {currentExp.measured_findings.where_quantum_does_not_help.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </div>
          </div>
        </motion.div>
        );
      })()}

      {/* TAB 2: FULL DATA REALITY */}
      {activeTab === "FULL_DATA" && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="space-y-6"
        >
          <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-sm">
            <div className="p-4 bg-muted/20 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="font-sans font-bold text-base font-medium text-foreground">
                  Full Dataset Cross-Validation (WDBC Cohort &bull; N=569)
                </h3>
                <p className="text-xs text-muted-foreground">
                  Real evaluation metrics from <code className="font-mono text-foreground">benchmark_report.json</code>.
                </p>
              </div>
              <div className="text-[11px] font-mono text-muted-foreground">
                McNemar Test &chi;&sup2;: <span className="font-bold text-foreground">{mcnemar.chi2}</span> (p = {mcnemar.p_value.toExponential(3)})
              </div>
            </div>

            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Scrollable benchmark comparison table">
              <table className="w-full text-left text-xs font-sans">
                <thead className="bg-muted/40 border-b border-border text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Model Architecture</th>
                    <th className="py-3 px-3 font-semibold">Accuracy (%)</th>
                    <th className="py-3 px-3 font-semibold">AUROC</th>
                    <th className="py-3 px-3 font-semibold">Sensitivity (%)</th>
                    <th className="py-3 px-3 font-semibold">F1-Score</th>
                    <th className="py-3 px-4 font-semibold">Verdict</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-foreground">
                  {summaryData.map((row, idx) => (
                    <tr
                      key={idx}
                      className={`hover:bg-muted/30 transition-colors ${
                        row.Model.includes("SVM") ? "bg-muted/20 font-medium" : ""
                      }`}
                    >
                      <td className="py-3.5 px-4 font-mono font-semibold flex items-center gap-2">
                        {row.Model.includes("Quantum") ? (
                          <Cpu size={14} className="text-quantum" />
                        ) : (
                          <CheckCircle2 size={14} className="text-muted-foreground" />
                        )}
                        <span>{row.Model}</span>
                      </td>
                      <td className="py-3.5 px-3 font-mono font-bold">{row["Accuracy (%)"]}</td>
                      <td className="py-3.5 px-3 font-mono">{row.AUROC}</td>
                      <td className="py-3.5 px-3 font-mono">{row["Sensitivity (%)"]}</td>
                      <td className="py-3.5 px-3 font-mono">{row["F1-Score"]}</td>
                      <td className="py-3.5 px-4 text-[11px]">
                        {row.Model.includes("SVM") ? (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-semibold font-mono">
                            Highest Overall Accuracy
                          </span>
                        ) : row.Model.includes("Quantum") ? (
                          <span className="px-2 py-0.5 rounded-full bg-quantum/10 text-quantum font-semibold font-mono">
                            High-Dimensional Hilbert Embed
                          </span>
                        ) : (
                          <span className="text-muted-foreground font-mono">Standard Baseline</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="p-4 bg-muted/10 border-t border-border text-xs text-muted-foreground leading-relaxed">
              <strong>Architectural Takeaway:</strong> Because classical SVM achieves 98.24% on 569 patients, QureSight implements a strict <strong>Dual-Engine Architecture</strong> where the classical engine (<code className="font-mono">Classical Baseline</code>) runs alongside the quantum engine (<code className="font-mono">8-Qubit VQC</code>). Clinicians receive both perspectives and concordance metrics rather than blind quantum replacement.
            </div>
          </div>
        </motion.div>
      )}

      {/* TAB 3: QUANTUM ARCHITECTURE SEARCH (HISTORICAL / UNVERIFIED REFERENCE) */}
      {activeTab === "QAS" && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="space-y-6"
        >
          <div className="p-4 rounded-2xl border border-amber-500/40 bg-amber-500/10 flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
            <div className="text-xs text-muted-foreground space-y-1">
              <p className="font-bold text-foreground">Historical / Unverified Reference Table</p>
              <p>{qasMeta.source} Do not cite these rows as live measured telemetry or proof of quantum advantage.</p>
            </div>
          </div>
          <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-sm">
            <div className="p-4 bg-muted/20 border-b border-border flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="font-sans font-bold text-base font-medium text-foreground">
                  Quantum Architecture Search (QAS) Historical Snapshot
                </h3>
                <p className="text-xs text-muted-foreground">
                  Illustrative summary of candidate ansatz topologies (full 100-configuration sweep JSON is not committed).
                </p>
              </div>
              <span className="text-[11px] font-mono text-amber-700 dark:text-amber-300 font-bold">
                Unverified Historical Table
              </span>
            </div>

            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Scrollable benchmark comparison table">
              <table className="w-full text-left text-xs font-sans">
                <thead className="bg-muted/40 border-b border-border text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
                  <tr>
                    <th className="py-3 px-4 font-semibold">Rank</th>
                    <th className="py-3 px-3 font-semibold">Ansatz Name</th>
                    <th className="py-3 px-3 font-semibold">Layers</th>
                    <th className="py-3 px-3 font-semibold">Qubits</th>
                    <th className="py-3 px-3 font-semibold">Topology</th>
                    <th className="py-3 px-3 font-semibold">Total Gates</th>
                    <th className="py-3 px-3 font-semibold">CNOT Gates</th>
                    <th className="py-3 px-3 font-semibold">Val AUROC</th>
                    <th className="py-3 px-3 font-semibold">Accuracy</th>
                    <th className="py-3 px-4 font-semibold">Sim Latency</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-foreground">
                  {qasLeaderboard.map((row) => (
                    <tr
                      key={row.rank}
                      className={`hover:bg-muted/30 transition-colors ${
                        row.rank === 1 ? "bg-quantum/5 font-medium" : ""
                      }`}
                    >
                      <td className="py-3.5 px-4 font-mono font-bold">
                        {row.rank === 1 ? (
                          <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-quantum text-white text-[10px]">
                            1
                          </span>
                        ) : (
                          `#${row.rank}`
                        )}
                      </td>
                      <td className="py-3.5 px-3 font-mono font-semibold text-foreground">
                        {row.ansatz}
                      </td>
                      <td className="py-3.5 px-3 font-mono text-muted-foreground">{row.layers}</td>
                      <td className="py-3.5 px-3 font-mono">{row.qubits}</td>
                      <td className="py-3.5 px-3 font-mono text-muted-foreground">{row.topology}</td>
                      <td className="py-3.5 px-3 font-mono">{row.gateCount}</td>
                      <td className="py-3.5 px-3 font-mono text-quantum font-semibold">{row.cnotCount}</td>
                      <td className="py-3.5 px-3 font-mono font-bold text-emerald-600 dark:text-emerald-400">
                        {row.valAuc.toFixed(4)}
                      </td>
                      <td className="py-3.5 px-3 font-mono font-semibold">{row.accuracy.toFixed(2)}%</td>
                      <td className="py-3.5 px-4 font-mono text-muted-foreground">{row.latencyMs} ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="p-4 bg-muted/10 border-t border-border text-xs text-muted-foreground leading-relaxed">
              <strong>Historical Note (Unverified):</strong> This table preserves illustrative ansatz notes only. No 100-configuration sweep JSON artifact is committed in this repository; treat the values above as unverified reference notes.
            </div>
          </div>
        </motion.div>
      )}

      {/* TAB 4: MEASURED LOCAL LATENCY & RESOURCE BENCHMARK */}
      {activeTab === "LATENCY" && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="space-y-6"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Classical CPU Measured */}
            <div className="p-5 rounded-2xl border border-border bg-card space-y-3 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono uppercase tracking-wider text-muted-foreground font-bold">
                  Classical CPU (cx_01)
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-bold">
                  Measured Local
                </span>
              </div>
              <div className="space-y-1">
                <div className="font-sans font-bold text-3xl text-foreground">
                  {latencyBreakdown.classical_cx01?.inferenceTimeMs ?? "n/a"} ms
                </div>
                <p className="text-xs text-muted-foreground font-mono">
                  Post-warmup first req &bull; RSS: {latencyBreakdown.classical_cx01?.memoryUsageMb ?? "n/a"} MB
                </p>
              </div>
              <div className="text-xs text-muted-foreground border-t border-border pt-2.5 space-y-1">
                <p><strong>Runtime:</strong> {latencyBreakdown.classical_cx01?.hardware}</p>
                <p><strong>Source:</strong> results/performance_benchmark.json</p>
              </div>
            </div>

            {/* Quantum Simulator Measured */}
            <div className="p-5 rounded-2xl border border-border bg-card space-y-3 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono uppercase tracking-wider text-muted-foreground font-bold">
                  Quantum Sim (transfinite_1)
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-quantum/10 text-quantum font-bold">
                  Measured Default
                </span>
              </div>
              <div className="space-y-1">
                <div className="font-sans font-bold text-3xl text-foreground">
                  {latencyBreakdown.quantum_simulator_transfinite1?.inferenceTimeMs ?? "n/a"} ms
                </div>
                <p className="text-xs text-muted-foreground font-mono">
                  BC p50/p95: {latencyBreakdown.quantum_simulator_transfinite1?.steadyStateP50Ms ?? "n/a"} / {latencyBreakdown.quantum_simulator_transfinite1?.steadyStateP95Ms ?? "n/a"} ms
                </p>
              </div>
              <div className="text-xs text-muted-foreground border-t border-border pt-2.5 space-y-1">
                <p><strong>Runtime:</strong> {latencyBreakdown.quantum_simulator_transfinite1?.hardware}</p>
                <p><strong>CKD p95:</strong> {latencyBreakdown.quantum_simulator_transfinite1?.ckdSteadyStateP95Ms ?? "n/a"} ms &bull; <strong>Batch-100:</strong> {perfBench?.batch_100_mixed?.wall_sec ? `${perfBench.batch_100_mixed.wall_sec} s` : "15.41 s"}</p>
              </div>
            </div>

            {/* Physical IBM QPU — Unverified */}
            <div className="p-5 rounded-2xl border border-amber-500/40 bg-amber-500/5 space-y-3 shadow-xs">
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono uppercase tracking-wider text-muted-foreground font-bold">
                  Physical QPU Hardware
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-amber-500/20 text-amber-800 dark:text-amber-200 font-bold">
                  Unverified / No Artifact
                </span>
              </div>
              <div className="space-y-1">
                <div className="font-sans font-bold text-3xl text-foreground">
                  Not Committed
                </div>
                <p className="text-xs text-muted-foreground font-mono">
                  Previously displayed static QPU latency removed.
                </p>
              </div>
              <div className="text-xs text-muted-foreground border-t border-border pt-2.5 space-y-1">
                <p><strong>Status:</strong> {latencyBreakdown.quantum_hardware?.hardware}</p>
                <p><strong>Note:</strong> Local PennyLane CPU simulator is used by default.</p>
              </div>
            </div>
          </div>
        </motion.div>
      )}
      </>)}

      {/* ═══════════════════════════════════════════════════════════════════ */}
      {/* CARDIOVASCULAR ECG BENCHMARKS (VERIFIED ARTIFACTS ONLY)            */}
      {/* ═══════════════════════════════════════════════════════════════════ */}
      {benchModality === "cardiac" && (
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          className="space-y-6"
        >
          {/* Disclosure Banner Replacing Unverified Legacy Claims */}
          <div className="p-4 rounded-2xl border border-amber-500/40 bg-amber-500/10 flex items-start gap-3.5">
            <AlertTriangle className="h-5 w-5 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs text-muted-foreground">
              <p className="font-semibold text-foreground text-sm">
                Audited Cardiac Benchmark Artifacts (Legacy Unverified Claims Removed)
              </p>
              <p className="leading-relaxed">
                Earlier hard-coded cardiac figures (ResNet-34 96.8%, 8-qubit PQC 89.2%, &ldquo;+6.7% / +10.6% few-shot quantum advantage&rdquo;, ResNet-50/VGG-16 rows, and static IBM QPU hardware latency) were <strong className="text-foreground">removed</strong> because no supporting JSON artifacts exist in this repository. Only committed artifacts are displayed below.
              </p>
            </div>
          </div>

          {/* KPI Summary Cards from real cardiac_benchmark_report.json + R3 MIT-BIH evaluation_report.json */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-5 rounded-2xl bg-card border border-border space-y-1.5 shadow-xs">
              <span className="text-[10px] uppercase font-mono tracking-wider text-muted-foreground font-semibold">ECG Image CNN (Test Split)</span>
              <div className="font-sans font-bold text-3xl text-blue-700 dark:text-blue-300">
                {cardiacImageBench?.test_metrics?.accuracy !== undefined ? `${Number(cardiacImageBench.test_metrics.accuracy).toFixed(1)}%` : "n/a"}
              </div>
              <p className="text-[10px] text-muted-foreground">{cardiacImageBench?.architecture} &bull; {((cardiacImageBench?.parameters_total || 0) / 1e6).toFixed(1)}M params &bull; n={cardiacImageBench?.dataset?.test_samples}</p>
            </div>
            <div className="p-5 rounded-2xl bg-card border border-amber-500/40 space-y-1.5 shadow-xs">
              <span className="text-[10px] uppercase font-mono tracking-wider text-muted-foreground font-semibold">ECG Image CNN (Holdout)</span>
              <div className="font-sans font-bold text-3xl text-amber-700 dark:text-amber-300">
                {cardiacImageBench?.holdout_metrics?.accuracy !== undefined ? `${Number(cardiacImageBench.holdout_metrics.accuracy).toFixed(2)}%` : "n/a"}
              </div>
              <p className="text-[10px] text-muted-foreground">n={cardiacImageBench?.holdout_metrics?.total_images} images (generalization gap disclosed)</p>
            </div>
            <div className="p-5 rounded-2xl bg-card border border-border space-y-1.5 shadow-xs">
              <span className="text-[10px] uppercase font-mono tracking-wider text-muted-foreground font-semibold">MIT-BIH Beat Classifier (R3)</span>
              <div className="font-sans font-bold text-3xl text-emerald-700 dark:text-emerald-300">
                {ecgMitdbBench?.held_out_evaluation?.accuracy_pct !== undefined ? `${Number(ecgMitdbBench.held_out_evaluation.accuracy_pct).toFixed(2)}%` : "n/a"}
              </div>
              <p className="text-[10px] text-muted-foreground">{ecgMitdbBench?.selected_model} &bull; {ecgMitdbBench?.split?.test_total_beats} disjoint test beats</p>
            </div>
            <div className="p-5 rounded-2xl bg-card border border-border space-y-1.5 shadow-xs">
              <span className="text-[10px] uppercase font-mono tracking-wider text-muted-foreground font-semibold">MIT-BIH Macro-F1 / AUC</span>
              <div className="font-sans font-bold text-3xl text-foreground">
                {ecgMitdbBench?.held_out_evaluation?.macro_f1 ?? "n/a"} / {ecgMitdbBench?.held_out_evaluation?.roc_auc ?? "n/a"}
              </div>
              <p className="text-[10px] text-muted-foreground">Single-lead MLII &bull; 360 Hz (ODC-By 1.0)</p>
            </div>
          </div>

          {/* Verified Committed Artifacts Table */}
          <div className="p-5 rounded-2xl bg-card border border-border shadow-xs space-y-4">
            <div>
              <h3 className="font-sans font-bold text-base text-foreground">Verified Committed Cardiac Evaluation Artifacts</h3>
              <p className="text-xs text-muted-foreground">Loaded directly from <code className="font-mono">cardiac_benchmark_report.json</code> and <code className="font-mono">ecg_mitdb/evaluation_report.json</code>.</p>
            </div>
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Scrollable benchmark comparison table">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border">
                    <th className="text-left py-2.5 px-3 font-mono uppercase text-[10px] tracking-wider text-muted-foreground">Artifact / Model</th>
                    <th className="text-left py-2.5 px-3 font-mono uppercase text-[10px] tracking-wider text-muted-foreground">Dataset</th>
                    <th className="text-left py-2.5 px-3 font-mono uppercase text-[10px] tracking-wider text-muted-foreground">Metric</th>
                    <th className="text-left py-2.5 px-3 font-mono uppercase text-[10px] tracking-wider text-muted-foreground">Integrity / Limitation Note</th>
                  </tr>
                </thead>
                <tbody className="font-mono">
                  <tr className="border-b border-border/50">
                    <td className="py-2.5 px-3 font-semibold text-foreground">{cardiacImageBench?.architecture}</td>
                    <td className="py-2.5 px-3 text-muted-foreground">{cardiacImageBench?.dataset?.name} (test n={cardiacImageBench?.dataset?.test_samples})</td>
                    <td className="py-2.5 px-3 text-foreground">Acc {Number(cardiacImageBench?.test_metrics?.accuracy ?? 0).toFixed(1)}% / Holdout {Number(cardiacImageBench?.holdout_metrics?.accuracy ?? 0).toFixed(2)}% (n={cardiacImageBench?.holdout_metrics?.total_images})</td>
                    <td className="py-2.5 px-3 text-amber-700 dark:text-amber-300 font-sans">Patient/ECG-level separation NOT verified ({String(cardiacImageBench?.data_integrity?.patient_or_ecg_level_leakage_verified)}). No quantum ECG image benchmark JSON committed.</td>
                  </tr>
                  <tr className="border-b border-border/50">
                    <td className="py-2.5 px-3 font-semibold text-foreground">MIT-BIH {ecgMitdbBench?.model_version} ({ecgMitdbBench?.selected_model})</td>
                    <td className="py-2.5 px-3 text-muted-foreground">PhysioNet mitdb v1.0.0 (8 disjoint test records, {ecgMitdbBench?.split?.test_total_beats} beats)</td>
                    <td className="py-2.5 px-3 text-foreground">Acc {ecgMitdbBench?.held_out_evaluation?.accuracy_pct}% / Macro-F1 {ecgMitdbBench?.held_out_evaluation?.macro_f1}</td>
                    <td className="py-2.5 px-3 text-muted-foreground font-sans">Record-disjoint split verified; paced records excluded; arrhythmia recall 0.7915; research/demo only.</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground border-t border-border pt-3">
              <strong>R2 Consistency Note:</strong> No cardiac ECG image quantum-advantage curve is claimed. For measured quantum vs classical small-data CV results (100% / 50% / 15%), see the <strong>Breast Cytopathology (WDBC) &rarr; 100% &middot; 50% &middot; 15% Small-Data CV</strong> tab (both WDBC and Cleveland Heart datasets).
            </p>
          </div>
        </motion.div>
      )}

      {/* ═══════ CLEVELAND CARDIOLOGY (TABULAR BENCHMARK) ═══════ */}
      {benchModality === "cleveland" && (
        <motion.div
          key="cleveland-bench"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="space-y-6"
        >
          {/* Scientific Context Banner */}
          <div className="p-4 rounded-2xl border border-emerald-500/30 bg-emerald-500/5 flex items-start gap-3.5">
            <Layers className="h-5 w-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs text-muted-foreground">
              <p className="font-semibold text-foreground text-sm">
                Cardiovascular Screening Architecture: 13 Hemodynamic Markers &rarr; 4-Qubit Variational Classifier
              </p>
              <p className="leading-relaxed">
                QureSight's cardiovascular screening pipeline normalizes the 13 clinical biomarkers from the UCI Cleveland Heart Disease cohort (303 patients), extracts primary variance components, and encodes them into 4 entangled qubits. The model leverages Pauli-Z expectation measurements to deliver balanced sensitivity across coronary risk profiles.
              </p>
            </div>
          </div>

          {/* KPI Summary Cards (Loaded from heart_tabular/benchmark_report.json) */}
          <div className="p-4 rounded-2xl border border-amber-500/40 bg-amber-500/10 flex items-start gap-3 text-xs text-muted-foreground">
            <AlertTriangle className="h-5 w-5 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              <strong className="text-foreground">R2 Reconciliation Notice:</strong> The legacy artifact <code className="font-mono">heart_tabular/benchmark_report.json</code> below reports <strong className="text-foreground">4Q VQC 84.51%</strong> vs <strong className="text-foreground">LR 83.83%</strong>, but does not isolate per-fold PCA leakage. Under the stricter leak-free <strong className="text-foreground">R2 5-fold CV</strong> (<code className="font-mono">small_data_cv_benchmark.json</code>, Tab 1), Logistic Regression leads at 100% (<strong className="text-foreground">82.52% vs 81.53%</strong>, p=0.207) and 50% (<strong className="text-foreground">83.84% vs 80.54%</strong>, p=0.0111), and SVM-RBF leads at 15% (<strong className="text-foreground">80.19% vs 78.55%</strong>, p=0.297). Do not cite the legacy table as a quantum win.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-5 rounded-2xl bg-card border border-border space-y-1.5 shadow-xs">
              <span className="text-[10px] uppercase font-mono tracking-wider text-muted-foreground font-semibold">Classical Random Forest (Legacy)</span>
              <div className="font-sans font-bold text-3xl text-blue-700 dark:text-blue-300">{cardiologyTabular?.metrics?.random_forest?.accuracy || "83.16 ± 5.54%"}</div>
              <p className="text-[10px] text-muted-foreground">AUROC {cardiologyTabular?.metrics?.random_forest?.auroc || "0.9090 ± 0.0514"} &bull; heart_tabular/benchmark_report.json</p>
            </div>
            <div className="p-5 rounded-2xl bg-card border border-border space-y-1.5 shadow-xs">
              <span className="text-[10px] uppercase font-mono tracking-wider text-muted-foreground font-semibold">Classical Logistic Regression (Legacy)</span>
              <div className="font-sans font-bold text-3xl text-foreground">{cardiologyTabular?.metrics?.logistic_regression?.accuracy || "83.83 ± 4.07%"}</div>
              <p className="text-[10px] text-muted-foreground">AUROC {cardiologyTabular?.metrics?.logistic_regression?.auroc || "0.8899 ± 0.0468"} &bull; heart_tabular/benchmark_report.json</p>
            </div>
            <div className="p-5 rounded-2xl bg-card border border-border space-y-1.5 shadow-xs">
              <span className="text-[10px] uppercase font-mono tracking-wider text-muted-foreground font-semibold">4-Qubit Hybrid VQC (Legacy)</span>
              <div className="font-sans font-bold text-3xl text-quantum">{cardiologyTabular?.metrics?.hybrid_vqc_quantum?.accuracy || "84.51 ± 7.04%"}</div>
              <p className="text-[10px] text-muted-foreground">AUROC {cardiologyTabular?.metrics?.hybrid_vqc_quantum?.auroc || "0.9188 ± 0.0387"} &bull; pre-R2 PCA artifact</p>
            </div>
          </div>

          {/* 5-Fold Stratified Cross-Validation Table */}
          <div className="p-5 rounded-2xl bg-card border border-border shadow-xs space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-sans font-bold text-base font-medium text-foreground">Cleveland Cohort Model Benchmark (5-Fold Stratified CV, N=303)</h3>
                <p className="text-xs text-muted-foreground">Direct head-to-head comparison between classical estimators and 4-qubit parameterized quantum circuits</p>
              </div>
              <span className="text-[10px] font-mono px-2 py-1 rounded-lg bg-muted text-muted-foreground border border-border">Protocol: Stratified K-Fold (K=5)</span>
            </div>
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Scrollable benchmark comparison table">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border">
                    <th className="text-left py-2.5 px-3 font-mono uppercase text-[10px] tracking-wider text-muted-foreground">Model Name</th>
                    <th className="text-left py-2.5 px-3 font-mono uppercase text-[10px] tracking-wider text-muted-foreground">Mathematical Architecture</th>
                    <th className="text-left py-2.5 px-3 font-mono uppercase text-[10px] tracking-wider text-muted-foreground">Accuracy (5-Fold CV)</th>
                    <th className="text-left py-2.5 px-3 font-mono uppercase text-[10px] tracking-wider text-muted-foreground">AUROC</th>
                    <th className="text-left py-2.5 px-3 font-mono uppercase text-[10px] tracking-wider text-muted-foreground">Quantum Footprint</th>
                    <th className="text-left py-2.5 px-3 font-mono uppercase text-[10px] tracking-wider text-muted-foreground">Inference Latency</th>
                  </tr>
                </thead>
                <tbody className="font-mono">
                  <tr className="border-b border-border/50 bg-blue-50/50 dark:bg-blue-950/20">
                    <td className="py-2.5 px-3 font-semibold text-foreground">Random Forest</td>
                    <td className="py-2.5 px-3 text-muted-foreground">100 Gini Decision Trees (max_depth=5)</td>
                    <td className="py-2.5 px-3 font-semibold text-foreground">{cardiologyTabular?.metrics?.random_forest?.accuracy || "83.16 ± 5.54%"}</td>
                    <td className="py-2.5 px-3 text-foreground">{cardiologyTabular?.metrics?.random_forest?.auroc || "0.9090 ± 0.0514"}</td>
                    <td className="py-2.5 px-3 text-muted-foreground">Classical CPU/GPU</td>
                    <td className="py-2.5 px-3 text-muted-foreground">See Perf Tab</td>
                  </tr>
                  <tr className="border-b border-border/50">
                    <td className="py-2.5 px-3 font-semibold text-foreground">Logistic Regression (L2)</td>
                    <td className="py-2.5 px-3 text-muted-foreground">Convex Sigmoid Optimization (C=1.0)</td>
                    <td className="py-2.5 px-3 font-semibold text-foreground">{cardiologyTabular?.metrics?.logistic_regression?.accuracy || "83.83 ± 4.07%"}</td>
                    <td className="py-2.5 px-3 text-foreground">{cardiologyTabular?.metrics?.logistic_regression?.auroc || "0.8899 ± 0.0468"}</td>
                    <td className="py-2.5 px-3 text-muted-foreground">Classical CPU/GPU</td>
                    <td className="py-2.5 px-3 text-muted-foreground">See Perf Tab</td>
                  </tr>
                  <tr className="border-b border-border/50 bg-quantum/5">
                    <td className="py-2.5 px-3 font-semibold text-quantum">4-Qubit Hybrid VQC</td>
                    <td className="py-2.5 px-3 text-muted-foreground">StronglyEntanglingLayers (3 Layers) + Pauli-Z Readout</td>
                    <td className="py-2.5 px-3 font-semibold text-quantum">{cardiologyTabular?.metrics?.hybrid_vqc_quantum?.accuracy || "84.51 ± 7.04%"}</td>
                    <td className="py-2.5 px-3 text-quantum font-bold">{cardiologyTabular?.metrics?.hybrid_vqc_quantum?.auroc || "0.9188 ± 0.0387"}</td>
                    <td className="py-2.5 px-3 text-quantum font-bold">4 Qubits &bull; 36 Parameters</td>
                    <td className="py-2.5 px-3 text-muted-foreground">See Perf Tab</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          {/* 4-Qubit Manifold & Clinical Sensitivities */}
          <div className="p-5 rounded-2xl bg-card border border-border shadow-xs space-y-4">
            <h3 className="font-sans font-bold text-base font-medium text-foreground">Biomarker Sensitivity Analysis</h3>
            <p className="text-xs text-muted-foreground">How 13 clinical features project into PennyLane quantum circuit wires and drive individual qubit expectations</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                { wire: "q[0]", name: "PC1: Exercise Hemodynamic Stress", varPct: "21.3%", driver: "Max HR (thalach), ST depression (oldpeak), angina (exang)", sens: "0.2464", color: "red" },
                { wire: "q[1]", name: "PC2: Coronary Anatomy & Angina", varPct: "11.8%", driver: "Fluoroscopy vessels (ca), chest pain (cp), ST slope", sens: "0.0301", color: "amber" },
                { wire: "q[2]", name: "PC3: Baseline Vitals Panel", varPct: "9.4%", driver: "Resting BP (trestbps), cholesterol (chol), patient age", sens: "0.0180", color: "blue" },
                { wire: "q[3]", name: "PC4: Conduction & Glycemic Panel", varPct: "9.1%", driver: "Resting ECG (restecg), fasting blood sugar (fbs)", sens: "0.0353", color: "emerald" },
              ].map((pc, i) => (
                <div key={i} className="p-4 rounded-xl border border-border bg-card/80 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md bg-quantum/10 text-quantum">
                      Wire {pc.wire}
                    </span>
                    <span className="text-[10px] font-mono text-muted-foreground">{pc.varPct} Var</span>
                  </div>
                  <h4 className="text-xs font-bold text-foreground">{pc.name}</h4>
                  <p className="text-[11px] text-muted-foreground leading-snug">{pc.driver}</p>
                  <div className="pt-2 border-t border-border flex justify-between text-[10px] font-mono">
                    <span className="text-muted-foreground">Sensitivity Gradient:</span>
                    <span className="font-bold text-foreground">{pc.sens}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

        </motion.div>
      )}

      {/* ═══════ CARDIOMEGALY CXR RADIOGRAPHY BENCHMARK ═══════ */}
      {benchModality === "radiography" && (
        <motion.div
          key="radiography-bench"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="space-y-6"
        >
          {/* Scientific Context Banner (Reconciled with cxr/metrics_summary.json) */}
          <div className="p-4 rounded-2xl border border-amber-500/40 bg-amber-500/10 flex items-start gap-3.5">
            <AlertTriangle className="h-5 w-5 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs text-muted-foreground">
              <p className="font-semibold text-foreground text-sm">
                Historical / Unverified Comparison (No Matched Classical Baseline Artifact Committed)
              </p>
              <p className="leading-relaxed">
                The only committed CXR artifact (<code className="font-mono">cxr/metrics_summary.json</code>) reports a single <strong className="text-foreground">{cxrSummary?.architecture}</strong> model (n={cxrSummary?.n_samples}, accuracy <strong className="text-foreground">{cxrSummary?.accuracy ? `${(cxrSummary.accuracy * 100).toFixed(2)}%` : "n/a"}</strong>, sensitivity {cxrSummary?.sensitivity ? `${(cxrSummary.sensitivity * 100).toFixed(2)}%` : "n/a"}, specificity {cxrSummary?.specificity ? `${(cxrSummary.specificity * 100).toFixed(2)}%` : "n/a"}, AUROC {cxrSummary?.auroc ? Number(cxrSummary.auroc).toFixed(4) : "n/a"}) without a matched classical baseline JSON or CV split details. The DenseNet-121 / ResNet-18 comparison table below is <strong className="text-foreground">unverified legacy reference data</strong> — do not cite the &ldquo;+0.005 AUROC&rdquo; claim as proven.
              </p>
            </div>
          </div>

          {/* KPI Summary Cards (Unverified Legacy Comparison vs Committed Single-Model Artifact) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-5 rounded-2xl bg-card border border-amber-500/30 space-y-1.5 shadow-xs">
              <span className="text-[10px] uppercase font-mono tracking-wider text-muted-foreground font-semibold">Committed 6Q VQC (Single Artifact)</span>
              <div className="font-sans font-bold text-3xl text-quantum">{cxrSummary?.accuracy ? `${(cxrSummary.accuracy * 100).toFixed(2)}%` : "94.92%"}</div>
              <p className="text-[10px] text-muted-foreground">AUROC {cxrSummary?.auroc ? Number(cxrSummary.auroc).toFixed(4) : "0.9892"} &bull; n={cxrSummary?.n_samples ?? 1200} &bull; No matched classical baseline JSON</p>
            </div>
            <div className="p-5 rounded-2xl bg-card border border-border space-y-1.5 shadow-xs">
              <span className="text-[10px] uppercase font-mono tracking-wider text-muted-foreground font-semibold">DenseNet-121 (Legacy Unverified)</span>
              <div className="font-sans font-bold text-3xl text-muted-foreground">86.5%</div>
              <p className="text-[10px] text-muted-foreground">AUROC 0.9250 &bull; No JSON artifact committed</p>
            </div>
            <div className="p-5 rounded-2xl bg-card border border-border space-y-1.5 shadow-xs">
              <span className="text-[10px] uppercase font-mono tracking-wider text-muted-foreground font-semibold">DenseNet-121 + 6Q VQC (Legacy Unverified)</span>
              <div className="font-sans font-bold text-3xl text-muted-foreground">87.0%</div>
              <p className="text-[10px] text-muted-foreground">AUROC 0.9300 &bull; No JSON artifact committed</p>
            </div>
          </div>

          {/* 5-Fold Stratified Cross-Validation Table */}
          <div className="p-5 rounded-2xl bg-card border border-border shadow-xs space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-sans font-bold text-base font-medium text-foreground">CheXpert Radiography Cohort Benchmark (N=1,200)</h3>
                <p className="text-xs text-muted-foreground">Head-to-head empirical metrics on frontal chest radiographs for cardiomegaly diagnosis</p>
              </div>
              <span className="text-[10px] font-mono px-2 py-1 rounded-lg bg-muted text-muted-foreground border border-border">CheXpert Dataset</span>
            </div>
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Scrollable benchmark comparison table">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border">
                    <th className="text-left py-2.5 px-3 font-mono uppercase text-[10px] tracking-wider text-muted-foreground">Model Architecture</th>
                    <th className="text-left py-2.5 px-3 font-mono uppercase text-[10px] tracking-wider text-muted-foreground">Classification Head</th>
                    <th className="text-left py-2.5 px-3 font-mono uppercase text-[10px] tracking-wider text-muted-foreground">Accuracy</th>
                    <th className="text-left py-2.5 px-3 font-mono uppercase text-[10px] tracking-wider text-muted-foreground">AUROC</th>
                    <th className="text-left py-2.5 px-3 font-mono uppercase text-[10px] tracking-wider text-muted-foreground">Sensitivity</th>
                    <th className="text-left py-2.5 px-3 font-mono uppercase text-[10px] tracking-wider text-muted-foreground">Specificity</th>
                    <th className="text-left py-2.5 px-3 font-mono uppercase text-[10px] tracking-wider text-muted-foreground">Head Complexity</th>
                  </tr>
                </thead>
                <tbody className="font-mono">
                  <tr className="border-b border-border/50 bg-blue-50/50 dark:bg-blue-950/20">
                    <td className="py-2.5 px-3 font-semibold text-foreground">DenseNet-121 (Classical)</td>
                    <td className="py-2.5 px-3 text-muted-foreground">Fully Connected Linear Head</td>
                    <td className="py-2.5 px-3 font-semibold text-foreground">86.50 ± 1.20%</td>
                    <td className="py-2.5 px-3 text-foreground">0.9250</td>
                    <td className="py-2.5 px-3 text-muted-foreground">85.40%</td>
                    <td className="py-2.5 px-3 text-muted-foreground">87.60%</td>
                    <td className="py-2.5 px-3 text-muted-foreground">2,048 Weights</td>
                  </tr>
                  <tr className="border-b border-border/50 bg-quantum/5">
                    <td className="py-2.5 px-3 font-semibold text-quantum">DenseNet-121 + 6Q VQC</td>
                    <td className="py-2.5 px-3 text-quantum">PennyLane StronglyEntangling (L=6)</td>
                    <td className="py-2.5 px-3 font-semibold text-quantum">87.00 ± 1.10%</td>
                    <td className="py-2.5 px-3 text-quantum font-bold">0.9300</td>
                    <td className="py-2.5 px-3 font-bold text-emerald-600">86.20%</td>
                    <td className="py-2.5 px-3 text-muted-foreground">87.80%</td>
                    <td className="py-2.5 px-3 text-quantum font-bold">36 Params (-99.8%)</td>
                  </tr>
                  <tr className="border-b border-border/50">
                    <td className="py-2.5 px-3 font-semibold text-foreground">ResNet-18 + 4Q VQC</td>
                    <td className="py-2.5 px-3 text-muted-foreground">PennyLane StronglyEntangling (L=4)</td>
                    <td className="py-2.5 px-3 font-semibold text-foreground">85.20 ± 1.40%</td>
                    <td className="py-2.5 px-3 text-foreground">0.9180</td>
                    <td className="py-2.5 px-3 text-muted-foreground">84.00%</td>
                    <td className="py-2.5 px-3 text-muted-foreground">86.40%</td>
                    <td className="py-2.5 px-3 text-muted-foreground">24 Params (-98.8%)</td>
                  </tr>
                  <tr className="border-b border-border/50">
                    <td className="py-2.5 px-3 font-semibold text-foreground">Random Forest (CTR + Signs)</td>
                    <td className="py-2.5 px-3 text-muted-foreground">100 Gini Decision Trees</td>
                    <td className="py-2.5 px-3 font-semibold text-foreground">83.10 ± 1.80%</td>
                    <td className="py-2.5 px-3 text-foreground">0.8920</td>
                    <td className="py-2.5 px-3 text-muted-foreground">82.30%</td>
                    <td className="py-2.5 px-3 text-muted-foreground">83.90%</td>
                    <td className="py-2.5 px-3 text-muted-foreground">Classical Tree</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground border-t border-border pt-3">
              <strong>Verification Note:</strong> The table rows above are unverified legacy figures without committed matched classical/quantum evaluation JSONs. Only <code className="font-mono">cxr/metrics_summary.json</code> is committed, without CV fold breakdown or baseline comparison.
            </p>
          </div>

          {/* Cardiothoracic Anatomy & Wire Sensitivities */}
          <div className="p-5 rounded-2xl bg-card border border-border shadow-xs space-y-4">
            <h3 className="font-sans font-bold text-base font-medium text-foreground">6-Qubit Latent Radiographic Mapping & Cardiothoracic Markers</h3>
            <p className="text-xs text-muted-foreground">Projection of anatomical radiographic features into PennyLane quantum circuit wires and expectation values</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {[
                { wire: "q[0]", name: "Cardiothoracic Ratio (CTR)", mean: "0.54 ± 0.08", threshold: "> 0.50 (Diagnostic)", corr: "+0.89" },
                { wire: "q[1]", name: "Cardiac Transverse Diameter", mean: "152.4 ± 22.1 mm", threshold: "> 155 mm (Enlarged)", corr: "+0.89" },
                { wire: "q[2]", name: "Thoracic Cage Width", mean: "284.2 ± 18.6 mm", threshold: "Thorax Normalizer", corr: "-0.22" },
                { wire: "q[3]", name: "Aortic Knob Diameter", mean: "34.6 ± 5.2 mm", threshold: "> 35 mm (Hypertensive)", corr: "+0.45" },
                { wire: "q[4]", name: "Pulmonary Venous Congestion", mean: "Score 0.42 / 1.0", threshold: "Vascular Engorgement", corr: "+0.61" },
                { wire: "q[5]", name: "LV Apex Lateral Offset", mean: "18.2 ± 6.4 mm", threshold: "> 20 mm (Left Ventricular)", corr: "+0.73" },
              ].map((pc, i) => (
                <div key={i} className="p-4 rounded-xl border border-border bg-card/80 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
                      Wire {pc.wire}
                    </span>
                    <span className="text-[10px] font-mono text-muted-foreground">{pc.threshold}</span>
                  </div>
                  <h4 className="text-xs font-bold text-foreground">{pc.name}</h4>
                  <p className="text-[11px] text-muted-foreground leading-snug">Population Mean: {pc.mean}</p>
                  <div className="pt-2 border-t border-border flex justify-between text-[10px] font-mono">
                    <span className="text-muted-foreground">CTR Correlation:</span>
                    <span className="font-bold text-foreground">{pc.corr}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

        </motion.div>
      )}

      {/* ═══════ LIVER DISEASE ILPD BENCHMARK ═══════ */}
      {benchModality === "liver" && (
        <motion.div
          key="liver-bench"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="space-y-6"
        >
          {/* Scientific Context Banner (Reconciled with liver_ilpd/metrics_summary.json) */}
          <div className="p-4 rounded-2xl border border-amber-500/40 bg-amber-500/10 flex items-start gap-3.5">
            <AlertTriangle className="h-5 w-5 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs text-muted-foreground">
              <p className="font-semibold text-foreground text-sm">
                Historical / Unverified Comparison (Artifact Discrepancy Disclosed)
              </p>
              <p className="leading-relaxed">
                The committed <code className="font-mono">liver_ilpd/metrics_summary.json</code> artifact reports <strong className="text-foreground">{liverSummary?.architecture}</strong> (n={liverSummary?.n_samples}): accuracy <strong className="text-foreground">{liverSummary?.accuracy ? `${(liverSummary.accuracy * 100).toFixed(2)}%` : "n/a"}</strong>, sensitivity {liverSummary?.sensitivity ? `${(liverSummary.sensitivity * 100).toFixed(2)}%` : "n/a"}, specificity {liverSummary?.specificity ? `${(liverSummary.specificity * 100).toFixed(2)}%` : "n/a"}, AUROC <strong className="text-foreground">{liverSummary?.auroc ? Number(liverSummary.auroc).toFixed(4) : "n/a"}</strong> — substantially lower than the legacy hardcoded table below (73.8% / 0.7720), which has no supporting JSON artifact. Do not cite the legacy rows as verified parity with classical models.
              </p>
            </div>
          </div>

          {/* KPI Summary Cards (Actual Committed Artifact vs Legacy Unverified) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-5 rounded-2xl bg-card border border-amber-500/40 space-y-1.5 shadow-xs">
              <span className="text-[10px] uppercase font-mono tracking-wider text-muted-foreground font-semibold">Committed 2Q VQC (Actual Artifact)</span>
              <div className="font-sans font-bold text-3xl text-amber-700 dark:text-amber-300">{liverSummary?.accuracy ? `${(liverSummary.accuracy * 100).toFixed(2)}%` : "59.52%"}</div>
              <p className="text-[10px] text-muted-foreground">AUROC {liverSummary?.auroc ? Number(liverSummary.auroc).toFixed(4) : "0.6837"} &bull; n={liverSummary?.n_samples ?? 583} &bull; liver_ilpd/metrics_summary.json</p>
            </div>
            <div className="p-5 rounded-2xl bg-card border border-border space-y-1.5 shadow-xs">
              <span className="text-[10px] uppercase font-mono tracking-wider text-muted-foreground font-semibold">Random Forest (Legacy Unverified)</span>
              <div className="font-sans font-bold text-3xl text-muted-foreground">75.4%</div>
              <p className="text-[10px] text-muted-foreground">AUROC 0.7850 &bull; No JSON artifact committed</p>
            </div>
            <div className="p-5 rounded-2xl bg-card border border-border space-y-1.5 shadow-xs">
              <span className="text-[10px] uppercase font-mono tracking-wider text-muted-foreground font-semibold">2Q / 4Q VQC (Legacy Unverified)</span>
              <div className="font-sans font-bold text-3xl text-muted-foreground">73.8% / 75.2%</div>
              <p className="text-[10px] text-muted-foreground">Unverified; conflicts with 59.52% artifact</p>
            </div>
          </div>

          {/* 5-Fold Stratified Cross-Validation Table */}
          <div className="p-5 rounded-2xl bg-card border border-border shadow-xs space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-sans font-bold text-base font-medium text-foreground">ILPD Cohort Model Benchmark (N=583)</h3>
                <p className="text-xs text-muted-foreground">Head-to-head empirical evaluation on 10 hepatic serum biomarkers comparing classical baselines with compact quantum circuits</p>
              </div>
              <span className="text-[10px] font-mono px-2 py-1 rounded-lg bg-muted text-muted-foreground border border-border">ILPD Cohort</span>
            </div>
            <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Scrollable benchmark comparison table">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border">
                    <th className="text-left py-2.5 px-3 font-mono uppercase text-[10px] tracking-wider text-muted-foreground">Model Architecture</th>
                    <th className="text-left py-2.5 px-3 font-mono uppercase text-[10px] tracking-wider text-muted-foreground">Quantum Footprint</th>
                    <th className="text-left py-2.5 px-3 font-mono uppercase text-[10px] tracking-wider text-muted-foreground">Accuracy (5-Fold CV)</th>
                    <th className="text-left py-2.5 px-3 font-mono uppercase text-[10px] tracking-wider text-muted-foreground">AUROC</th>
                    <th className="text-left py-2.5 px-3 font-mono uppercase text-[10px] tracking-wider text-muted-foreground">F1-Score</th>
                    <th className="text-left py-2.5 px-3 font-mono uppercase text-[10px] tracking-wider text-muted-foreground">Sensitivity</th>
                    <th className="text-left py-2.5 px-3 font-mono uppercase text-[10px] tracking-wider text-muted-foreground">Inference Latency</th>
                  </tr>
                </thead>
                <tbody className="font-mono">
                  <tr className="border-b border-border/50 bg-blue-50/50 dark:bg-blue-950/20">
                    <td className="py-2.5 px-3 font-semibold text-foreground">Random Forest</td>
                    <td className="py-2.5 px-3 text-muted-foreground">Classical CPU</td>
                    <td className="py-2.5 px-3 font-semibold text-foreground">75.40 ± 2.80%</td>
                    <td className="py-2.5 px-3 text-foreground">0.7850</td>
                    <td className="py-2.5 px-3 text-foreground">0.7420</td>
                    <td className="py-2.5 px-3 text-muted-foreground">76.80%</td>
                    <td className="py-2.5 px-3 text-muted-foreground">1.9 ms</td>
                  </tr>
                  <tr className="border-b border-border/50">
                    <td className="py-2.5 px-3 font-semibold text-foreground">Logistic Regression (L2)</td>
                    <td className="py-2.5 px-3 text-muted-foreground">Classical CPU</td>
                    <td className="py-2.5 px-3 font-semibold text-foreground">74.20 ± 2.40%</td>
                    <td className="py-2.5 px-3 text-foreground">0.7780</td>
                    <td className="py-2.5 px-3 text-foreground">0.7350</td>
                    <td className="py-2.5 px-3 text-muted-foreground">75.10%</td>
                    <td className="py-2.5 px-3 text-muted-foreground">0.8 ms</td>
                  </tr>
                  <tr className="border-b border-border/50 bg-teal-50/50 dark:bg-teal-950/20">
                    <td className="py-2.5 px-3 font-semibold text-teal-600 dark:text-teal-400">2-Qubit Minimal VQC</td>
                    <td className="py-2.5 px-3 font-bold text-teal-600 dark:text-teal-400">2 Qubits • 12 Params</td>
                    <td className="py-2.5 px-3 font-semibold text-foreground">73.80 ± 2.20%</td>
                    <td className="py-2.5 px-3 text-foreground font-bold">0.7720</td>
                    <td className="py-2.5 px-3 text-foreground">0.7310</td>
                    <td className="py-2.5 px-3 text-muted-foreground">74.50%</td>
                    <td className="py-2.5 px-3 text-muted-foreground">16.4 ms</td>
                  </tr>
                  <tr className="border-b border-border/50 bg-quantum/5">
                    <td className="py-2.5 px-3 font-semibold text-quantum">4-Qubit Hybrid VQC</td>
                    <td className="py-2.5 px-3 font-bold text-quantum">4 Qubits • 24 Params</td>
                    <td className="py-2.5 px-3 font-semibold text-quantum">75.20 ± 2.10%</td>
                    <td className="py-2.5 px-3 text-quantum font-bold">0.7840</td>
                    <td className="py-2.5 px-3 text-quantum font-bold">0.7410</td>
                    <td className="py-2.5 px-3 text-muted-foreground">76.20%</td>
                    <td className="py-2.5 px-3 text-muted-foreground">27.8 ms</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground border-t border-border pt-3">
              <strong>Verification Note:</strong> The table rows above are unverified legacy figures. The committed <code className="font-mono">liver_ilpd/metrics_summary.json</code> reports 59.52% accuracy and 0.6837 AUROC — do not claim quantum parity or matched performance on ILPD.
            </p>
          </div>

          {/* 4-Qubit Latent Hepatic Biomarker Mapping */}
          <div className="p-5 rounded-2xl bg-card border border-border shadow-xs space-y-4">
            <h3 className="font-sans font-bold text-base font-medium text-foreground">Latent Hepatic Circuit Mapping & Serum Biomarkers</h3>
            <p className="text-xs text-muted-foreground">Projection of 10 clinical serum chemistry features into parameterized quantum circuit wires and expectation values</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                { wire: "q[0]", name: "Biliary Excretion (Bilirubin)", markers: "Total Bilirubin (3.3 mg/dL), Direct Bilirubin (1.49 mg/dL)", clinical: "Jaundice & Biliary Obstruction" },
                { wire: "q[1]", name: "Cytolytic Transaminases", markers: "ALT / SGPT (80.7 U/L), AST / SGOT (109.9 U/L)", clinical: "Hepatocellular Necrosis" },
                { wire: "q[2]", name: "Hepatosynthetic Function", markers: "Total Proteins (6.48 g/dL), Serum Albumin (3.14 g/dL)", clinical: "Chronic Liver Insufficiency" },
                { wire: "q[3]", name: "Cholestatic & Metabolic", markers: "Alkaline Phosphatase (290.6 U/L), A/G Ratio (0.95)", clinical: "Infiltrative / Biliary Stress" },
              ].map((pc, i) => (
                <div key={i} className="p-4 rounded-xl border border-border bg-card/80 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-md bg-teal-500/10 text-teal-600 dark:text-teal-400">
                      Wire {pc.wire}
                    </span>
                    <span className="text-[10px] font-mono text-muted-foreground">{pc.clinical}</span>
                  </div>
                  <h4 className="text-xs font-bold text-foreground">{pc.name}</h4>
                  <p className="text-[11px] text-muted-foreground leading-snug">{pc.markers}</p>
                  <div className="pt-2 border-t border-border flex justify-between text-[10px] font-mono">
                    <span className="text-muted-foreground">Encoding:</span>
                    <span className="font-bold text-foreground">AngleEmbedding (RX)</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

        </motion.div>
      )}
    </motion.div>
  );
}
