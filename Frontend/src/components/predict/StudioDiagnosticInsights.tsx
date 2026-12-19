"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Activity,
  Cpu,
  Download,
  FileText,
  Languages,
  Loader2,
  Sparkles,
} from "lucide-react";
import { showToast } from "@/components/common/ToastNotification";
import { authFetch } from "@/lib/authFetch";
import { AI_SUMMARY_LANGUAGES } from "@/lib/i18n/translations";
import {
  downloadOnePageClinicianReport,
  type OnePageFeatureDriver,
} from "@/lib/pdfReportGenerator";

export interface StudioFactorItem {
  label: string;
  measuredValue?: string;
  normalReference?: string;
  impactPercentage: number;
  direction: "risk_elevating" | "protective";
  statusLabel?: string;
}

export interface StudioEngineSnapshot {
  modelName: string;
  prediction: string;
  riskScore: number;
  confidencePct: number;
  latencyMs: number;
  keyFactors: StudioFactorItem[];
  footerLabel?: string;
}

export interface StudioDiagnosticInsightsProps {
  moduleTitle: string;
  cohortName: string;
  patient: {
    patientName: string;
    patientId: string;
    patientAge: number | string;
    patientGender: string;
  };
  overallPrediction: string;
  riskScore: number;
  riskTier: string;
  confidencePercentage: number;
  consensusStatus: "Concordant" | "Discordant";
  classicalEngine: StudioEngineSnapshot;
  quantumEngine: StudioEngineSnapshot;
  clinicalMetrics?: { label: string; value: string }[];
  topContributingFeatures: OnePageFeatureDriver[];
  clinicalAction: string;
  biomarkers?: Record<string, any>;
  showDualCards?: boolean;
  showPdfButton?: boolean;
}

function CircularRiskGauge({ score }: { score: number }) {
  const safeScore = Math.max(0, Math.min(100, Number.isFinite(score) ? score : 0));
  const strokeColor =
    safeScore >= 80
      ? "#dc2626"
      : safeScore >= 55
        ? "#ef4444"
        : safeScore >= 40
          ? "#f59e0b"
          : "#10b981";
  const radius = 24;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (safeScore / 100) * circumference;

  return (
    <div className="relative w-16 h-16 flex items-center justify-center shrink-0">
      <svg className="w-16 h-16 -rotate-90" viewBox="0 0 60 60">
        <circle cx="30" cy="30" r={radius} fill="none" stroke="#f1f5f9" strokeWidth="5" />
        <circle
          cx="30"
          cy="30"
          r={radius}
          fill="none"
          stroke={strokeColor}
          strokeWidth="5"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-sm font-bold text-[#082827] leading-none">{safeScore.toFixed(1)}</span>
        <span className="text-[8.5px] font-mono text-[#5A7470]">/ 100</span>
      </div>
    </div>
  );
}

function RiskTagPill({ score }: { score: number }) {
  const isCritical = score >= 80;
  const isHigh = score >= 55 && score < 80;
  const isBorderline = score >= 40 && score < 55;
  const label = isCritical
    ? "CRITICAL RISK"
    : isHigh
      ? "ELEVATED RISK"
      : isBorderline
        ? "BORDERLINE"
        : "LOW RISK";
  const cls =
    isCritical || isHigh
      ? "bg-red-50 text-red-700 border-red-200"
      : isBorderline
        ? "bg-amber-50 text-amber-800 border-amber-200"
        : "bg-emerald-50 text-emerald-700 border-emerald-200";
  return (
    <span className={`inline-flex items-center gap-1 text-[9.5px] font-mono font-bold px-2 py-0.5 rounded-md border ${cls}`}>
      <span
        className={`w-1.5 h-1.5 rounded-full ${
          isCritical || isHigh ? "bg-red-500" : isBorderline ? "bg-amber-500" : "bg-emerald-500"
        }`}
      />
      {label}
    </span>
  );
}

export default function StudioDiagnosticInsights({
  moduleTitle,
  cohortName,
  patient,
  overallPrediction,
  riskScore,
  riskTier,
  confidencePercentage,
  consensusStatus,
  classicalEngine,
  quantumEngine,
  clinicalMetrics,
  topContributingFeatures,
  clinicalAction,
  biomarkers = {},
  showDualCards = true,
  showPdfButton = true,
}: StudioDiagnosticInsightsProps) {
  const [isLoadingAi, setIsLoadingAi] = useState(false);
  const [isTranslating, setIsTranslating] = useState(false);
  const [isTyping, setIsTyping] = useState(false);
  const [baseEnglishSummary, setBaseEnglishSummary] = useState("");
  const [displayedSummary, setDisplayedSummary] = useState("");
  const [selectedLang, setSelectedLang] = useState("en");
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const startTypewriter = (fullText: string) => {
    if (timerRef.current) clearInterval(timerRef.current);
    setIsTyping(true);
    setDisplayedSummary("");
    let idx = 0;
    timerRef.current = setInterval(() => {
      idx += 3;
      if (idx >= fullText.length) {
        setDisplayedSummary(fullText);
        setIsTyping(false);
        if (timerRef.current) clearInterval(timerRef.current);
      } else {
        setDisplayedSummary(fullText.slice(0, idx));
      }
    }, 10);
  };

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, []);

  // Automatically synthesize patient-friendly AI clinical summary whenever results update
  const signatureKey = `${moduleTitle}|${overallPrediction}|${riskScore.toFixed(1)}|${patient.patientId}`;
  useEffect(() => {
    let cancelled = false;
    async function generateSummary() {
      setIsLoadingAi(true);
      setSelectedLang("en");
      try {
        const res = await authFetch("/api/ai/synthesize-analysis", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            condition: moduleTitle.toLowerCase().replace(/[^a-z0-9]+/g, "_"),
            modality_title: moduleTitle,
            biomarkers,
            prediction: overallPrediction,
            confidence: Number(confidencePercentage.toFixed(1)),
            risk_score: Number(riskScore.toFixed(1)),
            risk_tier: riskTier,
            risk_tag: riskScore >= 80 ? "CRITICAL_RISK" : riskScore >= 50 ? "HIGH_RISK" : "LOW_RISK",
            model_engine: quantumEngine.modelName,
            clinical_recommendation: clinicalAction,
            shap_attributions: topContributingFeatures.map((f) => ({
              featureName: f.featureName,
              measuredValue: f.measuredValue,
              direction: f.direction,
            })),
            patient_info: {
              name: patient.patientName || "Patient",
              patient_id: patient.patientId || "QS-001",
              age: patient.patientAge || 50,
              gender: patient.patientGender || "Unspecified",
            },
          }),
        });
        const data = await res.json().catch(() => ({}));
        const rawSummary =
          data?.summary ||
          data?.synthesis?.summary_paragraph ||
          `${moduleTitle} for ${patient.patientName || "Patient"} indicates "${overallPrediction}" with a composite risk score of ${riskScore.toFixed(1)} out of 100 (${confidencePercentage.toFixed(1)}% certainty). ${clinicalAction}`;
        if (!cancelled) {
          setBaseEnglishSummary(rawSummary);
          startTypewriter(rawSummary);
        }
      } catch {
        const fallback = `${moduleTitle} for ${patient.patientName || "Patient"} indicates "${overallPrediction}" with a risk score of ${riskScore.toFixed(1)} out of 100 (${confidencePercentage.toFixed(1)}% certainty). ${clinicalAction}`;
        if (!cancelled) {
          setBaseEnglishSummary(fallback);
          startTypewriter(fallback);
        }
      } finally {
        if (!cancelled) setIsLoadingAi(false);
      }
    }
    generateSummary();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signatureKey]);

  const handleTranslate = async (langCode: string) => {
    setSelectedLang(langCode);
    if (!baseEnglishSummary) return;
    if (langCode === "en") {
      startTypewriter(baseEnglishSummary);
      return;
    }

    setIsTranslating(true);
    try {
      const langObj = AI_SUMMARY_LANGUAGES.find((l) => l.code === langCode);
      const res = await authFetch("/api/ai/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: baseEnglishSummary,
          targetLanguage: langCode,
          languageName: langObj?.name || langCode,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.success && data.translatedText) {
        startTypewriter(data.translatedText);
      } else {
        startTypewriter(baseEnglishSummary);
      }
    } catch {
      startTypewriter(baseEnglishSummary);
    } finally {
      setIsTranslating(false);
    }
  };

  const handleDownloadPdf = () => {
    downloadOnePageClinicianReport({
      moduleTitle,
      cohortName,
      patient,
      overallPrediction,
      riskScore,
      riskTier,
      confidencePercentage,
      consensusStatus,
      classicalSummary: {
        modelName: classicalEngine.modelName,
        prediction: classicalEngine.prediction,
        probabilityPct: classicalEngine.riskScore,
        latencyMs: classicalEngine.latencyMs,
      },
      quantumSummary: {
        modelName: quantumEngine.modelName,
        prediction: quantumEngine.prediction,
        probabilityPct: quantumEngine.riskScore,
        latencyMs: quantumEngine.latencyMs,
      },
      clinicalMetrics,
      topContributingFeatures,
      clinicalAction,
    });
    showToast({
      title: "One-Page Clinician Report Downloaded",
      message: `Saved concise 1-page ${moduleTitle} PDF report.`,
      type: "success",
    });
  };

  return (
    <div className="space-y-4">
      {showDualCards && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          {/* Quantum VQC Engine Card */}
          <div className="p-4 rounded-2xl bg-white border border-quantum/40 shadow-xs space-y-3 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between border-b border-[#DFEBE8] pb-2">
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-quantum/10 text-quantum border border-quantum/20 flex items-center gap-1">
                  <Sparkles size={11} />
                  <span>Quantum VQC</span>
                </span>
                <span className="text-[10px] font-mono text-[#5A7470] font-semibold">
                  {quantumEngine.latencyMs.toFixed(1)} ms
                </span>
              </div>

              <div className="py-2.5 flex items-center justify-between gap-2">
                <CircularRiskGauge score={quantumEngine.riskScore} />
                <div className="text-right space-y-1 flex flex-col items-end">
                  <RiskTagPill score={quantumEngine.riskScore} />
                  <span className="text-[10.5px] font-semibold text-[#082827] max-w-[140px] leading-tight">
                    {quantumEngine.prediction}
                  </span>
                  <span className="text-[10px] font-mono text-[#5A7470]">
                    Confidence: <strong className="text-[#082827]">{quantumEngine.confidencePct.toFixed(1)}%</strong>
                  </span>
                </div>
              </div>

              <div className="pt-2 border-t border-[#DFEBE8] space-y-1">
                <span className="text-[9.5px] font-mono font-bold uppercase tracking-wider text-[#5A7470] block">
                  Quantum Key Factors (Top 3)
                </span>
                {quantumEngine.keyFactors.slice(0, 3).map((factor, idx) => {
                  const isRisk = factor.direction === "risk_elevating";
                  return (
                    <div
                      key={idx}
                      className="px-2 py-1 rounded-lg bg-[#F7FAF9]/70 border border-[#DFEBE8]/70 text-[10.5px] flex items-center justify-between gap-2"
                    >
                      <span className="text-[#082827] font-medium truncate">{factor.label}</span>
                      <span className={`font-mono font-bold shrink-0 ${isRisk ? "text-red-600" : "text-emerald-700"}`}>
                        {isRisk ? "+" : "-"}
                        {Math.abs(factor.impactPercentage).toFixed(1)}%
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="pt-2 border-t border-[#DFEBE8] flex items-center justify-between gap-2 text-[10px] font-mono text-[#5A7470]">
              <span className="truncate min-w-0 flex-1">{quantumEngine.footerLabel || quantumEngine.modelName}</span>
              <span className="text-emerald-700 font-bold shrink-0">Simulator Active</span>
            </div>
          </div>

          {/* Classical Baseline Card */}
          <div className="p-4 rounded-2xl bg-white border border-blue-200 shadow-xs space-y-3 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between border-b border-[#DFEBE8] pb-2">
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 flex items-center gap-1">
                  <Activity size={11} />
                  <span>Classical Baseline</span>
                </span>
                <span className="text-[10px] font-mono text-[#5A7470] font-semibold">
                  {classicalEngine.latencyMs.toFixed(1)} ms
                </span>
              </div>

              <div className="py-2.5 flex items-center justify-between gap-2">
                <CircularRiskGauge score={classicalEngine.riskScore} />
                <div className="text-right space-y-1 flex flex-col items-end">
                  <RiskTagPill score={classicalEngine.riskScore} />
                  <span className="text-[10.5px] font-semibold text-[#082827] max-w-[140px] leading-tight">
                    {classicalEngine.prediction}
                  </span>
                  <span className="text-[10px] font-mono text-[#5A7470]">
                    Confidence: <strong className="text-[#082827]">{classicalEngine.confidencePct.toFixed(1)}%</strong>
                  </span>
                </div>
              </div>

              <div className="pt-2 border-t border-[#DFEBE8] space-y-1">
                <span className="text-[9.5px] font-mono font-bold uppercase tracking-wider text-[#5A7470] block">
                  Classical Key Factors (Top 3)
                </span>
                {classicalEngine.keyFactors.slice(0, 3).map((factor, idx) => {
                  const isRisk = factor.direction === "risk_elevating";
                  return (
                    <div
                      key={idx}
                      className="px-2 py-1 rounded-lg bg-[#F7FAF9]/70 border border-[#DFEBE8]/70 text-[10.5px] flex items-center justify-between gap-2"
                    >
                      <span className="text-[#082827] font-medium truncate">{factor.label}</span>
                      <span className={`font-mono font-bold shrink-0 ${isRisk ? "text-red-600" : "text-emerald-700"}`}>
                        {isRisk ? "+" : "-"}
                        {Math.abs(factor.impactPercentage).toFixed(1)}%
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="pt-2 border-t border-[#DFEBE8] flex items-center justify-between gap-2 text-[10px] font-mono text-[#5A7470]">
              <span className="truncate min-w-0 flex-1">{classicalEngine.footerLabel || classicalEngine.modelName}</span>
              <span className="text-blue-700 font-bold shrink-0">Classical Baseline</span>
            </div>
          </div>
        </div>
      )}

      {/* QureSight AI Plain-Language Summary + Translation */}
      <div className="p-4 rounded-2xl bg-white border border-[#DFEBE8] shadow-xs space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-[#DFEBE8] pb-2.5">
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-quantum/10 border border-quantum/20 flex items-center justify-center text-quantum">
              <FileText size={14} />
            </div>
            <div>
              <h4 className="text-xs font-bold text-[#082827] uppercase tracking-wider flex items-center gap-1.5">
                <Cpu size={12} className="text-quantum" />
                <span>QureSight AI Clinical Summary</span>
              </h4>
              <p className="text-[10.5px] text-[#5A7470]">
                {patient.patientName || "Patient"} ({patient.patientId || "QS-001"}) &bull; Consensus: {consensusStatus}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 self-end sm:self-auto">
            {(isLoadingAi || isTranslating || isTyping) && (
              <span className="text-[10px] font-mono text-quantum font-semibold mr-1">
                {isLoadingAi ? "Synthesizing..." : isTranslating ? "Translating..." : "Writing..."}
              </span>
            )}
            <select
              value={selectedLang}
              onChange={(e) => handleTranslate(e.target.value)}
              disabled={isLoadingAi || isTranslating}
              className="px-2 py-1 rounded-lg border border-[#DFEBE8] bg-[#F7FAF9] text-[#082827] text-[11px] font-medium focus:outline-none focus:border-quantum cursor-pointer"
            >
              {AI_SUMMARY_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.flag} {lang.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => handleTranslate(selectedLang)}
              disabled={isLoadingAi || isTranslating}
              className="px-2.5 py-1 rounded-lg bg-[#082827] hover:bg-[#082827]/90 text-white text-[11px] font-medium flex items-center gap-1 cursor-pointer disabled:opacity-50"
            >
              <Languages size={11} className="text-quantum" />
              <span>Translate</span>
            </button>
          </div>
        </div>

        {isLoadingAi && !displayedSummary ? (
          <div className="py-2.5 px-3 rounded-xl bg-[#F7FAF9] border border-[#DFEBE8] flex items-center gap-2 text-xs text-[#5A7470] font-mono">
            <Loader2 size={13} className="animate-spin text-quantum" />
            <span>Synthesizing plain-language diagnostic summary...</span>
          </div>
        ) : (
          <div className="p-3 rounded-xl bg-[#F7FAF9]/70 border border-[#DFEBE8]">
            <p className="text-xs text-[#082827] leading-relaxed whitespace-pre-line">
              {displayedSummary}
              {isTyping && <span className="inline-block w-1.5 h-3.5 ml-1 bg-quantum animate-pulse align-middle" />}
            </p>
          </div>
        )}

        {showPdfButton && (
          <div className="pt-1 flex justify-end">
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#006766] to-[#0A4F46] hover:from-[#005756] hover:to-[#083E37] text-white text-xs font-semibold shadow-sm cursor-pointer transition-all"
            >
              <Download size={13} className="text-[#00B489]" />
              <span>Download 1-Page Clinician Report (.pdf)</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
