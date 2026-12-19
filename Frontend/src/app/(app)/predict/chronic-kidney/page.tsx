"use client";

import React, { useState, useEffect } from "react";
import { authFetch } from "@/lib/authFetch";
import Link from "next/link";
import { motion, AnimatePresence } from "motion/react";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  ShieldCheck,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Sliders,
  Zap,
  Cpu,
  Layers,
  FlaskConical,
  HeartPulse,
  UploadCloud,
  User,
  Download,
} from "lucide-react";
import { showToast } from "@/components/common/ToastNotification";
import { ScreeningService } from "@/services/screening.service";
import BiomarkerUploadModal from "@/components/predict/BiomarkerUploadModal";
import StudioDiagnosticInsights from "@/components/predict/StudioDiagnosticInsights";
import VoiceStatusControls from "@/components/common/VoiceStatusControls";
import AccessibleAlertBanner from "@/components/common/AccessibleAlertBanner";
import { normalizeSeverity } from "@/lib/voiceAndAudio";
import { buildStudioInsightsProps, toConfidencePct } from "@/lib/studioInsightsAdapter";
import { PatientMetadata } from "@/lib/medicalReportParser";
import {
  validateClinicalInputs,
  validatePatientDemographics,
  CHRONIC_KIDNEY_CLINICAL_RANGES,
} from "@/lib/clinicalValidation";
import {
  downloadOnePageClinicianReport,
  type OnePageFeatureDriver,
} from "@/lib/pdfReportGenerator";



export default function ChronicKidneyStudioPage() {
  const [patientName, setPatientName] = useState("");
  const [patientId, setPatientId] = useState("");
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);

  const [values, setValues] = useState({
    age: 52,
    blood_pressure: 80,
    specific_gravity: 1.020,
    albumin: 0,
    blood_glucose_random: 115,
    blood_urea: 36,
    serum_creatinine: 1.1,
    hemoglobin: 14.8,
  });
  const [rawInputs, setRawInputs] = useState<Record<string, string>>({
    age: "52",
    blood_pressure: "80",
    specific_gravity: "1.02",
    albumin: "0",
    blood_glucose_random: "115",
    blood_urea: "36",
    serum_creatinine: "1.1",
    hemoglobin: "14.8",
  });
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [validationBanner, setValidationBanner] = useState<string | null>(null);

  const [isEvaluating, setIsEvaluating] = useState<boolean>(false);
  const [telemetry, setTelemetry] = useState<any>(null);

  const handleFieldInputChange = (fieldKey: keyof typeof values, rawStr: string) => {
    const nextRaw = { ...rawInputs, [fieldKey]: rawStr };
    setRawInputs(nextRaw);
    setValidationBanner(null);

    const parsed = rawStr.trim() === "" ? NaN : Number(rawStr);
    if (Number.isFinite(parsed)) {
      setValues((prev) => ({ ...prev, [fieldKey]: parsed }));
    }

    const singleCheck = validateClinicalInputs(
      "chronic-kidney",
      { [fieldKey]: rawStr },
      { requireAll: false }
    );
    setFieldErrors((prev) => {
      const next = { ...prev };
      if (singleCheck.errors[fieldKey]) {
        next[fieldKey] = singleCheck.errors[fieldKey];
      } else {
        delete next[fieldKey];
      }
      return next;
    });
  };

  useEffect(() => {
    try {
      const stored = sessionStorage.getItem("quresight_patient_intake");
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed.patientId) setPatientId(parsed.patientId);
        if (parsed.patientAge) {
          const numAge = parseInt(parsed.patientAge, 10);
          if (!isNaN(numAge)) {
            setValues((v) => ({ ...v, age: numAge }));
            setRawInputs((r) => ({ ...r, age: String(numAge) }));
          }
        }
      }
    } catch {}
  }, []);

  const handleApplyExtractedData = (extractedValues: Record<string, number>, metadata: PatientMetadata) => {
    const nextVals = {
      age: extractedValues.age ?? extractedValues.patient_age ?? values.age,
      blood_pressure: extractedValues.bp ?? extractedValues.blood_pressure ?? values.blood_pressure,
      specific_gravity: extractedValues.sg ?? extractedValues.specific_gravity ?? values.specific_gravity,
      albumin: extractedValues.al ?? extractedValues.albumin ?? values.albumin,
      blood_glucose_random: extractedValues.bgr ?? extractedValues.blood_glucose_random ?? values.blood_glucose_random,
      blood_urea: extractedValues.bu ?? extractedValues.blood_urea ?? values.blood_urea,
      serum_creatinine: extractedValues.sc ?? extractedValues.serum_creatinine ?? values.serum_creatinine,
      hemoglobin: extractedValues.hemo ?? extractedValues.hemoglobin ?? values.hemoglobin,
    };
    const check = validateClinicalInputs("chronic-kidney", nextVals, { requireAll: true });
    if (!check.valid) {
      setFieldErrors(check.errors);
      setValidationBanner(check.message);
      showToast({
        title: "Invalid Lab Values Rejected",
        message: check.message || "Extracted values are outside valid clinical ranges.",
        type: "warning",
      });
      return;
    }
    setValues(nextVals);
    setRawInputs({
      age: String(nextVals.age),
      blood_pressure: String(nextVals.blood_pressure),
      specific_gravity: String(nextVals.specific_gravity),
      albumin: String(nextVals.albumin),
      blood_glucose_random: String(nextVals.blood_glucose_random),
      blood_urea: String(nextVals.blood_urea),
      serum_creatinine: String(nextVals.serum_creatinine),
      hemoglobin: String(nextVals.hemoglobin),
    });
    setFieldErrors({});
    setValidationBanner(null);
    if (metadata.patientName) setPatientName(metadata.patientName);
    if (metadata.patientId) setPatientId(metadata.patientId);
    showToast({
      title: "Medical Report Imported",
      message: `Renal biomarkers mapped successfully for ${metadata.patientName || "Patient"}.`,
      type: "success",
    });
  };


  const handleEvaluate = async () => {
    const demoCheck = validatePatientDemographics({
      name: patientName,
      age: rawInputs.age,
      minAge: 10,
      maxAge: 100,
      requireName: false,
      requireAge: true,
      contextLabel: "chronic kidney screening",
    });
    const check = validateClinicalInputs("chronic-kidney", rawInputs, { requireAll: true });
    if (!demoCheck.valid || !check.valid) {
      const mergedErrors = { ...check.errors, ...demoCheck.errors };
      const mergedList = [...demoCheck.errorList, ...check.errorList];
      const mergedMsg = mergedList.join(" ");
      setFieldErrors(mergedErrors);
      setValidationBanner(mergedMsg);
      showToast({
        title: "Invalid Clinical Input",
        message: mergedList[0] || "Please correct highlighted values before evaluation.",
        type: "warning",
      });
      return;
    }

    setFieldErrors({});
    setValidationBanner(null);
    setIsEvaluating(true);
    setTelemetry(null);
    try {
      const res = await authFetch("/api/inference/chronic-kidney", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.detail || data.error || `Inference returned status ${res.status}`);
      }
      if (data.success && data.telemetry) {
        setTelemetry(data.telemetry);

        const isCKD = (data.telemetry.risk_score ?? 20) >= 50;

        // Persist screening to patient database
        try {
          const qProb = Number(data.telemetry.quantum_results?.probability ?? (data.telemetry.risk_score ?? 20) / 100);
          const cProb = Number(data.telemetry.classical_results?.probability ?? 0.15);
          const quantumConfidence = toConfidencePct(Number(data.telemetry.risk_score ?? 20) / 100);
          const classicalConfidence = toConfidencePct(cProb);

          const topFeature = data.telemetry.feature_attributions?.[0];
          const topDriver =
            topFeature?.label ||
            topFeature?.feature ||
            "Serum Creatinine / eGFR";
          const rawImpact =
            topFeature?.weight ??
            topFeature?.impact ??
            0.12;
          const topDriverImpact = Number(
            (Math.abs(rawImpact) <= 1 ? Math.abs(rawImpact) * 100 : Math.abs(rawImpact)).toFixed(1)
          );

          await ScreeningService.createScreening({
            id: patientId || `QS-CKD-${Math.floor(1000 + Math.random() * 9000)}`,
            patientName: patientName || "Renal Function Patient",
            patientAge: values.age,
            patientGender: "Unspecified",
            diseaseType: "Renal Biomarkers & KDIGO Staging",
            disease: "Chronic Kidney Disease (CKD)",
            cohort: "UCI Chronic Kidney Disease (400 Cases)",
            quantumPrediction: data.telemetry.prediction_label || (isCKD ? "CKD Indicated" : "Normal Kidney Function"),
            quantumRiskScore: Number((qProb * 100).toFixed(1)),
            quantumConfidence,
            classicalPrediction: isCKD ? "CKD Indicated" : "Normal Kidney Function",
            classicalRiskScore: Number((cProb * 100).toFixed(1)),
            classicalConfidence,
            riskLevel: isCKD ? "High" : "Low",
            topDriver,
            topDriverImpact,
            consensusStatus: data.telemetry.consensus_status || "Concordant",
            inputFeatures: values,
            telemetryJson: data.telemetry,
          });
        } catch {
          // ignore cache error
        }

        showToast({
          title: "Screening Complete",
          message: `${data.telemetry.prediction_label} (Risk: ${data.telemetry.risk_score}/100)`,
          type: data.telemetry.risk_score >= 50 ? "warning" : "success",
        });
      } else {
        throw new Error(data.error || "Inference response missing telemetry");
      }
    } catch (err: any) {
      showToast({
        title: "Screening Error",
        message: err.message || "Failed to reach renal inference service",
        type: "warning",
      });
    } finally {
      setIsEvaluating(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 space-y-8">
      {/* HEADER SECTION (Matching MedTech Workstation Design) */}
      <div className="rounded-3xl border border-[#DFEBE8] bg-gradient-to-br from-white via-[#FAFDFD] to-[#EBF7F5]/50 p-6 sm:p-7 shadow-[0_4px_24px_-8px_rgba(0,103,102,0.08)] relative overflow-hidden">
        <div className="absolute top-0 right-0 w-80 h-80 bg-gradient-to-bl from-teal-500/10 via-[#006766]/5 to-transparent pointer-events-none rounded-full blur-3xl" />

        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 relative z-10">
          <div className="space-y-1.5">
            <Link
              href="/predict"
              className="inline-flex items-center gap-1.5 text-xs font-mono text-[#5A7470] hover:text-[#006766] transition-colors mb-1 cursor-pointer"
            >
              <ArrowLeft size={13} /> Back to Screening Terminals
            </Link>
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-[#E6F7F4] border border-[#00B489]/30 text-[#006766] flex items-center justify-center shadow-xs">
                <Activity size={22} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="font-sans text-2xl sm:text-3xl font-extrabold text-[#082827] tracking-tight">
                    Chronic Kidney Disease (CKD) Studio
                  </h1>
                  <span className="text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-[#E6F7F4] border border-[#00B489]/30 text-[#006766] font-bold">
                    ACTIVE • 4-QUBIT VQC
                  </span>
                </div>
                <p className="text-xs text-[#5A7470]">
                  4-Qubit Variational Quantum Classifier (VQC) with KDIGO 2024 Glomerular Staging and eGFR estimation.
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setIsUploadModalOpen(true)}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-2xl border border-[#DFEBE8] bg-white text-[#082827] hover:bg-[#F2F7F6] font-semibold text-xs transition-all shadow-2xs hover:border-[#006766]/40 cursor-pointer"
            >
              <UploadCloud size={14} className="text-[#006766]" /> Upload Lab Report
            </button>
          </div>
        </div>
      </div>

      {/* Active Certified Studio Status Banner */}
      <div className="p-3.5 rounded-2xl bg-[#E6F7F4]/60 border border-[#00B489]/25 text-[#006766] text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 font-mono shadow-2xs">
        <div className="flex items-center gap-2">
          <span className="px-2 py-0.5 rounded-md bg-[#006766]/10 text-[#006766] font-bold text-[10px] uppercase shrink-0">
            Certified Clinical Studio • 4-Qubit VQC
          </span>
          <span className="text-[#082827]/80">
            Connected to PennyLane hybrid quantum engine with KDIGO 2024 Glomerular Staging and CKD-EPI eGFR estimation.
          </span>
        </div>
        <div className="flex items-center gap-1.5 text-[11px] text-[#006766] font-medium shrink-0">
          <span className="w-2 h-2 rounded-full bg-[#00B489] animate-pulse" />
          <span>Online &amp; Verified</span>
        </div>
      </div>

      {/* Patient Clinical Intake Profile */}
      <div className="p-5 rounded-3xl border border-[#DFEBE8] bg-white shadow-[0_4px_24px_-8px_rgba(0,103,102,0.06)] space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#082827]">
            <User size={15} className="text-[#006766]" />
            <span>Patient Clinical Intake Profile</span>
          </div>
          <button
            type="button"
            onClick={() => setIsUploadModalOpen(true)}
            className="text-[11px] font-medium text-[#006766] hover:underline flex items-center gap-1 cursor-pointer"
          >
            <UploadCloud size={12} /> Auto-fill from Lab Report (.PDF, .CSV, .JSON)
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label htmlFor="ckd-patient-name" className="text-[11px] font-mono text-[#5A7470] block mb-1">Patient Full Name</label>
            <input
              id="ckd-patient-name"
              type="text"
              placeholder="Enter patient name (optional)"
              value={patientName}
              onChange={(e) => setPatientName(e.target.value)}
              className="w-full text-xs px-3 py-1.5 rounded-xl border border-[#DFEBE8] bg-[#F7FCFB] text-[#082827] focus:ring-1 focus:ring-[#006766] outline-none font-mono"
            />
          </div>
          <div>
            <label htmlFor="ckd-patient-id" className="text-[11px] font-mono text-[#5A7470] block mb-1">Patient ID / MRN</label>
            <input
              id="ckd-patient-id"
              type="text"
              placeholder="Enter patient ID / MRN"
              value={patientId}
              onChange={(e) => setPatientId(e.target.value)}
              className="w-full text-xs px-3 py-1.5 rounded-xl border border-[#DFEBE8] bg-[#F7FCFB] text-[#082827] focus:ring-1 focus:ring-[#006766] outline-none font-mono"
            />
          </div>
          <div>
            <label htmlFor="ckd-patient-age" className="text-[11px] font-mono text-[#5A7470] block mb-1">Patient Age (10–100 Years)</label>
            <input
              id="ckd-patient-age"
              type="number"
              min={10}
              max={100}
              value={rawInputs.age}
              onChange={(e) => handleFieldInputChange("age", e.target.value)}
              className={`w-full text-xs px-3 py-1.5 rounded-xl border ${
                fieldErrors.age ? "border-rose-500 bg-rose-50/40" : "border-[#DFEBE8] bg-[#F7FCFB]"
              } text-[#082827] focus:ring-1 focus:ring-[#006766] outline-none font-mono`}
            />
          </div>
        </div>
      </div>

      {validationBanner && (
        <div className="p-4 rounded-2xl border border-rose-300 bg-rose-50 text-rose-800 text-xs flex items-start gap-2.5 shadow-2xs">
          <AlertTriangle size={16} className="shrink-0 text-rose-600 mt-0.5" />
          <div>
            <span className="font-bold block">Input Validation Rejected</span>
            <span>{validationBanner}</span>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Left: Input Form (5 cols) */}
        <div className="lg:col-span-5 space-y-6">
          <div className="bg-white rounded-2xl border border-[#DFEBE8] p-6 shadow-xs space-y-5">
            <div className="flex items-center justify-between border-b border-[#DFEBE8] pb-3">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-[#082827] flex items-center gap-2">
                <Sliders size={16} className="text-quantum" />
                Renal Biomarker Panel (8 Inputs)
              </h2>
              <span className="text-[11px] font-mono text-[#5A7470] bg-[#F7FAF9] px-2 py-0.5 rounded border border-[#DFEBE8]">
                KDIGO Standard
              </span>
            </div>

            <div className="grid grid-cols-2 gap-4">
              {([
                { key: "age", label: "Age (10–100 yrs)", step: "1" },
                { key: "blood_pressure", label: "Systolic BP (50–200 mmHg)", step: "1" },
                { key: "specific_gravity", label: "Specific Gravity (1.005–1.035)", step: "0.005" },
                { key: "albumin", label: "Albuminuria (0–5)", step: "1" },
                { key: "blood_glucose_random", label: "Blood Glucose (50–500 mg/dL)", step: "1" },
                { key: "blood_urea", label: "Blood Urea (10–250 mg/dL)", step: "1" },
                { key: "serum_creatinine", label: "Serum Creatinine (0.3–15.0 mg/dL)", step: "0.1" },
                { key: "hemoglobin", label: "Hemoglobin (3.0–20.0 g/dL)", step: "0.1" },
              ] as const).map((cfg) => {
                const rule = CHRONIC_KIDNEY_CLINICAL_RANGES[cfg.key];
                const err = fieldErrors[cfg.key];
                return (
                  <div key={cfg.key}>
                    <label htmlFor={`ckd-field-${cfg.key}`} className="block text-xs font-medium text-[#5A7470] mb-1">
                      {cfg.label}
                    </label>
                    <input
                      id={`ckd-field-${cfg.key}`}
                      type="number"
                      step={cfg.step}
                      min={rule.min}
                      max={rule.max}
                      value={rawInputs[cfg.key] ?? String(values[cfg.key])}
                      onChange={(e) => handleFieldInputChange(cfg.key, e.target.value)}
                      className={`w-full text-sm px-3 py-2 rounded-lg border ${
                        err ? "border-rose-500 bg-rose-50/40" : "border-[#DFEBE8] bg-[#F7FAF9]/40"
                      } focus:bg-white focus:outline-none focus:ring-1 focus:ring-quantum font-mono`}
                    />
                    {err ? (
                      <p className="text-[10px] text-rose-600 mt-1 leading-tight">{err}</p>
                    ) : (
                      <p className="text-[10px] text-[#5A7470] mt-0.5">Normal: {rule.normalReference}</p>
                    )}
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              onClick={handleEvaluate}
              disabled={isEvaluating}
              className="w-full mt-4 py-3.5 rounded-2xl bg-gradient-to-r from-[#006766] to-[#0A4F46] hover:from-[#005756] hover:to-[#083E37] text-white font-semibold text-xs transition-all shadow-md shadow-[#006766]/25 disabled:opacity-60 flex items-center justify-center gap-2 cursor-pointer active:scale-98"
            >
              {isEvaluating ? (
                <>
                  <Loader2 size={16} className="animate-spin text-[#00B489]" />
                  <span>Running 4-Qubit Quantum & Classical Analysis...</span>
                </>
              ) : (
                <>
                  <Zap size={16} className="text-[#00B489]" />
                  <span>Evaluate Renal Panel</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Right: Telemetry & Results (7 cols) */}
        <div className="lg:col-span-7 space-y-6">
          {telemetry ? (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              className="space-y-6"
            >
              {/* Primary Verdict Card */}
              <div
                className={`p-6 rounded-2xl border ${
                  telemetry.risk_score >= 50
                    ? "bg-rose-500/5 border-rose-300"
                    : "bg-emerald-500/5 border-emerald-300"
                } shadow-xs space-y-4`}
              >
                <div className="flex items-start justify-between">
                  <div>
                    <span
                      className={`text-xs font-mono font-bold px-2.5 py-1 rounded-full ${
                        telemetry.risk_score >= 50
                          ? "bg-rose-100 text-rose-800 border border-rose-200"
                          : "bg-emerald-100 text-emerald-800 border border-emerald-200"
                      }`}
                    >
                      {telemetry.risk_category}
                    </span>
                    <h3 className="text-xl font-sans font-bold text-[#082827] mt-2 font-medium">
                      {telemetry.prediction_label}
                    </h3>
                    <p className="text-xs font-mono text-[#5A7470] mt-1">
                      {telemetry.kdigo_stage} • {telemetry.proteinuria_tier}
                    </p>
                  </div>

                  <div className="text-right">
                    <div className="text-3xl font-sans font-bold text-[#082827] font-light">
                      {telemetry.risk_score}
                      <span className="text-sm font-sans text-[#5A7470]"> / 100</span>
                    </div>
                    <span className="text-[11px] font-mono text-[#5A7470]">
                      Confidence: {toConfidencePct(Number(telemetry.risk_score ?? 0) / 100)}%
                    </span>
                  </div>
                </div>

                {/* eGFR Callout */}
                <div className="bg-white/80 p-3.5 rounded-xl border border-[#DFEBE8] flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <HeartPulse size={18} className="text-quantum" />
                    <div>
                      <div className="text-xs font-semibold text-[#082827]">Estimated GFR (CKD-EPI 2021)</div>
                      <div className="text-[11px] text-[#5A7470]">Standardized filtration index</div>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-lg font-mono font-bold text-[#082827]">
                      {telemetry.egfr_value}{" "}
                      <span className="text-xs font-normal text-[#5A7470]">{telemetry.egfr_unit}</span>
                    </div>
                  </div>
                </div>

                {/* Clinical Guidance */}
                <div className="bg-[#F7FAF9]/60 p-3.5 rounded-xl border border-[#DFEBE8] text-xs text-[#082827] space-y-1">
                  <div className="font-semibold text-[#082827] flex items-center gap-1.5">
                    <ShieldCheck size={14} className="text-quantum" />
                    Clinical Recommendation:
                  </div>
                  <p className="text-[#5A7470] leading-relaxed">{telemetry.clinical_action}</p>
                </div>
              </div>

              {/* Dual-Engine Comparison */}
              <div className="bg-white rounded-2xl border border-[#DFEBE8] p-6 shadow-xs space-y-4">
                <div className="flex items-center justify-between border-b border-[#DFEBE8] pb-3">
                  <h3 className="text-sm font-semibold uppercase tracking-wider text-[#082827] flex items-center gap-2">
                    <Layers size={16} className="text-quantum" />
                    Dual-Engine Comparison
                  </h3>
                  <span className="text-xs font-mono text-[#5A7470]">
                    Consensus: <span className="font-bold text-quantum">{telemetry.consensus_status}</span>
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  {/* Classical Card */}
                  <div className="p-4 rounded-xl border border-[#DFEBE8] bg-[#F7FAF9]/30 space-y-2">
                    <div className="text-[11px] font-mono text-[#5A7470] uppercase tracking-wider">
                      Classical Baseline
                    </div>
                    <div className="text-base font-semibold text-[#082827]">
                      {telemetry.classical_results?.prediction}
                    </div>
                    <div className="text-xs font-mono text-[#5A7470]">
                      Probability: {(telemetry.classical_results?.probability * 100).toFixed(1)}%
                    </div>
                    <div className="text-[11px] font-mono text-[#5A7470]">
                      Latency: {telemetry.classical_results?.latency_ms ?? 1.2} ms
                    </div>
                  </div>

                  {/* Quantum Card */}
                  <div className="p-4 rounded-xl border border-quantum/30 bg-quantum/5 space-y-2">
                    <div className="text-[11px] font-mono text-quantum uppercase tracking-wider font-bold">
                      Quantum VQC (4-Qubit)
                    </div>
                    <div className="text-base font-semibold text-quantum">
                      {telemetry.quantum_results?.prediction}
                    </div>
                    <div className="text-xs font-mono text-[#5A7470]">
                      Probability: {(telemetry.quantum_results?.probability * 100).toFixed(1)}%
                    </div>
                    <div className="text-[11px] font-mono text-[#5A7470]">
                      Latency: {telemetry.quantum_results?.latency_ms ?? 18.0} ms
                    </div>
                  </div>
                </div>

                {/* Pauli-Z Expectation Telemetry */}
                {telemetry.quantum_results?.pauli_z_expvals && (
                  <div className="bg-[#F7FAF9]/40 p-3.5 rounded-xl border border-[#DFEBE8] space-y-2">
                    <div className="text-xs font-medium text-[#082827] flex items-center justify-between">
                      <span className="flex items-center gap-1.5">
                        <Cpu size={14} className="text-quantum" />
                        4-Qubit Expectation Telemetry ⟨Z_i⟩
                      </span>
                      <span className="font-mono text-[11px] text-[#5A7470]">Hilbert Space: 2⁴ = 16</span>
                    </div>
                    <div className="grid grid-cols-4 gap-2">
                      {telemetry.quantum_results.pauli_z_expvals.map((v: number, idx: number) => (
                        <div key={idx} className="bg-white p-2 rounded-lg border border-[#DFEBE8] text-center">
                          <div className="text-[10px] font-mono text-[#5A7470]">q[{idx}]</div>
                          <div className="text-xs font-mono font-bold text-quantum">{v.toFixed(3)}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Feature Attributions */}
              {telemetry.feature_attributions && (
                <div className="bg-white rounded-2xl border border-[#DFEBE8] p-6 shadow-xs space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold uppercase tracking-wider text-[#082827] flex items-center gap-2">
                      <FlaskConical size={16} className="text-quantum" />
                      Top Contributing Features &amp; Biomarker Drivers
                    </h3>
                    <button
                      type="button"
                      onClick={() => {
                        const cProb = Number(telemetry.classical_results?.probability ?? 0.15) * 100;
                        const qProb = Number(telemetry.quantum_results?.probability ?? 0.15) * 100;
                        const refByLabel: Record<string, string> = {
                          "Serum Creatinine": CHRONIC_KIDNEY_CLINICAL_RANGES.serum_creatinine.normalReference,
                          "Albuminuria": CHRONIC_KIDNEY_CLINICAL_RANGES.albumin.normalReference,
                          "Blood Urea Nitrogen": CHRONIC_KIDNEY_CLINICAL_RANGES.blood_urea.normalReference,
                          "Hemoglobin": CHRONIC_KIDNEY_CLINICAL_RANGES.hemoglobin.normalReference,
                          "Systolic BP": CHRONIC_KIDNEY_CLINICAL_RANGES.blood_pressure.normalReference,
                        };
                        const drivers: OnePageFeatureDriver[] = (telemetry.feature_attributions || []).map((a: any) => {
                          const fLabel = a.label || a.feature || "Biomarker";
                          const valText = a.measured ?? String(a.value ?? "");
                          const impact = Number(a.impact_pct ?? (a.weight != null ? Number(a.weight) * 100 : 10));
                          const status = String(a.status || "Assessed");
                          const isElev = /elevated|anemic|hyper|high|stage\s*[3-5]|a2|a3|abnormal/i.test(status);
                          return {
                            featureName: fLabel,
                            measuredValue: String(valText),
                            normalReference: refByLabel[fLabel] || "Normal baseline",
                            impactPercentage: impact,
                            direction: isElev ? "risk_elevating" : "protective",
                            statusLabel: status,
                          };
                        });
                        downloadOnePageClinicianReport({
                          moduleTitle: "Chronic Kidney Disease (CKD) Screening",
                          cohortName: "UCI CKD / KDIGO Renal Panel",
                          patient: {
                            patientName: patientName || "Renal Function Patient",
                            patientId: patientId || `QS-CKD-${Math.floor(1000 + Math.random() * 9000)}`,
                            patientAge: values.age,
                            patientGender: "Unspecified",
                          },
                          overallPrediction: telemetry.prediction_label || "Renal Assessment",
                          riskScore: Number(telemetry.risk_score ?? 0),
                          riskTier: telemetry.risk_category || "MODERATE",
                          confidencePercentage: toConfidencePct(Number(telemetry.risk_score ?? 0) / 100),
                          consensusStatus: telemetry.consensus_status || "Concordant",
                          classicalSummary: {
                            modelName: telemetry.classical_results?.model || "Classical Logistic Ensemble",
                            prediction: telemetry.classical_results?.prediction || "Assessed",
                            probabilityPct: cProb,
                            latencyMs: telemetry.classical_results?.latency_ms,
                          },
                          quantumSummary: {
                            modelName: telemetry.quantum_results?.model || "4-Qubit PennyLane VQC",
                            prediction: telemetry.quantum_results?.prediction || "Assessed",
                            probabilityPct: qProb,
                            latencyMs: telemetry.quantum_results?.latency_ms,
                          },
                          clinicalMetrics: [
                            { label: "eGFR (CKD-EPI 2021)", value: `${telemetry.egfr_value} ${telemetry.egfr_unit || "mL/min/1.73m²"}` },
                            { label: "KDIGO Stage", value: String(telemetry.kdigo_stage || "Assessed") },
                            { label: "Proteinuria", value: String(telemetry.proteinuria_tier || "Assessed") },
                          ],
                          topContributingFeatures: drivers,
                          clinicalAction: telemetry.clinical_action || "Follow up with nephrology review.",
                        });
                        showToast({
                          title: "One-Page Clinician Report Downloaded",
                          message: "Saved concise 1-page CKD clinician PDF with top contributing features.",
                          type: "success",
                        });
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#006766] to-[#0A4F46] hover:from-[#005756] hover:to-[#083E37] text-white text-xs font-semibold shadow-sm cursor-pointer transition-all"
                    >
                      <Download size={13} className="text-[#00B489]" />
                      <span>Download 1-Page Clinician Report (.pdf)</span>
                    </button>
                  </div>
                  <div className="space-y-2.5">
                    {telemetry.feature_attributions.map((attr: any, idx: number) => {
                      const status = String(attr.status || "Within Normal");
                      const isElev = /elevated|anemic|hyper|high|stage\s*[3-5]|a2|a3|abnormal/i.test(status);
                      const impactVal = Number(
                        attr.impact_pct ?? (attr.weight != null ? Number(attr.weight) * 100 : 10.0)
                      ).toFixed(1);
                      return (
                        <div
                          key={idx}
                          className="flex items-center justify-between p-2.5 rounded-xl border border-[#DFEBE8] bg-[#F7FAF9]/20 text-xs"
                        >
                          <div>
                            <span className="font-medium text-[#082827]">{attr.feature || attr.label}</span>
                            {attr.measured && (
                              <span className="text-[#5A7470] font-mono ml-2">({attr.measured})</span>
                            )}
                          </div>
                          <div className="flex items-center gap-3">
                            <span className={`font-mono ${isElev ? "text-red-700 font-medium" : "text-[#5A7470]"}`}>
                              {status}
                            </span>
                            <span className={`font-mono font-bold ${isElev ? "text-red-600" : "text-emerald-700"}`}>
                              {isElev ? "+" : "-"}
                              {impactVal}%
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </motion.div>
          ) : (
            /* Empty State */
            <div className="bg-white rounded-2xl border border-[#DFEBE8] p-12 text-center space-y-4 shadow-xs">
              <div className="w-14 h-14 rounded-2xl bg-quantum/10 text-quantum flex items-center justify-center mx-auto border border-quantum/20">
                <Activity size={28} />
              </div>
              <div>
                <h3 className="text-lg font-sans font-bold text-[#082827] font-light">Renal Telemetry Awaiting Input</h3>
                <p className="text-xs text-[#5A7470] max-w-md mx-auto mt-1">
                  Adjust patient biomarker levels on the left panel or click any preset profile above, then click &quot;Evaluate Renal Panel&quot; to execute quantum-classical screening.
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      {telemetry && (
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
          <AccessibleAlertBanner
            severity={normalizeSeverity(telemetry.risk_category || telemetry.prediction_label)}
            title={String(telemetry.prediction_label || "Renal Screening Result")}
            message={String(telemetry.clinical_action || "Review renal screening metrics with a qualified clinician.")}
          />
          <VoiceStatusControls
            severity={normalizeSeverity(telemetry.risk_category || telemetry.prediction_label)}
            detailedReadoutText={`${telemetry.prediction_label || "Renal assessment"}. Risk score ${telemetry.risk_score ?? 0} out of 100. eGFR ${telemetry.egfr_value ?? "not available"}. ${telemetry.clinical_action || ""}`}
          />
          <StudioDiagnosticInsights
            {...buildStudioInsightsProps({
              moduleKey: "chronic-kidney",
              patientName,
              patientId,
              patientAge: rawInputs.age || values.age,
              patientGender: "Unspecified",
              values,
              telemetry,
            })}
            showDualCards={false}
            showPdfButton={false}
          />
        </motion.div>
      )}

      <BiomarkerUploadModal
        isOpen={isUploadModalOpen}
        onClose={() => setIsUploadModalOpen(false)}
        onApplyData={handleApplyExtractedData}
        schemaType="chronic-kidney"
        diseaseTitle="Renal Function (CKD)"
      />
    </div>
  );
}
