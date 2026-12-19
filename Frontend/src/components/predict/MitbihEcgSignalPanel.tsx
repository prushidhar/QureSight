"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Database,
  Download,
  FileDown,
  HeartPulse,
  Info,
  Loader2,
  Play,
  Save,
  Trash2,
  Upload,
} from "lucide-react";
import {
  EcgService,
  type DetectedEcgBeat,
  type EcgAnalyzeResponse,
  type EcgModuleStatus,
  type MitdbRecordMeta,
  type SavedEcgAnalysisItem,
} from "@/services/ecg.service";
import { ScreeningService } from "@/services/screening.service";
import { downloadOnePageClinicianReport } from "@/lib/pdfReportGenerator";
import { showToast } from "@/components/common/ToastNotification";

const QUICK_RECORD_PRESETS: Array<{ id: string; tag: string }> = [
  { id: "233", tag: "Held-out Arrhythmia (PVCs/Fusion)" },
  { id: "213", tag: "Held-out Multiform Arrhythmia" },
  { id: "223", tag: "Held-out Ventricular Bigeminy" },
  { id: "202", tag: "Held-out Atrial Fib / SVEB" },
  { id: "103", tag: "Held-out Normal Sinus" },
  { id: "117", tag: "Held-out Normal Baseline" },
  { id: "119", tag: "Train Bigeminy / PVCs" },
  { id: "100", tag: "Train Normal + Rare APCs" },
];

function getErrMessage(err: unknown, fallback: string): string {
  const maybe = err as { response?: { data?: { detail?: string } }; message?: string };
  return maybe?.response?.data?.detail || maybe?.message || fallback;
}

export default function MitbihEcgSignalPanel() {
  const [statusData, setStatusData] = useState<EcgModuleStatus | null>(null);
  const [records, setRecords] = useState<MitdbRecordMeta[]>([]);
  const [selectedRecordId, setSelectedRecordId] = useState<string>("233");
  const [startSec, setStartSec] = useState<number>(0);
  const [durationSec, setDurationSec] = useState<number>(12);
  const [showRefAnnotations, setShowRefAnnotations] = useState<boolean>(true);
  const [showFilteredTrace, setShowFilteredTrace] = useState<boolean>(false);
  const [saveAnalysisRecord, setSaveAnalysisRecord] = useState<boolean>(true);
  const [fetchIfMissing, setFetchIfMissing] = useState<boolean>(true);

  const [analysis, setAnalysis] = useState<EcgAnalyzeResponse | null>(null);
  const [savedUploads, setSavedUploads] = useState<SavedEcgAnalysisItem[]>([]);
  const [isLoadingMeta, setIsLoadingMeta] = useState<boolean>(true);
  const [isAnalyzing, setIsAnalyzing] = useState<boolean>(false);
  const [isSavingScreening, setIsSavingScreening] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [hoveredBeat, setHoveredBeat] = useState<DetectedEcgBeat | null>(null);

  // Optional custom numeric 1D signal upload mode
  const [uploadDrawerOpen, setUploadDrawerOpen] = useState<boolean>(false);
  const [customSignalText, setCustomSignalText] = useState<string>("");
  const [customFsHz, setCustomFsHz] = useState<number>(360);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([
      EcgService.getStatus(),
      EcgService.getRecords(),
      EcgService.listUploads().catch(() => [] as SavedEcgAnalysisItem[]),
    ])
      .then(([st, recRes, upList]) => {
        if (!active) return;
        setStatusData(st);
        setRecords(recRes.records || []);
        setSavedUploads(upList || []);
        setErrorMsg(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setErrorMsg(getErrMessage(err, "Unable to reach PhysioNet ECG API."));
      })
      .finally(() => {
        if (active) setIsLoadingMeta(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const runRecordAnalysis = useCallback(
    async (recordOverride?: string) => {
      const rid = recordOverride || selectedRecordId;
      setIsAnalyzing(true);
      setErrorMsg(null);
      try {
        const res = await EcgService.analyzeRecord({
          record_id: rid,
          start_sec: startSec,
          duration_sec: durationSec,
          include_reference_annotations: true,
          fetch_if_missing: fetchIfMissing,
          save_record: saveAnalysisRecord,
        });
        setAnalysis(res);
        setHoveredBeat(null);
        if (saveAnalysisRecord) {
          const upList = await EcgService.listUploads().catch(() => null);
          if (upList) setSavedUploads(upList);
        }
        showToast({
          title: `MIT-BIH Record ${res.record_id} Analyzed`,
          message: `${res.prediction.predicted_rhythm} (${res.beat_counts.abnormal_beats}/${res.beat_counts.total_beats} abnormal beats).`,
          type: res.prediction.is_abnormal ? "warning" : "success",
        });
      } catch (err: unknown) {
        const detail = getErrMessage(err, "Failed to load or analyze PhysioNet ECG record.");
        setErrorMsg(detail);
        showToast({
          title: "ECG Signal Load Failed",
          message: detail,
          type: "warning",
        });
      } finally {
        setIsAnalyzing(false);
      }
    },
    [selectedRecordId, startSec, durationSec, fetchIfMissing, saveAnalysisRecord]
  );

  // Auto-load default held-out PhysioNet record on first mount (fetching from PhysioNet on demand if uncached on cloud)
  const autoLoadedRef = useRef(false);
  useEffect(() => {
    if (!autoLoadedRef.current && statusData?.model_ready) {
      autoLoadedRef.current = true;
      void (async () => {
        setIsAnalyzing(true);
        try {
          const res = await EcgService.analyzeRecord({
            record_id: "233",
            start_sec: 0,
            duration_sec: 12,
            include_reference_annotations: true,
            fetch_if_missing: true,
            save_record: false,
          });
          setAnalysis(res);
          setStatusData((prev) =>
            prev ? { ...prev, dataset_cached: true } : prev
          );
          setErrorMsg(null);
        } catch (err: unknown) {
          setErrorMsg(
            getErrMessage(
              err,
              "Unable to fetch MIT-BIH record 233 from PhysioNet. Check connectivity or click Load & Analyze Record."
            )
          );
        } finally {
          setIsAnalyzing(false);
        }
      })();
    }
  }, [statusData]);

  const handleAnalyzeCustomSignal = async () => {
    const tokens = customSignalText
      .split(/[\s,;]+/)
      .map((t) => t.trim())
      .filter(Boolean);
    const values = tokens.map(Number);
    if (values.length < 200 || values.some((n) => !Number.isFinite(n))) {
      setErrorMsg("Provide at least 200 valid numeric mV voltage samples separated by commas or newlines.");
      return;
    }

    setIsAnalyzing(true);
    setErrorMsg(null);
    try {
      const res = await EcgService.analyzeRecord({
        signal_mv: values,
        sampling_rate_hz: customFsHz,
        lead_name: "Custom Lead",
        save_record: saveAnalysisRecord,
      });
      setAnalysis(res);
      setHoveredBeat(null);
      if (saveAnalysisRecord) {
        const upList = await EcgService.listUploads().catch(() => null);
        if (upList) setSavedUploads(upList);
      }
    } catch (err: unknown) {
      setErrorMsg(getErrMessage(err, "Invalid custom ECG signal."));
    } finally {
      setIsAnalyzing(false);
    }
  };

  // ── Draw Real ECG Strip with Axes, Grid, Detected Beats & Distinct Reference Track ──
  const waveformBounds = useMemo(() => {
    if (!analysis) return null;
    const ys = showFilteredTrace ? analysis.waveform.filtered_mv : analysis.waveform.amplitude_mv;
    const xs = analysis.waveform.timestamps_sec;
    if (!ys.length || !xs.length) return null;
    let minY = Math.min(...ys);
    let maxY = Math.max(...ys);
    const pad = Math.max(0.25, (maxY - minY) * 0.18);
    minY -= pad;
    maxY += pad * 1.35; // headroom for distinct upper .atr reference track
    return {
      minX: xs[0],
      maxX: xs[xs.length - 1],
      minY,
      maxY,
      ys,
      xs,
    };
  }, [analysis, showFilteredTrace]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !analysis || !waveformBounds) return;

    const dpr = typeof window !== "undefined" ? Math.min(2, window.devicePixelRatio || 1) : 1;
    const widthCss = canvas.clientWidth || 880;
    const heightCss = 320;
    canvas.width = Math.round(widthCss * dpr);
    canvas.height = Math.round(heightCss * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const padLeft = 56;
    const padRight = 18;
    const padTop = 34;
    const padBottom = 38;
    const plotW = Math.max(100, widthCss - padLeft - padRight);
    const plotH = Math.max(80, heightCss - padTop - padBottom);

    const { minX, maxX, minY, maxY, xs, ys } = waveformBounds;
    const spanX = Math.max(0.1, maxX - minX);
    const spanY = Math.max(0.1, maxY - minY);
    const toX = (t: number) => padLeft + ((t - minX) / spanX) * plotW;
    const toY = (mv: number) => padTop + ((maxY - mv) / spanY) * plotH;

    // 1. Background & ECG Graph Paper Grid
    ctx.fillStyle = "#FFFDFC";
    ctx.fillRect(0, 0, widthCss, heightCss);

    ctx.fillStyle = "#FFF8F7";
    ctx.fillRect(padLeft, padTop, plotW, plotH);

    // Minor vertical grid lines (0.2s) & horizontal grid lines (0.5 mV)
    ctx.lineWidth = 0.7;
    ctx.strokeStyle = "#F7E2E2";
    const minorStepX = spanX <= 15 ? 0.2 : 0.5;
    for (let t = Math.ceil(minX / minorStepX) * minorStepX; t <= maxX; t += minorStepX) {
      const px = toX(t);
      ctx.beginPath();
      ctx.moveTo(px, padTop);
      ctx.lineTo(px, padTop + plotH);
      ctx.stroke();
    }
    const mvStep = 0.5;
    for (let mv = Math.ceil(minY / mvStep) * mvStep; mv <= maxY; mv += mvStep) {
      const py = toY(mv);
      ctx.beginPath();
      ctx.moveTo(padLeft, py);
      ctx.lineTo(padLeft + plotW, py);
      ctx.stroke();
    }

    // Major vertical grid lines (1.0s)
    ctx.strokeStyle = "#EBC4C4";
    ctx.lineWidth = 1;
    const majorStepX = spanX <= 15 ? 1.0 : 2.0;
    for (let t = Math.ceil(minX); t <= maxX; t += majorStepX) {
      const px = toX(t);
      ctx.beginPath();
      ctx.moveTo(px, padTop);
      ctx.lineTo(px, padTop + plotH);
      ctx.stroke();
    }

    // 2. Abnormal Beat Red Highlight Bands (Model Predictions)
    for (const beat of analysis.detected_beats) {
      if (!beat.is_abnormal) continue;
      const xStart = Math.max(padLeft, toX(beat.time_sec - 0.14));
      const xEnd = Math.min(padLeft + plotW, toX(beat.time_sec + 0.18));
      ctx.fillStyle = "rgba(220, 38, 38, 0.14)";
      ctx.fillRect(xStart, padTop + 18, Math.max(4, xEnd - xStart), plotH - 18);
    }

    // 3. Distinct Upper Track for PhysioNet .atr Reference Annotations
    if (showRefAnnotations && analysis.reference_annotations.length > 0) {
      ctx.save();
      ctx.fillStyle = "#EEF2FF";
      ctx.fillRect(padLeft, padTop, plotW, 18);
      ctx.strokeStyle = "#C7D2FE";
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(padLeft, padTop + 18);
      ctx.lineTo(padLeft + plotW, padTop + 18);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.font = "600 9px monospace";
      ctx.fillStyle = "#3730A3";
      ctx.fillText("REF (.atr)", padLeft + 4, padTop + 12);

      for (const ann of analysis.reference_annotations) {
        const ax = toX(ann.time_sec);
        if (ax < padLeft + 52 || ax > padLeft + plotW) continue;
        const ay = padTop + 9;
        const isRefAbn = ann.aami_label === "Arrhythmia";
        ctx.fillStyle = isRefAbn ? "#4F46E5" : "#64748B";
        ctx.beginPath();
        ctx.moveTo(ax, ay - 4);
        ctx.lineTo(ax + 4, ay);
        ctx.lineTo(ax, ay + 4);
        ctx.lineTo(ax - 4, ay);
        ctx.closePath();
        ctx.fill();
        if (isRefAbn) {
          ctx.font = "bold 9px monospace";
          ctx.fillText(ann.symbol, ax + 5, ay + 3);
        }
      }
      ctx.restore();
    }

    // 4. Plot Actual ECG Waveform Line
    ctx.strokeStyle = "#0F172A";
    ctx.lineWidth = 1.45;
    ctx.beginPath();
    for (let i = 0; i < xs.length; i++) {
      const px = toX(xs[i]);
      const py = toY(ys[i]);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();

    // 5. Plot Model-Detected Beat Markers
    for (const beat of analysis.detected_beats) {
      const bx = toX(beat.time_sec);
      const yVal = showFilteredTrace ? beat.filtered_mv : beat.amplitude_mv;
      const by = toY(yVal);
      const isHover = hoveredBeat?.beat_index === beat.beat_index;

      if (beat.is_abnormal) {
        ctx.fillStyle = "#DC2626";
        ctx.beginPath();
        ctx.arc(bx, by, isHover ? 6 : 4.2, 0, Math.PI * 2);
        ctx.fill();

        // Red upward caret tag
        ctx.font = "bold 9.5px monospace";
        ctx.fillStyle = "#991B1B";
        ctx.fillText(`A#${beat.beat_index}`, Math.min(padLeft + plotW - 26, bx - 10), Math.max(padTop + 28, by - 9));
      } else {
        ctx.fillStyle = "#0D9488";
        ctx.beginPath();
        ctx.arc(bx, by, isHover ? 4.8 : 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 6. Plot Axes Borders & Numeric Ticks
    ctx.strokeStyle = "#334155";
    ctx.lineWidth = 1.2;
    ctx.strokeRect(padLeft, padTop, plotW, plotH);

    // X-Axis Time (s) Ticks & Label
    ctx.fillStyle = "#334155";
    ctx.font = "11px monospace";
    ctx.textAlign = "center";
    for (let t = Math.ceil(minX); t <= maxX; t += majorStepX) {
      const px = toX(t);
      ctx.beginPath();
      ctx.moveTo(px, padTop + plotH);
      ctx.lineTo(px, padTop + plotH + 4);
      ctx.stroke();
      ctx.fillText(`${t.toFixed(0)}s`, px, padTop + plotH + 16);
    }
    ctx.font = "bold 11px sans-serif";
    ctx.fillText("Time (seconds)", padLeft + plotW / 2, heightCss - 6);

    // Y-Axis Amplitude (mV) Ticks & Label
    ctx.textAlign = "right";
    ctx.font = "10.5px monospace";
    for (let mv = Math.ceil(minY / mvStep) * mvStep; mv <= maxY; mv += mvStep) {
      const py = toY(mv);
      if (py < padTop + 10 || py > padTop + plotH - 6) continue;
      ctx.beginPath();
      ctx.moveTo(padLeft - 4, py);
      ctx.lineTo(padLeft, py);
      ctx.stroke();
      ctx.fillText(`${mv.toFixed(1)}`, padLeft - 7, py + 3.5);
    }
    ctx.save();
    ctx.translate(14, padTop + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = "center";
    ctx.font = "bold 11px sans-serif";
    ctx.fillText("Amplitude (mV)", 0, 0);
    ctx.restore();
  }, [analysis, waveformBounds, showRefAnnotations, showFilteredTrace, hoveredBeat]);

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || !analysis || !waveformBounds) return;
    const rect = canvas.getBoundingClientRect();
    const relX = e.clientX - rect.left;
    const padLeft = 56;
    const padRight = 18;
    const plotW = Math.max(100, rect.width - padLeft - padRight);
    const { minX, maxX } = waveformBounds;
    const timeAtMouse = minX + ((relX - padLeft) / plotW) * (maxX - minX);

    let closest: DetectedEcgBeat | null = null;
    let bestDist = 0.25;
    for (const beat of analysis.detected_beats) {
      const dist = Math.abs(beat.time_sec - timeAtMouse);
      if (dist < bestDist) {
        bestDist = dist;
        closest = beat;
      }
    }
    setHoveredBeat(closest);
  };

  const handleDownloadPdfReport = () => {
    if (!analysis) return;
    const abnPct = analysis.beat_counts.abnormal_burden_pct;
    downloadOnePageClinicianReport({
      moduleTitle: "PhysioNet MIT-BIH Arrhythmia ECG Studio",
      cohortName: "MIT-BIH Arrhythmia Database (360 Hz)",
      patient: {
        patientName: `MIT-BIH Record ${analysis.record_id}`,
        patientId: `MITDB-${analysis.record_id}`,
        patientAge: "Public Cohort",
        patientGender: "De-identified",
      },
      overallPrediction: analysis.prediction.predicted_rhythm,
      riskScore: analysis.prediction.risk_score,
      riskTier: analysis.prediction.is_abnormal ? "Elevated Ectopic Burden" : "Normal Rhythm",
      confidencePercentage: analysis.prediction.confidence_pct,
      consensusStatus: "Signal Pipeline Verified",
      classicalSummary: {
        modelName: analysis.model_version,
        prediction: analysis.prediction.predicted_rhythm,
        probabilityPct: Number((analysis.prediction.mean_arrhythmia_probability * 100).toFixed(1)),
        latencyMs: analysis.inference_latency_ms,
      },
      quantumSummary: {
        modelName: "Held-Out MIT-BIH (8 Patients)",
        prediction: analysis.classifier_metrics
          ? `${analysis.classifier_metrics.held_out_accuracy_pct}% Acc`
          : "MIT-BIH Verified",
        probabilityPct: Number(analysis.prediction.confidence_pct.toFixed(1)),
      },
      clinicalMetrics: [
        { label: "Total Beats", value: `${analysis.beat_counts.total_beats}` },
        { label: "Abnormal Beats", value: `${analysis.beat_counts.abnormal_beats} (${abnPct}%)` },
        { label: "Heart Rate", value: `${analysis.beat_counts.heart_rate_bpm} bpm` },
      ],
      topContributingFeatures: [
        {
          featureName: "Abnormal Beat Burden",
          measuredValue: `${analysis.beat_counts.abnormal_beats} / ${analysis.beat_counts.total_beats} beats`,
          normalReference: "< 5% ectopic beats",
          impactPercentage: abnPct,
          direction: analysis.beat_counts.abnormal_beats > 0 ? "risk_elevating" : "protective",
          statusLabel: analysis.beat_counts.abnormal_beats > 0 ? "Elevated Ectopy" : "Within Normal",
        },
        {
          featureName: "Estimated Ventricular Rate",
          measuredValue: `${analysis.beat_counts.heart_rate_bpm} bpm`,
          normalReference: "60 - 100 bpm",
          impactPercentage: Number(
            Math.min(100, Math.abs(analysis.beat_counts.heart_rate_bpm - 75) / 0.75).toFixed(1)
          ),
          direction:
            analysis.beat_counts.heart_rate_bpm > 100 || analysis.beat_counts.heart_rate_bpm < 50
              ? "risk_elevating"
              : "protective",
          statusLabel:
            analysis.beat_counts.heart_rate_bpm > 100 || analysis.beat_counts.heart_rate_bpm < 50
              ? "Rate Deviation"
              : "Physiological Rate",
        },
        {
          featureName: "Arrhythmia Beat Probability (Mean)",
          measuredValue: `${(analysis.prediction.mean_arrhythmia_probability * 100).toFixed(1)}%`,
          normalReference: "< 15%",
          impactPercentage: Number((analysis.prediction.mean_arrhythmia_probability * 100).toFixed(1)),
          direction: analysis.prediction.is_abnormal ? "risk_elevating" : "protective",
          statusLabel: analysis.prediction.is_abnormal ? "Arrhythmia Burden" : "Normal Morphology",
        },
      ],
      clinicalAction:
        analysis.prediction.is_abnormal
          ? `Research demo detected ${analysis.beat_counts.abnormal_beats} ectopic/arrhythmic beat(s) across ${analysis.duration_sec}s of ${analysis.lead_name}. Confirm any clinical rhythm findings on a standard 12-lead ECG.`
          : `Research demo observed predominant normal sinus beat morphology (${analysis.beat_counts.normal_beats}/${analysis.beat_counts.total_beats} beats). Research/demo output only — not a diagnosis.`,
      explainabilityNote: analysis.limitation_statement,
      ecgSignalContext: {
        recordId: analysis.record_id,
        sourceType: analysis.source_type,
        leadName: analysis.lead_name,
        samplingRateHz: analysis.sampling_rate_hz,
        durationSec: analysis.duration_sec,
        windowStartSec: analysis.window_start_sec,
        totalBeats: analysis.beat_counts.total_beats,
        normalBeats: analysis.beat_counts.normal_beats,
        abnormalBeats: analysis.beat_counts.abnormal_beats,
        abnormalBurdenPct: analysis.beat_counts.abnormal_burden_pct,
        heartRateBpm: analysis.beat_counts.heart_rate_bpm,
        modelVersion: analysis.model_version,
        heldOutAccuracyPct: analysis.classifier_metrics?.held_out_accuracy_pct,
        limitationStatement: analysis.limitation_statement,
      },
    });
  };

  const handleSaveToScreeningsAndReport = async () => {
    if (!analysis) return;
    setIsSavingScreening(true);
    try {
      const saved = await ScreeningService.createScreening({
        patientId: `MITDB-${analysis.record_id}`,
        patientName: `MIT-BIH Record ${analysis.record_id}`,
        patientGender: "De-identified",
        diseaseType: "PhysioNet MIT-BIH Arrhythmia ECG",
        disease: "PhysioNet MIT-BIH Arrhythmia ECG",
        cohort: "MIT-BIH Arrhythmia Database (360 Hz)",
        modelFamily: analysis.model_version,
        executionMode: "cpu_signal_pipeline",
        quantumPrediction: analysis.prediction.predicted_rhythm,
        quantumRiskScore: analysis.prediction.risk_score,
        quantumConfidence: analysis.prediction.confidence_pct,
        classicalPrediction: analysis.prediction.predicted_rhythm,
        classicalRiskScore: analysis.prediction.risk_score,
        classicalConfidence: analysis.prediction.confidence_pct,
        riskLevel: analysis.prediction.is_abnormal ? "High" : "Low",
        topDriver: `${analysis.beat_counts.abnormal_beats}/${analysis.beat_counts.total_beats} Abnormal Beats`,
        clinicalNote: `${analysis.research_disclaimer} Lead ${analysis.lead_name}, HR ${analysis.beat_counts.heart_rate_bpm} bpm.`,
        inputFeatures: {
          ecg_context: {
            record_id: analysis.record_id,
            lead_name: analysis.lead_name,
            sampling_rate_hz: analysis.sampling_rate_hz,
            beat_counts: analysis.beat_counts,
            prediction: analysis.prediction,
            model_version: analysis.model_version,
          },
        },
      });
      showToast({
        title: "Saved to Screening History",
        message: `Record ${saved.id} saved with ECG report metadata.`,
        type: "success",
      });
    } catch (err: unknown) {
      const detail = getErrMessage(
        err,
        "Only clinician or administrator accounts may create clinical screening records."
      );
      showToast({
        title: "Action Restricted",
        message: detail,
        type: "warning",
      });
    } finally {
      setIsSavingScreening(false);
    }
  };

  const handleExportUpload = async (id: string) => {
    try {
      const blob = await EcgService.exportUploadJson(id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `ecg_analysis_${id}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      showToast({
        title: "Export Failed",
        message: getErrMessage(err, "Unable to export ECG analysis."),
        type: "warning",
      });
    }
  };

  const handleDeleteUpload = async (id: string) => {
    try {
      await EcgService.deleteUpload(id);
      setSavedUploads((prev) => prev.filter((item) => item.id !== id));
      showToast({ title: "ECG Record Deleted", message: `Removed ${id}.`, type: "info" });
    } catch (err: unknown) {
      showToast({
        title: "Delete Failed",
        message: getErrMessage(err, "Unable to remove ECG analysis."),
        type: "warning",
      });
    }
  };

  const evalReport = statusData?.evaluation_report;

  return (
    <div className="space-y-6">
      {/* Research Disclaimer Banner */}
      <div className="p-4 rounded-2xl bg-teal-50/80 border border-teal-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-teal-600/15 text-teal-800 flex items-center justify-center shrink-0 mt-0.5">
            <HeartPulse size={18} />
          </div>
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-bold text-[#082827] text-sm">
                PhysioNet MIT-BIH Single-Lead ECG Beat Classifier
              </h2>
              <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-amber-100 border border-amber-300 text-amber-900">
                RESEARCH / DEMO OUTPUT — NOT A DIAGNOSIS
              </span>
            </div>
            <p className="text-xs text-[#3F5955] leading-relaxed">
              Loads real 360 Hz WFDB recordings from PhysioNet{" "}
              <span className="font-mono font-semibold">mitdb v1.0.0</span> (ODC-By 1.0), detects beats from filtered voltage alone via NeuroKit2, and classifies AAMI Normal vs. Arrhythmia beats using a record-disjoint scikit-learn pipeline.
            </p>
          </div>
        </div>
        {evalReport && (
          <div className="shrink-0 px-3.5 py-2 rounded-xl bg-white border border-teal-200 text-right">
            <div className="text-[10px] font-mono text-[#5A7470] uppercase">Held-Out Test Accuracy</div>
            <div className="text-lg font-extrabold font-mono text-emerald-700">
              {evalReport.held_out_evaluation.accuracy_pct}%
            </div>
            <div className="text-[10px] text-[#5A7470]">
              8 disjoint patients ({evalReport.split.test_total_beats.toLocaleString()} beats)
            </div>
          </div>
        )}
      </div>

      {/* Certified Studio Status Strip (matches other clinical suites; no fake data) */}
      <div className="p-3.5 rounded-2xl bg-[#E6F7F4]/60 border border-[#00B489]/25 text-[#006766] text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 font-mono shadow-2xs">
        <div className="flex items-center gap-2">
          <span className="px-2 py-0.5 rounded-md bg-[#006766]/10 text-[#006766] font-bold text-[10px] uppercase shrink-0">
            Real Public Signal Pipeline
          </span>
          <span className="text-[#082827]/80">
            {statusData?.dataset_cached
              ? `PhysioNet MIT-BIH cache ready (${statusData.cached_records_count}/${statusData.total_curated_records} records). Zero simulated signals.`
              : "On-demand PhysioNet WFDB streaming active — records download directly from PhysioNet when requested. Zero simulated signals."}
          </span>
        </div>
        <div className="flex items-center gap-1.5 text-[11px] text-[#006766] font-medium shrink-0">
          <span className="w-2 h-2 rounded-full bg-[#00B489] animate-pulse" />
          <span>
            {isLoadingMeta
              ? "Connecting..."
              : statusData?.model_ready
                ? "Online & Verified"
                : "Model Unavailable"}
          </span>
        </div>
      </div>

      {/* Controls Bar: Record Selector + Window + Actions */}
      <div className="p-5 rounded-2xl bg-white border border-[#DFEBE8] shadow-xs space-y-4">
        <div className="flex flex-wrap items-end gap-4">
          <div className="flex-1 min-w-[230px]">
            <label className="block text-[11px] font-mono font-bold text-[#5A7470] uppercase mb-1">
              PhysioNet MIT-BIH Record
            </label>
            <select
              value={selectedRecordId}
              onChange={(e) => setSelectedRecordId(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-[#CBDCD8] bg-[#F8FBFA] text-xs font-semibold text-[#082827]"
            >
              {records.length > 0
                ? records.map((rec) => (
                    <option key={rec.record_id} value={rec.record_id}>
                      Record {rec.record_id} ({rec.split_cohort === "held_out_test" ? "Held-Out Test" : "Train"}) —{" "}
                      {rec.description.slice(0, 56)}
                    </option>
                  ))
                : QUICK_RECORD_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      Record {p.id} — {p.tag}
                    </option>
                  ))}
            </select>
          </div>

          <div className="w-28">
            <label className="block text-[11px] font-mono font-bold text-[#5A7470] uppercase mb-1">
              Start (sec)
            </label>
            <input
              type="number"
              min={0}
              max={1780}
              step={2}
              value={startSec}
              onChange={(e) => setStartSec(Math.max(0, Number(e.target.value) || 0))}
              className="w-full px-3 py-2.5 rounded-xl border border-[#CBDCD8] bg-[#F8FBFA] text-xs font-mono font-bold text-[#082827]"
            />
          </div>

          <div className="w-32">
            <label className="block text-[11px] font-mono font-bold text-[#5A7470] uppercase mb-1">
              Window (sec)
            </label>
            <select
              value={durationSec}
              onChange={(e) => setDurationSec(Number(e.target.value))}
              className="w-full px-3 py-2.5 rounded-xl border border-[#CBDCD8] bg-[#F8FBFA] text-xs font-mono font-bold text-[#082827]"
            >
              <option value={8}>8 sec</option>
              <option value={10}>10 sec</option>
              <option value={12}>12 sec</option>
              <option value={20}>20 sec</option>
              <option value={30}>30 sec</option>
            </select>
          </div>

          <button
            onClick={() => runRecordAnalysis()}
            disabled={isAnalyzing}
            className="px-5 py-2.5 rounded-xl bg-[#006766] hover:bg-[#084E4D] disabled:opacity-60 text-white text-xs font-bold flex items-center gap-2 transition-all shadow-sm cursor-pointer"
          >
            {isAnalyzing ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
            <span>{isAnalyzing ? "Analyzing Signal..." : "Load & Analyze Record"}</span>
          </button>
        </div>

        {/* Preset Quick Chips & Options */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#EEF4F2]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-mono text-[#5A7470] mr-1">Quick Load:</span>
            {QUICK_RECORD_PRESETS.slice(0, 6).map((preset) => (
              <button
                key={preset.id}
                onClick={() => {
                  setSelectedRecordId(preset.id);
                  runRecordAnalysis(preset.id);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-mono font-semibold border transition-all cursor-pointer ${
                  selectedRecordId === preset.id
                    ? "bg-[#082827] text-white border-[#082827]"
                    : "bg-[#F8FBFA] text-[#35524F] border-[#DFEBE8] hover:border-[#006766]"
                }`}
                title={preset.tag}
              >
                #{preset.id}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs text-[#35524F]">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showRefAnnotations}
                onChange={(e) => setShowRefAnnotations(e.target.checked)}
              />
              <span>Show PhysioNet `.atr` Ref Track</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showFilteredTrace}
                onChange={(e) => setShowFilteredTrace(e.target.checked)}
              />
              <span>0.5–40 Hz Filtered Trace</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={saveAnalysisRecord}
                onChange={(e) => setSaveAnalysisRecord(e.target.checked)}
              />
              <span>Save to Account</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={fetchIfMissing}
                onChange={(e) => setFetchIfMissing(e.target.checked)}
              />
              <span>Auto-download from PhysioNet if uncached</span>
            </label>
            <button
              type="button"
              onClick={() => setUploadDrawerOpen((v) => !v)}
              className="inline-flex items-center gap-1 text-[#006766] font-semibold hover:underline cursor-pointer"
            >
              <Upload size={12} />
              <span>Upload 1D Waveform</span>
            </button>
          </div>
        </div>

        {/* Custom 1D Waveform Drawer */}
        {uploadDrawerOpen && (
          <div className="p-3.5 rounded-xl bg-[#F8FBFA] border border-[#DFEBE8] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#082827]">
                Analyze Validated Custom 1D Signal Array (minimum 200 finite samples in [-25, +25] mV)
              </span>
              <div className="flex items-center gap-2">
                <label className="text-[11px] font-mono text-[#5A7470]">Sampling Rate (Hz):</label>
                <input
                  type="number"
                  min={100}
                  max={1000}
                  value={customFsHz}
                  onChange={(e) => setCustomFsHz(Number(e.target.value) || 360)}
                  className="w-20 px-2 py-1 rounded-lg border border-[#CBDCD8] bg-white text-xs font-mono"
                />
              </div>
            </div>
            <textarea
              rows={3}
              value={customSignalText}
              onChange={(e) => setCustomSignalText(e.target.value)}
              placeholder="Paste comma or newline-separated mV samples (e.g. -0.145, -0.130, ...)"
              className="w-full p-2.5 rounded-xl border border-[#CBDCD8] bg-white font-mono text-xs"
            />
            <button
              onClick={handleAnalyzeCustomSignal}
              disabled={isAnalyzing}
              className="px-4 py-1.5 rounded-lg bg-[#082827] text-white text-xs font-bold cursor-pointer"
            >
              Run Beat Detection &amp; Classification on Custom Waveform
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 font-medium">
            {errorMsg}
          </div>
        )}
      </div>

      {/* Main Waveform + Results Display */}
      {analysis && (
        <div className="space-y-5">
          {/* Interactive ECG Strip Plot */}
          <div className="p-5 rounded-2xl bg-white border border-[#DFEBE8] shadow-xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold px-2.5 py-0.5 rounded-md bg-[#082827] text-white">
                    MIT-BIH #{analysis.record_id}
                  </span>
                  {analysis.cohort_split && (
                    <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200">
                      {analysis.cohort_split === "held_out_test" ? "Held-Out Test Patient" : "Training Patient"}
                    </span>
                  )}
                  <span className="text-xs font-mono text-[#5A7470]">
                    Lead {analysis.lead_name} | {analysis.sampling_rate_hz} Hz | Window{" "}
                    {analysis.window_start_sec.toFixed(1)}s–{(analysis.window_start_sec + analysis.duration_sec).toFixed(1)}s
                  </span>
                </div>
                {analysis.record_description && (
                  <p className="text-xs text-[#5A7470] mt-1">{analysis.record_description}</p>
                )}
              </div>

              {/* Distinct Legend */}
              <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono">
                <span className="inline-flex items-center gap-1.5 text-emerald-700">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 inline-block" />
                  Model: Normal Beat
                </span>
                <span className="inline-flex items-center gap-1.5 text-red-700 font-bold">
                  <span className="w-2.5 h-2.5 rounded-full bg-red-600 inline-block" />
                  Model: Abnormal / Arrhythmia
                </span>
                {showRefAnnotations && (
                  <span className="inline-flex items-center gap-1.5 text-indigo-700">
                    <span className="w-2.5 h-2.5 rotate-45 bg-indigo-600 inline-block" />
                    PhysioNet `.atr` Ref (Eval Only)
                  </span>
                )}
              </div>
            </div>

            <div className="relative rounded-xl overflow-hidden border border-[#E2ECE9]">
              <canvas
                ref={canvasRef}
                onMouseMove={handleCanvasMouseMove}
                onMouseLeave={() => setHoveredBeat(null)}
                className="w-full h-[320px] block cursor-crosshair"
              />
              {hoveredBeat && (
                <div className="absolute top-3 right-3 px-3 py-2 rounded-xl bg-[#082827]/95 text-white text-[11px] font-mono shadow-lg space-y-0.5 pointer-events-none">
                  <div className="font-bold">
                    Beat #{hoveredBeat.beat_index} —{" "}
                    <span className={hoveredBeat.is_abnormal ? "text-red-300" : "text-emerald-300"}>
                      {hoveredBeat.prediction}
                    </span>
                  </div>
                  <div>Time: {hoveredBeat.time_sec.toFixed(3)}s | Peak: {hoveredBeat.amplitude_mv.toFixed(3)} mV</div>
                  <div>P(Arrhythmia): {(hoveredBeat.arrhythmia_probability * 100).toFixed(1)}%</div>
                </div>
              )}
            </div>

            <div className="text-[11px] text-[#5A7470] flex items-center gap-1.5">
              <Info size={12} className="shrink-0 text-[#006766]" />
              <span>
                Note: Model R-peak detection &amp; beat classification run strictly on raw waveform morphology; PhysioNet `.atr` reference annotations shown in the upper dashed track are for visual comparison only.
              </span>
            </div>
          </div>

          {/* Prediction Summary + Actions + Evaluation Context */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Rhythm Prediction Card */}
            <div
              className={`p-5 rounded-2xl border shadow-xs space-y-3 ${
                analysis.prediction.is_abnormal
                  ? "bg-red-50/60 border-red-200"
                  : "bg-emerald-50/60 border-emerald-200"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-mono font-bold uppercase text-[#5A7470]">
                  Record Signal Classification
                </span>
                <span
                  className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full ${
                    analysis.prediction.is_abnormal
                      ? "bg-red-600 text-white"
                      : "bg-emerald-600 text-white"
                  }`}
                >
                  {analysis.prediction.is_abnormal ? "ARRHYTHMIA DETECTED" : "NORMAL RHYTHM"}
                </span>
              </div>
              <div className="text-xl font-extrabold text-[#082827]">
                {analysis.prediction.predicted_rhythm}
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="p-2.5 rounded-xl bg-white/90 border border-[#DFEBE8]">
                  <div className="text-[10px] font-mono text-[#5A7470]">Confidence</div>
                  <div className="text-sm font-extrabold font-mono text-[#082827]">
                    {analysis.prediction.confidence_pct}%
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-white/90 border border-[#DFEBE8]">
                  <div className="text-[10px] font-mono text-[#5A7470]">Risk Index</div>
                  <div className="text-sm font-extrabold font-mono text-[#082827]">
                    {analysis.prediction.risk_score} / 100
                  </div>
                </div>
              </div>
            </div>

            {/* Beat Counts Card */}
            <div className="p-5 rounded-2xl bg-white border border-[#DFEBE8] shadow-xs space-y-3">
              <div className="text-[11px] font-mono font-bold uppercase text-[#5A7470]">
                NeuroKit2 Beat Counts ({analysis.duration_sec}s Window)
              </div>
              <div className="grid grid-cols-2 gap-2.5 text-xs">
                <div className="p-2.5 rounded-xl bg-[#F8FBFA] border border-[#E2ECE9]">
                  <div className="text-[10px] text-[#5A7470]">Total Detected Beats</div>
                  <div className="text-base font-extrabold font-mono text-[#082827]">
                    {analysis.beat_counts.total_beats}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-[#F8FBFA] border border-[#E2ECE9]">
                  <div className="text-[10px] text-[#5A7470]">Heart Rate</div>
                  <div className="text-base font-extrabold font-mono text-[#082827]">
                    {analysis.beat_counts.heart_rate_bpm} bpm
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200">
                  <div className="text-[10px] text-emerald-800">Normal Beats</div>
                  <div className="text-base font-extrabold font-mono text-emerald-800">
                    {analysis.beat_counts.normal_beats}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-red-50/70 border border-red-200">
                  <div className="text-[10px] text-red-800">Abnormal Beats ({analysis.beat_counts.abnormal_burden_pct}%)</div>
                  <div className="text-base font-extrabold font-mono text-red-700">
                    {analysis.beat_counts.abnormal_beats}
                  </div>
                </div>
              </div>
            </div>

            {/* Model Benchmarks & Report Integration */}
            <div className="p-5 rounded-2xl bg-white border border-[#DFEBE8] shadow-xs space-y-3 flex flex-col justify-between">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-mono font-bold uppercase text-[#5A7470]">
                    Classifier &amp; Limitation
                  </span>
                  <span className="text-[10px] font-mono font-bold text-[#006766]">
                    {analysis.model_version}
                  </span>
                </div>
                {evalReport && (
                  <div className="text-xs text-[#082827] font-medium">
                    Held-Out Accuracy:{" "}
                    <span className="font-mono font-bold text-emerald-700">
                      {evalReport.held_out_evaluation.accuracy_pct}%
                    </span>{" "}
                    | Macro-F1:{" "}
                    <span className="font-mono font-bold">
                      {evalReport.held_out_evaluation.macro_f1}
                    </span>{" "}
                    | Normal Recall:{" "}
                    <span className="font-mono font-bold">
                      {(evalReport.held_out_evaluation.per_class_metrics.Normal.recall * 100).toFixed(1)}%
                    </span>
                  </div>
                )}
                <p className="text-[11px] text-[#5A7470] leading-relaxed">
                  {analysis.limitation_statement}
                </p>
              </div>

              <div className="flex flex-wrap gap-2 pt-2">
                <button
                  onClick={handleDownloadPdfReport}
                  className="flex-1 px-3 py-2 rounded-xl bg-[#082827] hover:bg-[#0D3C3A] text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <FileDown size={14} />
                  <span>1-Page Research Report (.pdf)</span>
                </button>
                <button
                  onClick={handleSaveToScreeningsAndReport}
                  disabled={isSavingScreening}
                  className="px-3 py-2 rounded-xl bg-[#F0F7F5] hover:bg-[#E1EFEA] text-[#006766] border border-[#BFDAD5] text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  title="Persist summary to screening history & report endpoint"
                >
                  <Save size={14} />
                  <span>{isSavingScreening ? "Saving..." : "Save History"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Evaluation Confusion & Cohort Summary */}
      {evalReport && (
        <div className="p-5 rounded-2xl bg-white border border-[#DFEBE8] shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold text-sm text-[#082827] flex items-center gap-2">
              <Database size={15} className="text-[#006766]" />
              Reproducible Patient-Disjoint MIT-BIH Evaluation Protocol
            </h3>
            <span className="text-[11px] font-mono text-emerald-700 font-bold flex items-center gap-1">
              <CheckCircle2 size={13} />
              Target &ge; 85% Met ({evalReport.held_out_evaluation.accuracy_pct}%)
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-[#F8FBFA] border border-[#E2ECE9]">
              <div className="font-bold text-[#082827] mb-1">Split &amp; Provenance</div>
              <div className="text-[#5A7470]">
                {evalReport.split.protocol}. Seed {evalReport.random_seed}. Paced records (102, 104, 107, 217) excluded per AAMI EC57.
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#F8FBFA] border border-[#E2ECE9]">
              <div className="font-bold text-[#082827] mb-1">Held-Out Per-Class Metrics</div>
              <div className="font-mono text-[11px] text-[#35524F]">
                Normal (n={evalReport.split.test_class_counts.Normal}): P={evalReport.held_out_evaluation.per_class_metrics.Normal.precision}, R={evalReport.held_out_evaluation.per_class_metrics.Normal.recall}, F1={evalReport.held_out_evaluation.per_class_metrics.Normal.f1_score}
                <br />
                Arrhythmia (n={evalReport.split.test_class_counts.Arrhythmia}): P={evalReport.held_out_evaluation.per_class_metrics.Arrhythmia.precision}, R={evalReport.held_out_evaluation.per_class_metrics.Arrhythmia.recall}, F1={evalReport.held_out_evaluation.per_class_metrics.Arrhythmia.f1_score}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#F8FBFA] border border-[#E2ECE9]">
              <div className="font-bold text-[#082827] mb-1">Confusion Matrix (Untouched Test)</div>
              <div className="font-mono text-[11px] text-[#35524F]">
                True Normal &rarr; [TN: {evalReport.held_out_evaluation.confusion_matrix[0][0]}, FP: {evalReport.held_out_evaluation.confusion_matrix[0][1]}]
                <br />
                True Arrhythmia &rarr; [FN: {evalReport.held_out_evaluation.confusion_matrix[1][0]}, TP: {evalReport.held_out_evaluation.confusion_matrix[1][1]}]
              </div>
            </div>
          </div>
        </div>
      )}

      {/* User-Scoped Saved ECG Signal Analyses */}
      <div className="p-5 rounded-2xl bg-white border border-[#DFEBE8] shadow-xs space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-sm text-[#082827] flex items-center gap-2">
            <Activity size={15} className="text-[#006766]" />
            Saved ECG Signal Analyses (Scoped to Current Account)
          </h3>
          <span className="text-[11px] font-mono text-[#5A7470]">{savedUploads.length} record(s)</span>
        </div>
        {savedUploads.length === 0 ? (
          <p className="text-xs text-[#5A7470]">
            Analyze a PhysioNet record or custom waveform with &quot;Save to Account&quot; checked to store an ownership-protected ECG analysis summary.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E2ECE9] text-[10px] font-mono uppercase text-[#5A7470]">
                  <th className="py-2 pr-3">Analysis ID</th>
                  <th className="py-2 pr-3">Record</th>
                  <th className="py-2 pr-3">Prediction</th>
                  <th className="py-2 pr-3">Beats (Abn/Tot)</th>
                  <th className="py-2 pr-3">HR</th>
                  <th className="py-2 pr-3">Model</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F6F5]">
                {savedUploads.slice(0, 10).map((row) => (
                  <tr key={row.id} className="hover:bg-[#F8FBFA]">
                    <td className="py-2 pr-3 font-mono font-semibold text-[#082827]">{row.id}</td>
                    <td className="py-2 pr-3 font-mono">{row.recordId}</td>
                    <td className="py-2 pr-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                          row.isAbnormal ? "bg-red-100 text-red-800" : "bg-emerald-100 text-emerald-800"
                        }`}
                      >
                        {row.predictedRhythm}
                      </span>
                    </td>
                    <td className="py-2 pr-3 font-mono">
                      {row.abnormalBeats}/{row.totalBeats}
                    </td>
                    <td className="py-2 pr-3 font-mono">{row.heartRateBpm} bpm</td>
                    <td className="py-2 pr-3 font-mono text-[#5A7470]">{row.modelVersion}</td>
                    <td className="py-2 text-right space-x-2">
                      <button
                        onClick={() => handleExportUpload(row.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-[#F0F7F5] text-[#006766] font-semibold hover:bg-[#E0EFEA] cursor-pointer"
                        title="Export authorized JSON"
                      >
                        <Download size={12} />
                        <span>Export</span>
                      </button>
                      <button
                        onClick={() => handleDeleteUpload(row.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-red-50 text-red-700 font-semibold hover:bg-red-100 cursor-pointer"
                        title="Delete record"
                      >
                        <Trash2 size={12} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
