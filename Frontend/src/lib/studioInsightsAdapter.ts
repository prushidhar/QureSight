/**
 * Shared adapter mapping module-specific biomarker inputs + live backend telemetry
 * into the uniform StudioDiagnosticInsightsProps shape used across all 7 clinical studios.
 */
import {
  CLINICAL_RANGE_MAP,
  type ClinicalModuleKey,
  type ClinicalRangeRule,
} from "@/lib/clinicalValidation";
import type { OnePageFeatureDriver } from "@/lib/pdfReportGenerator";
import type {
  StudioDiagnosticInsightsProps,
  StudioFactorItem,
} from "@/components/predict/StudioDiagnosticInsights";

type PhysiologicalBounds = [number, number];

/**
 * Physiological target intervals used to distinguish Within Normal (protective)
 * from Outside Normal (risk_elevating) drivers across all non-biopsy studios.
 */
const PHYSIOLOGICAL_TARGETS: Record<string, PhysiologicalBounds> = {
  // Heart Tabular
  age: [18, 65],
  sex: [0, 1],
  cp: [0, 1],
  trestbps: [90, 130],
  chol: [120, 200],
  fbs: [0, 0],
  restecg: [0, 0],
  thalach: [100, 190],
  exang: [0, 0],
  oldpeak: [0, 1.5],
  slope: [1, 2],
  ca: [0, 0],
  thal: [1, 2],

  // Liver ILPD
  Age: [18, 65],
  Gender: [0, 1],
  Total_Bilirubin: [0.2, 1.2],
  Direct_Bilirubin: [0.0, 0.3],
  Alkaline_Phosphotase: [44, 147],
  Alamine_Aminotransferase: [7, 56],
  Aspartate_Aminotransferase: [10, 40],
  Total_Protiens: [6.0, 8.3],
  Albumin: [3.4, 5.4],
  Albumin_and_Globulin_Ratio: [1.0, 2.2],

  // Hepatitis C
  ALB: [35, 50],
  ALP: [35, 120],
  ALT: [7, 55],
  AST: [8, 48],
  BIL: [3, 21],
  CHE: [5, 12],
  CHOL: [3.5, 5.2],
  CREA: [53, 106],
  GGT: [8, 61],
  PROT: [60, 83],

  // Neurological
  eeg_alpha_beta_ratio: [1.5, 3.5],
  eeg_theta_power: [10, 45],
  motor_tremor_hz: [0.0, 2.5],
  reaction_time_ms: [180, 300],
  speech_jitter_pct: [0.05, 1.0],
  speech_shimmer_db: [0.02, 0.35],
  cognitive_mmse: [24, 30],

  // Cardiomegaly CXR
  measured_ctr: [0.38, 0.495],

  // Chronic Kidney Disease
  blood_pressure: [90, 120],
  specific_gravity: [1.015, 1.025],
  albumin: [0, 0],
  blood_glucose_random: [70, 140],
  blood_urea: [15, 40],
  serum_creatinine: [0.6, 1.3],
  hemoglobin: [12.0, 17.5],
};

function safeNum(val: unknown, fallback = 0): number {
  const n = typeof val === "number" ? val : Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function clampProb(val: unknown, fallback = 0.5): number {
  const n = safeNum(val, fallback);
  return Math.max(0, Math.min(1, n));
}

function formatMeasured(value: number, rule: ClinicalRangeRule): string {
  const isInt =
    rule.integerOnly || (Math.abs(value - Math.round(value)) < 1e-6 && rule.max >= 20);
  const formatted = isInt ? `${Math.round(value)}` : value.toFixed(rule.max <= 5 ? 2 : 1);
  return rule.unit && !["code", "flag", "ratio", "score", "scale"].includes(rule.unit)
    ? `${formatted} ${rule.unit}`
    : formatted;
}

export function toConfidencePct(prob: number): number {
  const safeProb = Math.max(0, Math.min(1, safeNum(prob, 0.5)));
  const calibratedClassProb = Math.max(safeProb, 1 - safeProb) * 100;
  return Number(Math.max(50.0, Math.min(99.9, calibratedClassProb)).toFixed(1));
}

const AXIS_BIOMARKER_GROUPS: { pattern: RegExp; keys: string[] }[] = [
  // Heart Tabular
  { pattern: /exercise|stress/i, keys: ["thalach", "oldpeak", "exang"] },
  { pattern: /coronary|anatomy|angina/i, keys: ["ca", "cp", "slope", "thal"] },
  { pattern: /baseline|vitals/i, keys: ["trestbps", "chol", "age"] },
  { pattern: /conduction|glycemic/i, keys: ["restecg", "fbs"] },

  // Liver ILPD
  { pattern: /transaminase|injury|bilirubin/i, keys: ["Alamine_Aminotransferase", "Aspartate_Aminotransferase", "Total_Bilirubin", "Direct_Bilirubin", "Alkaline_Phosphotase"] },
  { pattern: /protein|synthesis/i, keys: ["Albumin", "Total_Protiens", "Albumin_and_Globulin_Ratio"] },

  // Hepatitis C
  { pattern: /enzymatic|ast|alt|ggt/i, keys: ["AST", "ALT", "GGT"] },
  { pattern: /synthetic|alb|che/i, keys: ["ALB", "CHE"] },
  { pattern: /clearance|crea|alp|bil/i, keys: ["CREA", "ALP", "BIL"] },
  { pattern: /immune|prot/i, keys: ["PROT", "Age", "CHOL"] },

  // Neurological
  { pattern: /eeg|spectral/i, keys: ["eeg_alpha_beta_ratio", "eeg_theta_power"] },
  { pattern: /motor|tremor/i, keys: ["motor_tremor_hz"] },
  { pattern: /speech|acoustic|jitter|shimmer/i, keys: ["speech_jitter_pct", "speech_shimmer_db"] },
  { pattern: /psychomotor|cognitive|mmse|reserve/i, keys: ["reaction_time_ms", "cognitive_mmse"] },
];

function isFieldAbnormal(key: string, values: Record<string, any>, fallbackRanges?: Record<string, ClinicalRangeRule>): boolean | null {
  let raw = values[key];
  const rule = fallbackRanges?.[key];
  if (raw === undefined && rule?.aliases) {
    for (const alias of rule.aliases) {
      if (values[alias] !== undefined) {
        raw = values[alias];
        break;
      }
    }
  }
  if (raw === undefined || raw === null || raw === "") return null;
  const val = Number(raw);
  if (!Number.isFinite(val)) return null;
  const bounds = PHYSIOLOGICAL_TARGETS[key] ?? (rule ? [rule.min, rule.max] : null);
  if (!bounds) return null;
  return val < bounds[0] - 1e-6 || val > bounds[1] + 1e-6;
}

function resolveAxisDirection(
  moduleKey: ClinicalModuleKey,
  axisLabel: string,
  values: Record<string, any>,
  fallbackProb: number
): "risk_elevating" | "protective" {
  const rules = CLINICAL_RANGE_MAP[moduleKey];
  for (const group of AXIS_BIOMARKER_GROUPS) {
    if (group.pattern.test(axisLabel)) {
      const checks = group.keys
        .map((k) => isFieldAbnormal(k, values, rules))
        .filter((res): res is boolean => res !== null);
      if (checks.length > 0) {
        return checks.some(Boolean) ? "risk_elevating" : "protective";
      }
    }
  }
  return fallbackProb >= 0.5 ? "risk_elevating" : "protective";
}

function classifyConsensus(cProb: number, qProb: number, explicit?: string): "Concordant" | "Discordant" {
  if (explicit && explicit.toLowerCase().includes("discord")) return "Discordant";
  if (explicit && explicit.toLowerCase().includes("concord")) return "Concordant";
  return (cProb >= 0.5) === (qProb >= 0.5) ? "Concordant" : "Discordant";
}

function computeRiskTierFromScore(riskScore: number, explicitTier?: string): string {
  if (explicitTier && explicitTier.trim()) return explicitTier;
  if (riskScore >= 70) return "CRITICAL RISK";
  if (riskScore >= 50) return "ELEVATED RISK";
  if (riskScore >= 25) return "MODERATE RISK";
  return "LOW RISK";
}

/**
 * Computes physiological deviation drivers directly from current patient biomarker values
 * vs clinical range rules, guaranteeing exact direction polarity and measured references.
 */
function buildBiomarkerDrivers(
  moduleKey: ClinicalModuleKey,
  values: Record<string, any>,
  modelWeights?: Record<string, number>,
  limit = 6
): OnePageFeatureDriver[] {
  const rules = CLINICAL_RANGE_MAP[moduleKey];
  const scored: {
    driver: OnePageFeatureDriver;
    sortWeight: number;
  }[] = [];

  for (const [key, rule] of Object.entries(rules)) {
    if (key === "sex" || key === "Gender") continue;

    let raw = values[key];
    if (raw === undefined && rule.aliases) {
      for (const alias of rule.aliases) {
        if (values[alias] !== undefined) {
          raw = values[alias];
          break;
        }
      }
    }
    if (raw === undefined || raw === null || raw === "") continue;
    const val = Number(raw);
    if (!Number.isFinite(val)) continue;

    const bounds = PHYSIOLOGICAL_TARGETS[key] ?? [rule.min, rule.max];
    const [low, high] = bounds;
    const span = Math.max(high - low, Math.abs(high) * 0.25, rule.max - rule.min || 1, 1e-3);

    const isAbnormal = val < low - 1e-6 || val > high + 1e-6;
    const distFromNormal = isAbnormal
      ? Math.max(low - val, val - high) / span
      : Math.max(0.05, 1 - Math.abs(val - (low + high) / 2) / Math.max(span / 2, 1e-3));

    const explicitW = modelWeights
      ? Math.abs(safeNum(modelWeights[key] ?? modelWeights[key.toLowerCase()], 0))
      : 0;
    const rawPct = Math.min(98.0, Math.max(4.5, (explicitW > 0 ? explicitW * 100 : 0) * 0.55 + distFromNormal * (isAbnormal ? 34 : 18)));

    const measuredValue = formatMeasured(val, rule);
    scored.push({
      sortWeight: (isAbnormal ? 100 : 0) + rawPct,
      driver: {
        featureName: rule.label,
        measuredValue,
        normalReference: rule.normalReference,
        impactPercentage: Number(rawPct.toFixed(1)),
        direction: isAbnormal ? "risk_elevating" : "protective",
        statusLabel: isAbnormal ? "Outside Normal" : "Within Normal",
      },
    });
  }

  return scored
    .sort((a, b) => b.sortWeight - a.sortWeight)
    .slice(0, limit)
    .map((item) => item.driver);
}

function driversToFactors(drivers: OnePageFeatureDriver[], max = 3): StudioFactorItem[] {
  return drivers.slice(0, max).map((d) => ({
    label: d.featureName,
    measuredValue: d.measuredValue,
    normalReference: d.normalReference,
    impactPercentage: d.impactPercentage,
    direction: d.direction === "risk_elevating" ? "risk_elevating" : "protective",
    statusLabel: d.statusLabel,
  }));
}

export interface StudioAdapterInput {
  moduleKey: ClinicalModuleKey;
  patientName: string;
  patientId: string;
  patientAge: number | string;
  patientGender: string;
  values: Record<string, any>;
  telemetry: Record<string, any>;
}

/**
 * Converts raw studio inputs + backend telemetry into normalized props for
 * <StudioDiagnosticInsights /> across every screening domain.
 */
export function buildStudioInsightsProps(
  input: StudioAdapterInput
): StudioDiagnosticInsightsProps {
  const { moduleKey, patientName, patientId, patientAge, patientGender, values, telemetry } = input;
  const fallbackId = `QS-${moduleKey.slice(0, 3).toUpperCase()}-STUDY`;
  const patient = {
    patientName: patientName?.trim() || "Clinical Intake Patient",
    patientId: patientId?.trim() || fallbackId,
    patientAge,
    patientGender: patientGender || "Unspecified",
  };

  if (moduleKey === "heart-tabular") {
    const cRes = telemetry.classical_results ?? {};
    const qRes = telemetry.quantum_results ?? {};
    const cProb = clampProb(cRes.probability ?? telemetry.classical_probability, 0.25);
    const qProb = clampProb(qRes.probability ?? telemetry.quantum_probability, 0.25);
    const overallProb = clampProb(
      telemetry.calibrated_cad_probability ?? telemetry.heart_disease_probability ?? (cProb * 0.45 + qProb * 0.55),
      0.25
    );
    const overallRisk = Number(
      safeNum(telemetry.risk_stratification?.risk_score, overallProb * 100).toFixed(1)
    );
    const importances: Record<string, number> = cRes.feature_importances ?? {};
    const drivers = buildBiomarkerDrivers("heart-tabular", values, importances, 6);

    const qGradRaw: any[] = Array.isArray(qRes.qml_sensitivity_analysis) ? qRes.qml_sensitivity_analysis : [];
    const qFactors: StudioFactorItem[] =
      qGradRaw.length > 0
        ? qGradRaw.slice(0, 3).map((g, i): StudioFactorItem => {
            const label = String(g.component ?? `Qubit q[${i}] Axis`).replace(/^PC\d+:\s*/, "");
            const gradPct = Math.min(68.0, Math.max(7.5, Math.abs(safeNum(g.sensitivity_gradient, 0.15)) * 125));
            return {
              label,
              impactPercentage: Number(gradPct.toFixed(1)),
              direction: resolveAxisDirection("heart-tabular", String(g.component ?? label), values, qProb),
              statusLabel: g.qubit_wire || `q[${i}]`,
            };
          })
        : driversToFactors(drivers, 3);

    return {
      moduleTitle: "Cardiovascular Vitals & Hemodynamics (CAD)",
      cohortName: "UCI Cleveland Cardiology Cohort (13 Hemodynamic Features)",
      patient,
      overallPrediction: telemetry.prediction_label || (overallProb >= 0.5 ? "Significant CAD Risk" : "No Significant CAD Detected"),
      riskScore: overallRisk,
      riskTier: computeRiskTierFromScore(overallRisk, telemetry.risk_stratification?.risk_tier),
      confidencePercentage: toConfidencePct(overallProb),
      consensusStatus: classifyConsensus(cProb, qProb, telemetry.router_decision?.consensus_status),
      classicalEngine: {
        modelName: cRes.model || "Random Forest + L2 Logistic Regression",
        prediction: cRes.prediction || (cProb >= 0.5 ? "CAD Risk" : "No CAD"),
        riskScore: Number((cProb * 100).toFixed(1)),
        confidencePct: toConfidencePct(cProb),
        latencyMs: Number(safeNum(cRes.latency_ms, 8.4).toFixed(1)),
        keyFactors: driversToFactors(drivers, 3),
        footerLabel: "RF + L2 Logistic Ensemble",
      },
      quantumEngine: {
        modelName: `Quantum Model (${qRes.qubits ?? 4}-Qubit VQC)`,
        prediction: qRes.prediction || (qProb >= 0.5 ? "CAD Risk" : "No CAD"),
        riskScore: Number((qProb * 100).toFixed(1)),
        confidencePct: toConfidencePct(qProb),
        latencyMs: Number(safeNum(qRes.latency_ms, 28.5).toFixed(1)),
        keyFactors: qFactors,
        footerLabel: `${qRes.qubits ?? 4}-Qubit PennyLane VQC`,
      },
      clinicalMetrics: [
        ...(telemetry.duke_treadmill_score
          ? [{ label: "Duke Treadmill Score", value: `${telemetry.duke_treadmill_score.score} (${telemetry.duke_treadmill_score.risk_category?.split("(")[0]?.trim() || "Evaluated"})` }]
          : []),
        ...(telemetry.framingham_cardiac_risk
          ? [{ label: "Framingham Risk", value: telemetry.framingham_cardiac_risk.risk_tier }]
          : []),
        { label: "Consensus Engine", value: telemetry.primary_model_used || telemetry.router_decision?.selected_engine || "Hybrid Consensus" },
      ],
      topContributingFeatures: drivers,
      clinicalAction:
        telemetry.risk_stratification?.clinical_recommendation ||
        (overallProb >= 0.5
          ? "Recommend cardiology consultation, 12-lead stress ECG, and CT coronary angiography as clinically indicated."
          : "Hemodynamic parameters are within low-risk limits. Continue annual cardiovascular risk screening."),
      biomarkers: values,
    };
  }

  if (moduleKey === "liver-ilpd") {
    const cProb = clampProb(
      telemetry.classical_probability ?? telemetry.router_telemetry?.telemetry?.classical?.probability,
      0.45
    );
    const qProb = clampProb(
      telemetry.quantum_probability ?? telemetry.router_telemetry?.telemetry?.quantum?.probability,
      0.45
    );
    const overallProb = clampProb(telemetry.liver_disease_probability ?? (cProb * 0.5 + qProb * 0.5), 0.45);
    const overallRisk = Number((overallProb * 100).toFixed(1));
    const drivers = buildBiomarkerDrivers("liver-ilpd", values, undefined, 6);

    const latentRaw: any[] = Array.isArray(telemetry.latent_gradients) ? telemetry.latent_gradients : [];
    const qFactors: StudioFactorItem[] =
      latentRaw.length > 0
        ? [
            ...latentRaw.slice(0, 2).map((g, i): StudioFactorItem => {
              const rawAxis = String(g.latent_axis ?? `Qubit q[${i}]`);
              return {
                label: rawAxis.replace(/^PC\d+:\s*/, ""),
                impactPercentage: Number(
                  Math.min(68, Math.max(8, Math.abs(safeNum(g.sensitivity ?? g.gradient_magnitude, 0.12)) * 160)).toFixed(1)
                ),
                direction: resolveAxisDirection("liver-ilpd", rawAxis, values, qProb),
              };
            }),
            ...driversToFactors(drivers.slice(0, 1), 1),
          ].slice(0, 3)
        : driversToFactors(drivers, 3);

    return {
      moduleTitle: "Hepatic Function & ILPD Screening",
      cohortName: "Indian Liver Patient Dataset (ILPD 10 Biomarkers)",
      patient,
      overallPrediction:
        telemetry.diagnosis ||
        (overallProb >= 0.5 ? "Hepatic Dysfunction Indicated" : "Normal Liver Biomarkers"),
      riskScore: overallRisk,
      riskTier: computeRiskTierFromScore(overallRisk, telemetry.risk_tier),
      confidencePercentage: toConfidencePct(overallProb),
      consensusStatus: classifyConsensus(cProb, qProb, telemetry.router_telemetry?.consensus_status),
      classicalEngine: {
        modelName: "Classical Baseline (XGBoost / LR)",
        prediction: cProb >= 0.5 ? "Hepatic Risk" : "Normal Hepatic",
        riskScore: Number((cProb * 100).toFixed(1)),
        confidencePct: toConfidencePct(cProb),
        latencyMs: Number(safeNum(telemetry.latency?.classical_ms, 1.5).toFixed(1)),
        keyFactors: driversToFactors(drivers, 3),
        footerLabel: "Tabular Hepatic Classifier",
      },
      quantumEngine: {
        modelName: "Quantum Model (2-Qubit Minimal VQC)",
        prediction: qProb >= 0.5 ? "Hepatic Risk" : "Normal Hepatic",
        riskScore: Number((qProb * 100).toFixed(1)),
        confidencePct: toConfidencePct(qProb),
        latencyMs: Number(safeNum(telemetry.latency?.quantum_ms, 8.2).toFixed(1)),
        keyFactors: qFactors,
        footerLabel: "2-Qubit NISQ VQC",
      },
      clinicalMetrics: [
        ...(telemetry.de_ritis_clinical_marker
          ? [{ label: "De Ritis Ratio (AST/ALT)", value: `${telemetry.de_ritis_clinical_marker.ratio} (${telemetry.de_ritis_clinical_marker.cholestatic_status || telemetry.de_ritis_clinical_marker.interpretation})` }]
          : []),
        { label: "Total / Direct Bilirubin", value: `${values.Total_Bilirubin ?? "-"} / ${values.Direct_Bilirubin ?? "-"} mg/dL` },
      ],
      topContributingFeatures: drivers,
      clinicalAction:
        telemetry.clinical_recommendation ||
        (overallProb >= 0.5
          ? "Comprehensive hepatic panel, viral serology, and abdominal ultrasound recommended."
          : "Hepatic enzymes remain within baseline threshold; continue routine metabolic monitoring."),
      biomarkers: values,
    };
  }

  if (moduleKey === "hepatitis-c") {
    const cRes = telemetry.classical_results ?? {};
    const qRes = telemetry.quantum_results ?? {};
    const cProb = clampProb(cRes.probability ?? telemetry.classical_probability, 0.2);
    const qProb = clampProb(qRes.probability ?? telemetry.quantum_probability, 0.15);
    const overallProb = clampProb(
      telemetry.router_decision?.final_calibrated_probability ?? (cProb * 0.45 + qProb * 0.55),
      0.2
    );
    const overallRisk = Number((overallProb * 100).toFixed(1));
    const drivers = buildBiomarkerDrivers("hepatitis-c", values, cRes.feature_contributions, 6);

    const qGradRaw: any[] = Array.isArray(qRes.qml_sensitivity_analysis) ? qRes.qml_sensitivity_analysis : [];
    const qFactors: StudioFactorItem[] =
      qGradRaw.length > 0
        ? qGradRaw.slice(0, 3).map((g, i): StudioFactorItem => {
            const rawLabel = String(g.component ?? `Qubit q[${i}]`);
            return {
              label: rawLabel,
              impactPercentage: Number(
                Math.min(68, Math.max(8, Math.abs(safeNum(g.sensitivity_gradient, 0.15)) * 125)).toFixed(1)
              ),
              direction: resolveAxisDirection("hepatitis-c", rawLabel, values, qProb),
            };
          })
        : driversToFactors(drivers, 3);

    return {
      moduleTitle: "Hepatitis C & Serum Fibrosis Screening",
      cohortName: "UCI Hepatitis C Virus (HCV) 12-Biomarker Cohort",
      patient,
      overallPrediction:
        telemetry.router_decision?.final_label ||
        telemetry.prediction_label ||
        (overallProb >= 0.5 ? "Active Hepatitis / Fibrosis Suspected" : "Normal Liver Panel"),
      riskScore: overallRisk,
      riskTier: computeRiskTierFromScore(overallRisk, telemetry.clinical_summary?.risk_tier),
      confidencePercentage: toConfidencePct(overallProb),
      consensusStatus: classifyConsensus(cProb, qProb, telemetry.router_decision?.consensus_status),
      classicalEngine: {
        modelName: cRes.model || "Classical Liver Ensemble (XGBoost/LR)",
        prediction: cRes.prediction || (cProb >= 0.5 ? "Fibrosis Risk" : "Normal Panel"),
        riskScore: Number((cProb * 100).toFixed(1)),
        confidencePct: toConfidencePct(cProb),
        latencyMs: Number(Math.max(0.5, safeNum(cRes.latency_ms, 1.2)).toFixed(1)),
        keyFactors: driversToFactors(drivers, 3),
        footerLabel: "Classical Liver Ensemble",
      },
      quantumEngine: {
        modelName: `Quantum Model (${qRes.qubits ?? 4}-Qubit Ring VQC)`,
        prediction: qRes.prediction || (qProb >= 0.5 ? "Fibrosis Risk" : "Normal Panel"),
        riskScore: Number((qProb * 100).toFixed(1)),
        confidencePct: toConfidencePct(qProb),
        latencyMs: Number(safeNum(qRes.latency_ms ?? telemetry.execution_time_ms, 27.0).toFixed(1)),
        keyFactors: qFactors,
        footerLabel: "4-Qubit Ring-CNOT VQC",
      },
      clinicalMetrics: [
        ...(telemetry.apri_clinical_index
          ? [{ label: "APRI Fibrosis Score", value: `${telemetry.apri_clinical_index.score} (${telemetry.apri_clinical_index.interpretation})` }]
          : []),
        ...(telemetry.fib4_fibrosis_index
          ? [{ label: "FIB-4 Index", value: `${telemetry.fib4_fibrosis_index.score} (${telemetry.fib4_fibrosis_index.interpretation})` }]
          : []),
      ],
      topContributingFeatures: drivers,
      clinicalAction:
        telemetry.clinical_summary?.recommended_action ||
        telemetry.clinical_recommendation ||
        (overallProb >= 0.5
          ? "Order HCV RNA quantitative PCR, transient elastography (FibroScan), and hepatology review."
          : "Serum liver enzymes and synthetic function remain balanced; continue routine periodic screening."),
      biomarkers: { ...values, Sex: patientGender },
    };
  }

  if (moduleKey === "neurological") {
    const cProb = clampProb(telemetry.classical_probability, 0.2);
    const qProb = clampProb(telemetry.quantum_probability, 0.15);
    const overallProb = clampProb(
      telemetry.consensus_probability ??
        telemetry.neurological_risk_probability ??
        (telemetry.risk_score != null ? Number(telemetry.risk_score) / 100 : (cProb + qProb) / 2),
      0.2
    );
    const overallRisk = Number(safeNum(telemetry.risk_score, overallProb * 100).toFixed(1));
    const drivers = buildBiomarkerDrivers("neurological", values, undefined, 6);

    const sensRaw: any[] = Array.isArray(telemetry.sensitivities) ? telemetry.sensitivities : [];
    const qFactors: StudioFactorItem[] =
      sensRaw.length > 0
        ? sensRaw.slice(0, 3).map((s, i): StudioFactorItem => {
            const rawAxis = String(s.component ?? s.marker ?? `Qubit q[${i}]`);
            return {
              label: rawAxis.replace(/^PC\d+:\s*/, ""),
              impactPercentage: Number(
                Math.min(68, Math.max(8, Math.abs(safeNum(s.sensitivity_gradient, 0.16)) * 125)).toFixed(1)
              ),
              direction: resolveAxisDirection("neurological", rawAxis, values, qProb),
            };
          })
        : driversToFactors(drivers, 3);

    return {
      moduleTitle: "Neuro-Cognitive & EEG Spectral Screening",
      cohortName: "EEG Spectral Rhythms, Motor Tremor & MMSE Cohort",
      patient,
      overallPrediction:
        telemetry.diagnosis ||
        (overallProb >= 0.5 ? "Elevated Neurodegenerative Risk Profile" : "Low Risk / Physiological Baseline"),
      riskScore: overallRisk,
      riskTier: computeRiskTierFromScore(overallRisk, telemetry.risk_tier),
      confidencePercentage: toConfidencePct(overallProb),
      consensusStatus: classifyConsensus(cProb, qProb),
      classicalEngine: {
        modelName: "Classical Baseline (Logistic / RF)",
        prediction: cProb >= 0.5 ? "Cognitive / Motor Risk" : "Normal Baseline",
        riskScore: Number((cProb * 100).toFixed(1)),
        confidencePct: toConfidencePct(cProb),
        latencyMs: Number(Math.max(0.4, safeNum(telemetry.latency?.classical_ms, 0.8)).toFixed(1)),
        keyFactors: driversToFactors(drivers, 3),
        footerLabel: "Classical Neuro Baseline",
      },
      quantumEngine: {
        modelName: "Quantum Model (4-Qubit RY VQC)",
        prediction: qProb >= 0.5 ? "Cognitive / Motor Risk" : "Normal Baseline",
        riskScore: Number((qProb * 100).toFixed(1)),
        confidencePct: toConfidencePct(qProb),
        latencyMs: Number(safeNum(telemetry.latency?.quantum_ms, 24.5).toFixed(1)),
        keyFactors: qFactors,
        footerLabel: "4-Qubit PennyLane RY VQC",
      },
      clinicalMetrics: [
        ...(telemetry.cognitive_mmse_staging
          ? [{ label: "MMSE Staging", value: `${telemetry.cognitive_mmse_staging.score}/30 (${telemetry.cognitive_mmse_staging.stage})` }]
          : []),
        ...(telemetry.mds_updrs_tremor
          ? [{ label: "MDS-UPDRS Tremor", value: telemetry.mds_updrs_tremor.clinical_classification }]
          : []),
        ...(telemetry.eeg_spectral_analysis
          ? [{ label: "EEG Spectral Profile", value: telemetry.eeg_spectral_analysis.spectral_status }]
          : []),
      ],
      topContributingFeatures: drivers,
      clinicalAction:
        telemetry.clinical_recommendation ||
        (overallProb >= 0.5
          ? "Recommend neurology referral, 32-channel resting EEG, and standardized MoCA cognitive battery."
          : "Cognitive reserve, EEG alpha/beta ratio, and motor tremor index are within baseline limits."),
      biomarkers: values,
    };
  }

  if (moduleKey === "cardiomegaly-cxr") {
    const cProb = clampProb(telemetry.classical_probability, 0.45);
    const qProb = clampProb(telemetry.quantum_probability, 0.45);
    const overallProb = clampProb(telemetry.cardiomegaly_probability ?? (cProb * 0.45 + qProb * 0.55), 0.45);
    const overallRisk = Number((overallProb * 100).toFixed(1));
    const ctrVal = safeNum(telemetry.cardiothoracic_ratio?.measured_ctr ?? values.measured_ctr, 0.5);
    const isAbnormalCtr = ctrVal >= 0.50;

    const drivers: OnePageFeatureDriver[] = [
      {
        featureName: "Cardiothoracic Ratio (CTR)",
        measuredValue: ctrVal.toFixed(2),
        normalReference: "0.42 - 0.49 (normal < 0.50)",
        impactPercentage: Number(Math.min(95, Math.max(15, Math.abs(ctrVal - 0.48) * 320)).toFixed(1)),
        direction: isAbnormalCtr ? "risk_elevating" : "protective",
        statusLabel: isAbnormalCtr ? "Enlarged Cardiac Silhouette" : "Normal Thoracic Span",
      },
      ...(Array.isArray(telemetry.quantum_gradients)
        ? telemetry.quantum_gradients.slice(0, 4).map((g: any, idx: number) => ({
            featureName: String(g.latent_feature || `DenseNet Latent PC_${idx + 1}`).replace(/_/g, " "),
            measuredValue: `θ=${safeNum(g.angle_rad, 1.5).toFixed(2)} rad`,
            normalReference: "DenseNet-121 Manifold",
            impactPercentage: Number(Math.min(85, Math.max(8, Math.abs(safeNum(g.gradient_shift, 0.015)) * 1200)).toFixed(1)),
            direction: (isAbnormalCtr || idx === 0 && overallProb >= 0.5 ? "risk_elevating" : "protective") as
              | "risk_elevating"
              | "protective",
            statusLabel: `Wire q[${g.wire ?? idx}]`,
          }))
        : []),
    ];

    const cTelemetry = telemetry.router_telemetry?.telemetry?.classical ?? {};
    const qTelemetry = telemetry.router_telemetry?.telemetry?.quantum ?? {};

    return {
      moduleTitle: "Cardiomegaly Chest Radiography (CXR)",
      cohortName: "CheXpert Frontal Radiographs (DenseNet-121 + 6-Qubit VQC)",
      patient,
      overallPrediction:
        telemetry.diagnosis || (overallProb >= 0.5 ? "Cardiomegaly Detected" : "Normal Cardiac Silhouette"),
      riskScore: overallRisk,
      riskTier: computeRiskTierFromScore(overallRisk, telemetry.cardiothoracic_ratio?.status),
      confidencePercentage: toConfidencePct(overallProb),
      consensusStatus: classifyConsensus(cProb, qProb, telemetry.router_telemetry?.consensus_status),
      classicalEngine: {
        modelName: "Classical Transfer Head (1,025 params)",
        prediction: cProb >= 0.5 ? "Cardiomegaly" : "Normal CXR",
        riskScore: Number((cProb * 100).toFixed(1)),
        confidencePct: toConfidencePct(cProb),
        latencyMs: Number(safeNum(telemetry.latency?.classical_ms ?? cTelemetry.latency_ms, 2.4).toFixed(1)),
        keyFactors: driversToFactors(drivers, 3),
        footerLabel: "DenseNet-121 Linear Head",
      },
      quantumEngine: {
        modelName: "Quantum Transfer VQC (6 Qubits · 36 params)",
        prediction: qProb >= 0.5 ? "Cardiomegaly" : "Normal CXR",
        riskScore: Number((qProb * 100).toFixed(1)),
        confidencePct: toConfidencePct(qProb),
        latencyMs: Number(safeNum(telemetry.latency?.quantum_ms ?? qTelemetry.latency_ms, 6.5).toFixed(1)),
        keyFactors: driversToFactors(drivers.slice(1).length > 0 ? drivers.slice(1) : drivers, 3),
        footerLabel: "6-Qubit Transfer VQC",
      },
      clinicalMetrics: [
        { label: "Measured CTR", value: `${ctrVal.toFixed(2)} (${telemetry.cardiothoracic_ratio?.status || "Threshold 0.50"})` },
        ...(telemetry.transfer_learning_telemetry
          ? [{ label: "Quantum vs Classical AUROC", value: `${telemetry.transfer_learning_telemetry.quantum_auroc} vs ${telemetry.transfer_learning_telemetry.classical_auroc}` }]
          : []),
      ],
      topContributingFeatures: drivers,
      clinicalAction:
        telemetry.clinical_recommendation ||
        (overallProb >= 0.5
          ? "Order transthoracic echocardiogram (LVEF evaluation) and clinical cardiology review."
          : "Cardiothoracic ratio within normal limits (< 0.50). Routine chest imaging surveillance."),
      biomarkers: { measured_ctr: ctrVal, patient_age: Number(patientAge) || 62 },
    };
  }

  // Fallback / Chronic Kidney Disease (used for AI plain-language synthesis card on CKD page)
  const cRes = telemetry.classical_results ?? {};
  const qRes = telemetry.quantum_results ?? {};
  const cProb = clampProb(cRes.probability, 0.15);
  const qProb = clampProb(qRes.probability, 0.1);
  const overallRisk = Number(safeNum(telemetry.risk_score, qProb * 100).toFixed(1));
  const ckdDrivers = buildBiomarkerDrivers("chronic-kidney", values, undefined, 6);

  return {
    moduleTitle: "Chronic Kidney Disease (CKD) Studio",
    cohortName: "UCI Renal Biomarkers · KDIGO 2024 Staging",
    patient,
    overallPrediction: telemetry.prediction_label || (overallRisk >= 50 ? "CKD Indicated" : "Normal Kidney Function"),
    riskScore: overallRisk,
    riskTier: telemetry.risk_category || computeRiskTierFromScore(overallRisk),
    confidencePercentage: toConfidencePct(overallRisk / 100),
    consensusStatus: classifyConsensus(cProb, qProb, telemetry.consensus_status),
    classicalEngine: {
      modelName: cRes.model || "L2 Logistic Regression",
      prediction: cRes.prediction || (cProb >= 0.5 ? "CKD" : "Non-CKD"),
      riskScore: Number((cProb * 100).toFixed(1)),
      confidencePct: toConfidencePct(cProb),
      latencyMs: Number(Math.max(0.5, safeNum(cRes.latency_ms, 1.2)).toFixed(1)),
      keyFactors: driversToFactors(ckdDrivers, 3),
    },
    quantumEngine: {
      modelName: qRes.model || "4-Qubit VQC (PennyLane)",
      prediction: qRes.prediction || (qProb >= 0.5 ? "CKD" : "Non-CKD"),
      riskScore: Number((qProb * 100).toFixed(1)),
      confidencePct: toConfidencePct(qProb),
      latencyMs: Number(safeNum(qRes.latency_ms, 18.0).toFixed(1)),
      keyFactors: driversToFactors(ckdDrivers, 3),
    },
    clinicalMetrics: [
      ...(telemetry.egfr_value ? [{ label: "eGFR (CKD-EPI 2021)", value: `${telemetry.egfr_value} mL/min/1.73m²` }] : []),
      ...(telemetry.kdigo_stage ? [{ label: "KDIGO Staging", value: `${telemetry.kdigo_stage} • ${telemetry.proteinuria_tier || "A1"}` }] : []),
    ],
    topContributingFeatures: ckdDrivers,
    clinicalAction: telemetry.clinical_action || "Continue standard renal function monitoring.",
    biomarkers: values,
  };
}
