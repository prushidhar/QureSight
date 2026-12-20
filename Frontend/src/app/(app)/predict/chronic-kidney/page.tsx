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
import { useLanguage } from "@/context/LanguageContext";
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
  const { tKey, language } = useLanguage();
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

  const localizePrediction = (raw: string | undefined) => {
    const value = String(raw || "").trim().toLowerCase();
    if (value.includes("chronic kidney disease likely")) return tKey("result.ckdLikely");
    if (value.includes("normal kidney function")) return tKey("result.normalKidney");
    if (value === "non-ckd" || value === "ckd" || value === "non ckd") {
      return value === "non-ckd" || value === "non ckd" ? tKey("ckd.label.nonCkd") : tKey("ckd.label.ckdDetected");
    }
    if (value.includes("ckd detected") || value.includes("ckd indicated")) return tKey("ckd.label.ckdDetected");
    return raw || tKey("studio.chronicKidney");
  };

  const localizeRisk = (raw: string | undefined) => {
    const value = String(raw || "").toUpperCase();
    if (value.includes("CRITICAL")) return tKey("alert.severity.critical");
    if (value.includes("HIGH")) return tKey("alert.severity.high");
    if (value.includes("MODERATE")) return tKey("alert.severity.moderate");
    if (value.includes("LOW")) return tKey("alert.severity.low");
    return raw || tKey("alert.severity.info");
  };

  const localizeStage = (raw: string | undefined) => {
    const stage = String(raw || "").match(/\bG(?:1|2|3a|3b|4|5)\b/i)?.[0]?.toLowerCase();
    return stage ? tKey(`ckd.stage.${stage}`) : raw || "";
  };

  const localizeProteinuria = (raw: string | undefined) => {
    const tier = String(raw || "").match(/\bA[123]\b/i)?.[0]?.toLowerCase();
    return tier ? tKey(`ckd.proteinuria.${tier}`) : raw || "";
  };

  const localizeAction = (score: number) => {
    if (score >= 75) return tKey("ckd.action.urgent");
    if (score >= 50) return tKey("ckd.action.high");
    if (score >= 25) return tKey("ckd.action.moderate");
    return tKey("ckd.action.low");
  };

  const localizeFeature = (raw: string | undefined) => {
    const value = String(raw || "").toLowerCase();
    if (value.includes("creatinine")) return tKey("ckd.feature.creatinine");
    if (value.includes("albumin")) return tKey("ckd.feature.albuminuria");
    if (value.includes("urea")) return tKey("ckd.feature.urea");
    if (value.includes("hemoglobin")) return tKey("ckd.feature.hemoglobin");
    if (value.includes("systolic")) return tKey("ckd.feature.systolicBp");
    return raw || "";
  };

  const localizeFeatureStatus = (raw: string | undefined) => {
    const value = String(raw || "").toLowerCase();
    if (value.includes("normoalbuminuria")) return tKey("ckd.proteinuria.a1");
    if (value.includes("microalbuminuria")) return tKey("ckd.proteinuria.a2");
    if (value.includes("severe albuminuria")) return tKey("ckd.proteinuria.a3");
    if (value.includes("elevated")) return tKey("ckd.status.elevated");
    if (value.includes("anemic")) return tKey("ckd.status.anemic");
    if (value.includes("hypertensive")) return tKey("ckd.status.hypertensive");
    if (value === "normal") return tKey("ckd.status.normal");
    return raw || "";
  };

  const localizeNormalReference = (fieldKey: string) =>
    tKey(`ckd.normal.${fieldKey}`);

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
            patientId: patientId || `QS-CKD-${Math.floor(1000 + Math.random() * 9000)}`,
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
        } catch (saveErr: any) {
          console.warn("CKD screening save failed:", saveErr);
          showToast({
            title: "History Save Failed",
            message: saveErr?.response?.data?.detail || "Could not save this CKD screening to your doctor dashboard.",
            type: "warning",
          });
        }

        showToast({
          title: tKey("ckd.toastCompleteTitle"),
          message: `${localizePrediction(data.telemetry.prediction_label)} (${tKey("result.riskScore")}: ${data.telemetry.risk_score}/100)`,
          type: data.telemetry.risk_score >= 50 ? "warning" : "success",
        });
      } else {
        throw new Error(data.error || "Inference response missing telemetry");
      }
    } catch (err: any) {
      showToast({
        title: tKey("ckd.toastErrorTitle"),
        message: err.message || tKey("ckd.toastErrorFallback"),
        type: "warning",
      });
    } finally {
      setIsEvaluating(false);
    }
  };

  return (
    <div data-no-translate="true" className="max-w-7xl mx-auto px-3 sm:px-4 py-6 sm:py-8 space-y-6 sm:space-y-8">
      {/* HEADER SECTION (Matching MedTech Workstation Design) */}
      <div className="rounded-3xl border border-[#DFEBE8] bg-gradient-to-br from-white via-[#FAFDFD] to-[#EBF7F5]/50 p-4 sm:p-7 shadow-[0_4px_24px_-8px_rgba(0,103,102,0.08)] relative overflow-hidden">
        <div className="absolute top-0 right-0 w-80 h-80 bg-gradient-to-bl from-teal-500/10 via-[#006766]/5 to-transparent pointer-events-none rounded-full blur-3xl" />

        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 relative z-10">
          <div className="space-y-2 min-w-0 w-full">
            <Link
              href="/predict"
              className="inline-flex items-center gap-1.5 text-xs font-mono text-[#5A7470] hover:text-[#006766] transition-colors mb-1 cursor-pointer"
            >
              <ArrowLeft size={13} className="shrink-0" aria-hidden={true} /> <span>{tKey("nav.backToTerminals")}</span>
            </Link>
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-[#E6F7F4] border border-[#00B489]/30 text-[#006766] flex items-center justify-center shadow-xs shrink-0 mt-0.5">
                <Activity size={20} aria-hidden={true} />
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="font-sans text-xl sm:text-3xl font-extrabold text-[#082827] tracking-tight break-words">
                    {tKey("studio.chronicKidney")}
                  </h1>
                  <span className="inline-flex items-center whitespace-nowrap text-[10px] sm:text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-[#E6F7F4] border border-[#00B489]/30 text-[#006766] font-bold">
                    {tKey("ckd.badgeActive")}
                  </span>
                </div>
                <p className="text-xs text-[#5A7470] leading-relaxed break-words">
                  {tKey("ckd.subtitle")}
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setIsUploadModalOpen(true)}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-2xl border border-[#DFEBE8] bg-white text-[#082827] hover:bg-[#F2F7F6] font-semibold text-xs transition-all shadow-2xs hover:border-[#006766]/40 cursor-pointer"
            >
              <UploadCloud size={14} className="text-[#006766] shrink-0" aria-hidden={true} /> <span>{tKey("form.uploadReport")}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Active Studio Status Banner (wraps cleanly on 360px) */}
      <div className="p-3.5 rounded-2xl bg-[#E6F7F4]/60 border border-[#00B489]/25 text-[#006766] text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 font-mono shadow-2xs min-w-0">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 min-w-0">
          <span className="self-start px-2 py-0.5 rounded-md bg-[#006766]/10 text-[#006766] font-bold text-[10px] uppercase shrink-0">
            {tKey("ckd.bannerTag")}
          </span>
          <span className="text-[#082827]/85 min-w-0 break-words leading-relaxed font-sans sm:font-mono">
            {tKey("ckd.bannerDesc")}
          </span>
        </div>
        <div className="flex items-center gap-1.5 text-[11px] text-[#006766] font-medium shrink-0">
          <span className="w-2 h-2 rounded-full bg-[#00B489] animate-pulse shrink-0" aria-hidden={true} />
          <span className="whitespace-nowrap">{tKey("ckd.onlineStatus")}</span>
        </div>
      </div>

      {/* Patient Clinical Intake Profile */}
      <div className="p-4 sm:p-5 rounded-3xl border border-[#DFEBE8] bg-white shadow-[0_4px_24px_-8px_rgba(0,103,102,0.06)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#082827]">
            <User size={15} className="text-[#006766] shrink-0" aria-hidden={true} />
            <span>{tKey("form.patientDetails")}</span>
          </div>
          <button
            type="button"
            onClick={() => setIsUploadModalOpen(true)}
            className="text-[11px] font-medium text-[#006766] hover:underline flex items-center gap-1 cursor-pointer text-left"
          >
            <UploadCloud size={12} className="shrink-0" aria-hidden={true} /> <span>{tKey("form.autoFillReport")}</span>
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label htmlFor="ckd-patient-name" className="text-[11px] font-mono text-[#5A7470] block mb-1">{tKey("form.patientFullName")}</label>
            <input
              id="ckd-patient-name"
              type="text"
              placeholder={tKey("form.patientNamePlaceholder")}
              value={patientName}
              onChange={(e) => setPatientName(e.target.value)}
              className="w-full text-xs px-3 py-1.5 rounded-xl border border-[#DFEBE8] bg-[#F7FCFB] text-[#082827] focus:ring-1 focus:ring-[#006766] outline-none font-mono"
            />
          </div>
          <div>
            <label htmlFor="ckd-patient-id" className="text-[11px] font-mono text-[#5A7470] block mb-1">{tKey("form.patientIdMrn")}</label>
            <input
              id="ckd-patient-id"
              type="text"
              placeholder={tKey("form.patientIdMrn")}
              value={patientId}
              onChange={(e) => setPatientId(e.target.value)}
              className="w-full text-xs px-3 py-1.5 rounded-xl border border-[#DFEBE8] bg-[#F7FCFB] text-[#082827] focus:ring-1 focus:ring-[#006766] outline-none font-mono"
            />
          </div>
          <div>
            <label htmlFor="ckd-patient-age" className="text-[11px] font-mono text-[#5A7470] block mb-1">{tKey("ckd.intakeAgeLabel")}</label>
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
        <AccessibleAlertBanner
          severity="error"
          title={tKey("state.validationRejected")}
          message={validationBanner}
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 sm:gap-8">
        {/* Left: Input Form (5 cols) */}
        <div className="lg:col-span-5 space-y-6">
          <div className="bg-white rounded-2xl border border-[#DFEBE8] p-4 sm:p-6 shadow-xs space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DFEBE8] pb-3">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-[#082827] flex items-center gap-2">
                <Sliders size={16} className="text-quantum shrink-0" aria-hidden={true} />
                <span>{tKey("ckd.panelTitle")}</span>
              </h2>
              <span className="text-[11px] font-mono text-[#5A7470] bg-[#F7FAF9] px-2 py-0.5 rounded border border-[#DFEBE8] shrink-0">
                {tKey("ckd.kdigoBadge")}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {([
                { key: "age", step: "1" },
                { key: "blood_pressure", step: "1" },
                { key: "specific_gravity", step: "0.005" },
                { key: "albumin", step: "1" },
                { key: "blood_glucose_random", step: "1" },
                { key: "blood_urea", step: "1" },
                { key: "serum_creatinine", step: "0.1" },
                { key: "hemoglobin", step: "0.1" },
              ] as const).map((cfg) => {
                const rule = CHRONIC_KIDNEY_CLINICAL_RANGES[cfg.key];
                const err = fieldErrors[cfg.key];
                return (
                  <div key={cfg.key} className="min-w-0">
                    <label htmlFor={`ckd-field-${cfg.key}`} className="block text-xs font-medium text-[#5A7470] mb-1 break-words">
                      {tKey(`ckd.field.${cfg.key}`)}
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
                      <p className="text-[10px] text-[#5A7470] mt-0.5">{tKey("ckd.normalPrefix", { ref: localizeNormalReference(cfg.key) })}</p>
                    )}
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              onClick={handleEvaluate}
              disabled={isEvaluating}
              className="w-full mt-4 py-3.5 px-3 rounded-2xl bg-gradient-to-r from-[#006766] to-[#0A4F46] hover:from-[#005756] hover:to-[#083E37] text-white font-semibold text-xs transition-all shadow-md shadow-[#006766]/25 disabled:opacity-60 flex items-center justify-center gap-2 cursor-pointer active:scale-98"
            >
              {isEvaluating ? (
                <>
                  <Loader2 size={16} className="animate-spin text-[#00B489] shrink-0" aria-hidden={true} />
                  <span>{tKey("ckd.evaluating")}</span>
                </>
              ) : (
                <>
                  <Zap size={16} className="text-[#00B489] shrink-0" aria-hidden={true} />
                  <span>{tKey("form.evaluateRenal")}</span>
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
                className={`p-4 sm:p-6 rounded-2xl border ${
                  telemetry.risk_score >= 50
                    ? "bg-rose-500/5 border-rose-300"
                    : "bg-emerald-500/5 border-emerald-300"
                } shadow-xs space-y-4`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <span
                      className={`inline-block text-xs font-mono font-bold px-2.5 py-1 rounded-full ${
                        telemetry.risk_score >= 50
                          ? "bg-rose-100 text-rose-800 border border-rose-200"
                          : "bg-emerald-100 text-emerald-800 border border-emerald-200"
                      }`}
                    >
                      {localizeRisk(telemetry.risk_category)}
                    </span>
                    <h3 className="text-xl font-sans font-bold text-[#082827] mt-2 break-words">
                      {localizePrediction(telemetry.prediction_label)}
                    </h3>
                    <p className="text-xs font-mono text-[#5A7470] mt-1 break-words">
                      {localizeStage(telemetry.kdigo_stage)} • {localizeProteinuria(telemetry.proteinuria_tier)}
                    </p>
                  </div>

                  <div className="text-left sm:text-right shrink-0">
                    <div className="text-3xl font-sans font-light text-[#082827]">
                      {telemetry.risk_score}
                      <span className="text-sm font-sans text-[#5A7470]"> / 100</span>
                    </div>
                    <span className="text-[11px] font-mono text-[#5A7470]">
                      {tKey("ckd.confidenceLabel", { pct: toConfidencePct(Number(telemetry.risk_score ?? 0) / 100) })}
                    </span>
                  </div>
                </div>

                {/* eGFR Callout */}
                <div className="bg-white/80 p-3.5 rounded-xl border border-[#DFEBE8] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <HeartPulse size={18} className="text-quantum shrink-0" aria-hidden={true} />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#082827]">{tKey("result.egfr")}</div>
                      <div className="text-[11px] text-[#5A7470]">{tKey("ckd.egfrSub")}</div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-lg font-mono font-bold text-[#082827]">
                      {telemetry.egfr_value}{" "}
                      <span className="text-xs font-normal text-[#5A7470]">{telemetry.egfr_unit}</span>
                    </div>
                  </div>
                </div>

                {/* Clinical Guidance */}
                <div className="bg-[#F7FAF9]/60 p-3.5 rounded-xl border border-[#DFEBE8] text-xs text-[#082827] space-y-1">
                  <div className="font-semibold text-[#082827] flex items-center gap-1.5">
                    <ShieldCheck size={14} className="text-quantum shrink-0" aria-hidden={true} />
                    <span>{tKey("result.clinicalRecommendation")}</span>
                  </div>
                  <p className="text-[#5A7470] leading-relaxed break-words">{localizeAction(Number(telemetry.risk_score ?? 0))}</p>
                </div>
              </div>

              {/* Dual-Engine Comparison */}
              <div className="bg-white rounded-2xl border border-[#DFEBE8] p-4 sm:p-6 shadow-xs space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DFEBE8] pb-3">
                  <h3 className="text-sm font-semibold uppercase tracking-wider text-[#082827] flex items-center gap-2">
                    <Layers size={16} className="text-quantum shrink-0" aria-hidden={true} />
                    <span>{tKey("result.dualComparison")}</span>
                  </h3>
                  <span className="text-xs font-mono text-[#5A7470]">
                    {tKey("result.consensus")}: <span className="font-bold text-quantum">{String(telemetry.consensus_status).toLowerCase() === "discordant" ? tKey("result.discordant") : tKey("result.concordant")}</span>
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Classical Card */}
                  <div className="p-4 rounded-xl border border-[#DFEBE8] bg-[#F7FAF9]/30 space-y-2 min-w-0">
                    <div className="text-[11px] font-mono text-[#5A7470] uppercase tracking-wider">
                      {tKey("result.classicalBaseline")}
                    </div>
                    <div className="text-base font-semibold text-[#082827] break-words">
                      {localizePrediction(telemetry.classical_results?.prediction)}
                    </div>
                    <div className="text-xs font-mono text-[#5A7470]">
                      {tKey("ckd.probabilityLabel", { pct: (telemetry.classical_results?.probability * 100).toFixed(1) })}
                    </div>
                    <div className="text-[11px] font-mono text-[#5A7470]">
                      {tKey("ckd.latencyLabel", { ms: telemetry.classical_results?.latency_ms ?? 1.2 })}
                    </div>
                  </div>

                  {/* Quantum Card */}
                  <div className="p-4 rounded-xl border border-quantum/30 bg-quantum/5 space-y-2 min-w-0">
                    <div className="text-[11px] font-mono text-quantum uppercase tracking-wider font-bold">
                      {tKey("ckd.quantumCardTitle")}
                    </div>
                    <div className="text-base font-semibold text-quantum break-words">
                      {localizePrediction(telemetry.quantum_results?.prediction)}
                    </div>
                    <div className="text-xs font-mono text-[#5A7470]">
                      {tKey("ckd.probabilityLabel", { pct: (telemetry.quantum_results?.probability * 100).toFixed(1) })}
                    </div>
                    <div className="text-[11px] font-mono text-[#5A7470]">
                      {tKey("ckd.latencyLabel", { ms: telemetry.quantum_results?.latency_ms ?? 18.0 })}
                    </div>
                  </div>
                </div>

                {/* Pauli-Z Expectation Telemetry */}
                {telemetry.quantum_results?.pauli_z_expvals && (
                  <div className="bg-[#F7FAF9]/40 p-3.5 rounded-xl border border-[#DFEBE8] space-y-2">
                    <div className="text-xs font-medium text-[#082827] flex flex-wrap items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5">
                        <Cpu size={14} className="text-quantum shrink-0" aria-hidden={true} />
                        <span>{tKey("ckd.expvalTitle")}</span>
                      </span>
                      <span className="font-mono text-[11px] text-[#5A7470]">{tKey("ckd.hilbertLabel")}</span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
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
                <div className="bg-white rounded-2xl border border-[#DFEBE8] p-4 sm:p-6 shadow-xs space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold uppercase tracking-wider text-[#082827] flex items-center gap-2">
                      <FlaskConical size={16} className="text-quantum shrink-0" aria-hidden={true} />
                      <span>{tKey("result.topDrivers")}</span>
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
                          featureName: localizeFeature(fLabel),
                            measuredValue: String(valText),
                            normalReference: refByLabel[fLabel] || "Normal baseline",
                            impactPercentage: impact,
                            direction: isElev ? "risk_elevating" : "protective",
                          statusLabel: localizeFeatureStatus(status),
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
                          overallPrediction: localizePrediction(telemetry.prediction_label),
                          riskScore: Number(telemetry.risk_score ?? 0),
                          riskTier: localizeRisk(telemetry.risk_category),
                          confidencePercentage: toConfidencePct(Number(telemetry.risk_score ?? 0) / 100),
                          consensusStatus: String(telemetry.consensus_status).toLowerCase() === "discordant" ? "Discordant" : "Concordant",
                          classicalSummary: {
                            modelName: telemetry.classical_results?.model || "Classical Logistic Ensemble",
                            prediction: localizePrediction(telemetry.classical_results?.prediction || "Assessed"),
                            probabilityPct: cProb,
                            latencyMs: telemetry.classical_results?.latency_ms,
                          },
                          quantumSummary: {
                            modelName: telemetry.quantum_results?.model || "4-Qubit PennyLane VQC",
                            prediction: localizePrediction(telemetry.quantum_results?.prediction || "Assessed"),
                            probabilityPct: qProb,
                            latencyMs: telemetry.quantum_results?.latency_ms,
                          },
                          clinicalMetrics: [
                            { label: "eGFR (CKD-EPI 2021)", value: `${telemetry.egfr_value} ${telemetry.egfr_unit || "mL/min/1.73m²"}` },
                            { label: tKey("ckd.panelTitle"), value: localizeStage(telemetry.kdigo_stage || "Assessed") },
                            { label: tKey("ckd.proteinuria.label"), value: localizeProteinuria(telemetry.proteinuria_tier || "Assessed") },
                          ],
                          topContributingFeatures: drivers,
                          clinicalAction: localizeAction(Number(telemetry.risk_score ?? 0)),
                        });
                        showToast({
                          title: tKey("ckd.toastReportTitle"),
                          message: tKey("ckd.toastReportMsg"),
                          type: "success",
                        });
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#006766] to-[#0A4F46] hover:from-[#005756] hover:to-[#083E37] text-white text-xs font-semibold shadow-sm cursor-pointer transition-all max-w-full"
                    >
                      <Download size={13} className="text-[#00B489] shrink-0" aria-hidden={true} />
                      <span className="break-words text-left">{tKey("result.downloadOnePage")}</span>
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
                          className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl border border-[#DFEBE8] bg-[#F7FAF9]/20 text-xs"
                        >
                          <div className="min-w-0">
                            <span className="font-medium text-[#082827]">{localizeFeature(attr.feature || attr.label)}</span>
                            {attr.measured && (
                              <span className="text-[#5A7470] font-mono ml-2">({attr.measured})</span>
                            )}
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <span className={`font-mono ${isElev ? "text-red-700 font-medium" : "text-[#5A7470]"}`}>
                              {localizeFeatureStatus(status)}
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
            <div className="bg-white rounded-2xl border border-[#DFEBE8] p-8 sm:p-12 text-center space-y-4 shadow-xs">
              <div className="w-14 h-14 rounded-2xl bg-quantum/10 text-quantum flex items-center justify-center mx-auto border border-quantum/20">
                <Activity size={28} aria-hidden={true} />
              </div>
              <div>
                <h3 className="text-lg font-sans font-semibold text-[#082827]">{tKey("ckd.emptyTitle")}</h3>
                <p className="text-xs text-[#5A7470] max-w-md mx-auto mt-1 leading-relaxed">
                  {tKey("ckd.emptyDesc")}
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
            title={localizePrediction(telemetry.prediction_label)}
            message={localizeAction(Number(telemetry.risk_score ?? 0))}
          />
          <VoiceStatusControls
            severity={normalizeSeverity(telemetry.risk_category || telemetry.prediction_label)}
            detailedReadoutText={`${localizePrediction(telemetry.prediction_label)}. ${tKey("result.riskScore")} ${telemetry.risk_score ?? 0} / 100. ${tKey("result.egfr")} ${telemetry.egfr_value ?? ""}. ${localizeAction(Number(telemetry.risk_score ?? 0))}`}
          />
          {language === "en" ? (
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
          ) : (
            <section aria-labelledby="ckd-local-summary-heading" className="rounded-2xl border border-[#DFEBE8] bg-white p-4 sm:p-5 shadow-xs space-y-2">
              <h3 id="ckd-local-summary-heading" className="text-sm font-bold text-[#082827]">{tKey("result.aiSummary")}</h3>
              <p className="text-xs leading-relaxed text-[#3E5854]">
                {tKey("ckd.summaryTemplate", {
                  prediction: localizePrediction(telemetry.prediction_label),
                  risk: Number(telemetry.risk_score ?? 0).toFixed(1),
                  stage: localizeStage(telemetry.kdigo_stage),
                  proteinuria: localizeProteinuria(telemetry.proteinuria_tier),
                  action: localizeAction(Number(telemetry.risk_score ?? 0)),
                })}
              </p>
            </section>
          )}
        </motion.div>
      )}

      <BiomarkerUploadModal
        isOpen={isUploadModalOpen}
        onClose={() => setIsUploadModalOpen(false)}
        onApplyData={handleApplyExtractedData}
        schemaType="chronic-kidney"
        diseaseTitle={tKey("ckd.modalTitle")}
      />
    </div>
  );
}
