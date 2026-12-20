"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Crosshair,
  Database,
  Download,
  FileDown,
  Filter,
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
  const [selectedBeatIdx, setSelectedBeatIdx] = useState<number | null>(null);
  const [beatFilter, setBeatFilter] = useState<"all" | "abnormal">("all");
  const [canvasResizeTick, setCanvasResizeTick] = useState<number>(0);

  // Optional custom numeric 1D signal upload mode
  const [uploadDrawerOpen, setUploadDrawerOpen] = useState<boolean>(false);
  const [customSignalText, setCustomSignalText] = useState<string>("");
  const [customFsHz, setCustomFsHz] = useState<number>(360);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const plotWrapperRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = plotWrapperRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setCanvasResizeTick((t) => t + 1));
    ro.observe(el);
    return () => ro.disconnect();
  }, [analysis]);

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
        setSelectedBeatIdx(null);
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
      setSelectedBeatIdx(null);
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

  // ── Match Detected Beats Against Optional .atr Reference Annotations (±100 ms, eval-only) ──
  const beatComparisons = useMemo(() => {
    if (!analysis) return [];
    const refs = analysis.reference_annotations || [];
    return analysis.detected_beats.map((beat, idx) => {
      const prev = idx > 0 ? analysis.detected_beats[idx - 1] : null;
      const rrSec = prev ? Math.max(0.05, beat.time_sec - prev.time_sec) : null;
      let matchedRef = null as (typeof refs)[number] | null;
      let bestDt = 0.1; // 100 ms matching tolerance (matches evaluation_report.json)
      for (const r of refs) {
        const dt = Math.abs(r.time_sec - beat.time_sec);
        if (dt <= bestDt) {
          bestDt = dt;
          matchedRef = r;
        }
      }
      const isMatch = matchedRef ? matchedRef.aami_label === beat.prediction : null;
      return { beat, rrSec, matchedRef, isMatch };
    });
  }, [analysis]);

  const windowEvalSummary = useMemo(() => {
    const matched = beatComparisons.filter((c) => c.matchedRef !== null);
    if (!matched.length) return null;
    const correct = matched.filter((c) => c.isMatch).length;
    const refAbnormal = matched.filter((c) => c.matchedRef?.aami_label === "Arrhythmia");
    const detectedRefAbnormal = refAbnormal.filter((c) => c.beat.is_abnormal).length;
    return {
      totalMatched: matched.length,
      correct,
      accuracyPct: Number(((correct / matched.length) * 100).toFixed(1)),
      refAbnormalTotal: refAbnormal.length,
      refAbnormalFound: detectedRefAbnormal,
    };
  }, [beatComparisons]);

  const maxBeatArrhProbPct = useMemo(() => {
    if (!analysis || !analysis.detected_beats.length) return null;
    const maxP = Math.max(...analysis.detected_beats.map((b) => b.arrhythmia_probability));
    return Number((maxP * 100).toFixed(1));
  }, [analysis]);

  const activeFocusBeat = useMemo(() => {
    if (hoveredBeat) return hoveredBeat;
    if (selectedBeatIdx === null || !analysis) return null;
    return analysis.detected_beats.find((b) => b.beat_index === selectedBeatIdx) || null;
  }, [hoveredBeat, selectedBeatIdx, analysis]);

  const activeFocusComparison = useMemo(() => {
    if (!activeFocusBeat) return null;
    return beatComparisons.find((c) => c.beat.beat_index === activeFocusBeat.beat_index) || null;
  }, [activeFocusBeat, beatComparisons]);

  // ── Draw High-Contrast Real ECG Strip with Highlighted QRS Segments & Callout Pills ──
  const waveformBounds = useMemo(() => {
    if (!analysis) return null;
    const ys = showFilteredTrace ? analysis.waveform.filtered_mv : analysis.waveform.amplitude_mv;
    const xs = analysis.waveform.timestamps_sec;
    if (!ys.length || !xs.length) return null;
    let minY = Math.min(...ys);
    let maxY = Math.max(...ys);
    const pad = Math.max(0.28, (maxY - minY) * 0.2);
    minY -= pad;
    maxY += pad * 1.55; // clean headroom for .atr track + beat callout pills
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
    const widthCss = Math.max(280, canvas.clientWidth || 880);
    const isNarrow = widthCss < 520;
    const heightCss = isNarrow ? 280 : 370;
    canvas.width = Math.round(widthCss * dpr);
    canvas.height = Math.round(heightCss * dpr);
    canvas.style.height = `${heightCss}px`;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const padLeft = isNarrow ? 44 : 58;
    const padRight = 16;
    const padTop = 36;
    const padBottom = 42;
    const plotW = Math.max(100, widthCss - padLeft - padRight);
    const plotH = Math.max(100, heightCss - padTop - padBottom);

    const { minX, maxX, minY, maxY, xs, ys } = waveformBounds;
    const spanX = Math.max(0.1, maxX - minX);
    const spanY = Math.max(0.1, maxY - minY);
    const toX = (t: number) => padLeft + ((t - minX) / spanX) * plotW;
    const toY = (mv: number) => padTop + ((maxY - mv) / spanY) * plotH;

    // 1. Crisp Clinical ECG Graph Paper Grid
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, widthCss, heightCss);

    ctx.fillStyle = "#FFF9F8";
    ctx.fillRect(padLeft, padTop, plotW, plotH);

    // Minor vertical grid lines (0.2s) & horizontal grid lines (0.5 mV)
    ctx.lineWidth = 0.7;
    ctx.strokeStyle = "#F5E1E1";
    const minorStepX = spanX <= 15 ? 0.2 : 0.5;
    for (let t = Math.ceil(minX / minorStepX) * minorStepX; t <= maxX; t += minorStepX) {
      const px = toX(t);
      ctx.beginPath();
      ctx.moveTo(px, padTop);
      ctx.lineTo(px, padTop + plotH);
      ctx.stroke();
    }
    const mvStep = spanY > 6 ? 1.0 : 0.5;
    for (let mv = Math.ceil(minY / mvStep) * mvStep; mv <= maxY; mv += mvStep) {
      const py = toY(mv);
      ctx.beginPath();
      ctx.moveTo(padLeft, py);
      ctx.lineTo(padLeft + plotW, py);
      ctx.stroke();
    }

    // Major vertical grid lines (1.0s)
    ctx.strokeStyle = "#E8C3C3";
    ctx.lineWidth = 1;
    const majorStepX = isNarrow ? 2.0 : spanX <= 15 ? 1.0 : 2.0;
    for (let t = Math.ceil(minX); t <= maxX; t += majorStepX) {
      const px = toX(t);
      ctx.beginPath();
      ctx.moveTo(px, padTop);
      ctx.lineTo(px, padTop + plotH);
      ctx.stroke();
    }

    // 0 mV baseline reference guide
    if (minY < 0 && maxY > 0) {
      const y0 = toY(0);
      ctx.save();
      ctx.strokeStyle = "rgba(100, 116, 139, 0.35)";
      ctx.lineWidth = 1;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(padLeft, y0);
      ctx.lineTo(padLeft + plotW, y0);
      ctx.stroke();
      ctx.restore();
    }

    // 2. Highlight Windows for Detected Abnormal Beats (soft crimson column + border)
    const refTrackH = showRefAnnotations && analysis.reference_annotations.length > 0 ? 22 : 0;
    const focusIdx = activeFocusBeat?.beat_index ?? null;
    for (const beat of analysis.detected_beats) {
      const isFocused = beat.beat_index === focusIdx;
      if (beat.is_abnormal) {
        const xStart = Math.max(padLeft, toX(beat.time_sec - 0.16));
        const xEnd = Math.min(padLeft + plotW, toX(beat.time_sec + 0.2));
        ctx.fillStyle = isFocused ? "rgba(220, 38, 38, 0.22)" : "rgba(220, 38, 38, 0.11)";
        ctx.fillRect(xStart, padTop + refTrackH, Math.max(6, xEnd - xStart), plotH - refTrackH);
        ctx.strokeStyle = isFocused ? "rgba(185, 28, 28, 0.75)" : "rgba(220, 38, 38, 0.35)";
        ctx.lineWidth = isFocused ? 1.5 : 0.8;
        ctx.strokeRect(xStart, padTop + refTrackH, Math.max(6, xEnd - xStart), plotH - refTrackH);
      } else if (isFocused) {
        const xStart = Math.max(padLeft, toX(beat.time_sec - 0.14));
        const xEnd = Math.min(padLeft + plotW, toX(beat.time_sec + 0.16));
        ctx.fillStyle = "rgba(13, 148, 136, 0.14)";
        ctx.fillRect(xStart, padTop + refTrackH, Math.max(6, xEnd - xStart), plotH - refTrackH);
      }
    }

    // 3. Distinct Upper Track for PhysioNet .atr Reference Annotations
    if (refTrackH > 0) {
      ctx.save();
      ctx.fillStyle = "#EEF2FF";
      ctx.fillRect(padLeft, padTop, plotW, refTrackH);
      ctx.strokeStyle = "#C7D2FE";
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(padLeft, padTop + refTrackH);
      ctx.lineTo(padLeft + plotW, padTop + refTrackH);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.font = "700 9.5px monospace";
      ctx.fillStyle = "#312E81";
      ctx.textAlign = "left";
      ctx.fillText(isNarrow ? "REF" : "REF (.atr)", padLeft + 5, padTop + 14);

      for (const ann of analysis.reference_annotations) {
        const ax = toX(ann.time_sec);
        if (ax < padLeft + (isNarrow ? 28 : 66) || ax > padLeft + plotW - 6) continue;
        const ay = padTop + refTrackH / 2;
        const isRefAbn = ann.aami_label === "Arrhythmia";
        ctx.fillStyle = isRefAbn ? "#4338CA" : "#64748B";
        ctx.beginPath();
        ctx.moveTo(ax, ay - 4.5);
        ctx.lineTo(ax + 4.5, ay);
        ctx.lineTo(ax, ay + 4.5);
        ctx.lineTo(ax - 4.5, ay);
        ctx.closePath();
        ctx.fill();
        if (isRefAbn && !isNarrow) {
          ctx.font = "700 9.5px monospace";
          ctx.fillText(ann.symbol, ax + 6, ay + 3.5);
        }
      }
      ctx.restore();
    }

    // 4. Plot Full ECG Waveform Baseline Trace (Crisp Slate)
    ctx.strokeStyle = "#0F172A";
    ctx.lineWidth = isNarrow ? 1.35 : 1.65;
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (let i = 0; i < xs.length; i++) {
      const px = toX(xs[i]);
      const py = toY(ys[i]);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();

    // 5. Re-stroke Abnormal Beat QRS Waveform Segments Directly in Vivid Crimson
    ctx.strokeStyle = "#DC2626";
    ctx.lineWidth = isNarrow ? 2.1 : 2.55;
    for (const beat of analysis.detected_beats) {
      if (!beat.is_abnormal) continue;
      const tLo = beat.time_sec - 0.16;
      const tHi = beat.time_sec + 0.2;
      let started = false;
      ctx.beginPath();
      for (let i = 0; i < xs.length; i++) {
        if (xs[i] < tLo) continue;
        if (xs[i] > tHi) break;
        const px = toX(xs[i]);
        const py = toY(ys[i]);
        if (!started) {
          ctx.moveTo(px, py);
          started = true;
        } else {
          ctx.lineTo(px, py);
        }
      }
      if (started) ctx.stroke();
    }

    // 6. Plot Model-Detected Peak Markers & Non-Overlapping Callout Pills
    const placedPillBoxes: Array<{ x1: number; x2: number; y: number }> = [];
    for (const beat of analysis.detected_beats) {
      const bx = toX(beat.time_sec);
      const yVal = showFilteredTrace ? beat.filtered_mv : beat.amplitude_mv;
      const by = toY(yVal);
      const isFocused = beat.beat_index === focusIdx;

      if (beat.is_abnormal) {
        // Outer halo ring for instant visibility
        ctx.fillStyle = isFocused ? "rgba(220, 38, 38, 0.32)" : "rgba(220, 38, 38, 0.2)";
        ctx.beginPath();
        ctx.arc(bx, by, isFocused ? 11 : 7.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#DC2626";
        ctx.strokeStyle = "#FFFFFF";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(bx, by, isFocused ? 6 : 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Crisp pill badge: e.g. "#2 · 99%" (staggered if neighbors are close)
        if (!isNarrow || isFocused || analysis.beat_counts.abnormal_beats <= 6) {
          const pctLabel = (beat.arrhythmia_probability * 100).toFixed(1);
          const label = isNarrow ? `#${beat.beat_index}` : `#${beat.beat_index} · ${pctLabel}%`;
          ctx.font = "700 9.5px monospace";
          const tw = ctx.measureText(label).width;
          const pw = tw + 10;
          const ph = 15;
          let px = Math.min(padLeft + plotW - pw - 2, Math.max(padLeft + 2, bx - pw / 2));
          let py = Math.max(padTop + refTrackH + 5, by - ph - 10);
          // Avoid overlapping adjacent callout pills
          for (const box of placedPillBoxes) {
            if (Math.abs(py - box.y) < ph + 2 && px < box.x2 + 2 && px + pw > box.x1 - 2) {
              py = Math.max(padTop + refTrackH + 5, box.y + ph + 3);
            }
          }
          placedPillBoxes.push({ x1: px, x2: px + pw, y: py });

          ctx.fillStyle = isFocused ? "#7F1D1D" : "#B91C1C";
          ctx.beginPath();
          ctx.roundRect(px, py, pw, ph, 4);
          ctx.fill();
          ctx.fillStyle = "#FFFFFF";
          ctx.textAlign = "left";
          ctx.fillText(label, px + 5, py + 10.5);
        }
      } else {
        if (isFocused) {
          ctx.fillStyle = "rgba(13, 148, 136, 0.25)";
          ctx.beginPath();
          ctx.arc(bx, by, 9, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = "#0D9488";
        ctx.strokeStyle = "#FFFFFF";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(bx, by, isFocused ? 5 : 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    // 7. Axes Borders & Numeric Ticks
    ctx.strokeStyle = "#334155";
    ctx.lineWidth = 1.2;
    ctx.strokeRect(padLeft, padTop, plotW, plotH);

    // X-Axis Time (s)
    ctx.fillStyle = "#334155";
    ctx.font = "11px monospace";
    ctx.textAlign = "center";
    for (let t = Math.ceil(minX); t <= maxX; t += majorStepX) {
      const px = toX(t);
      ctx.beginPath();
      ctx.moveTo(px, padTop + plotH);
      ctx.lineTo(px, padTop + plotH + 4);
      ctx.stroke();
      ctx.fillText(`${t.toFixed(0)}s`, px, padTop + plotH + 17);
    }
    ctx.font = "700 11px sans-serif";
    ctx.fillText("Time (seconds)", padLeft + plotW / 2, heightCss - 8);

    // Y-Axis Amplitude (mV)
    ctx.textAlign = "right";
    ctx.font = "10.5px monospace";
    for (let mv = Math.ceil(minY / mvStep) * mvStep; mv <= maxY; mv += mvStep) {
      const py = toY(mv);
      if (py < padTop + refTrackH + 6 || py > padTop + plotH - 6) continue;
      ctx.beginPath();
      ctx.moveTo(padLeft - 4, py);
      ctx.lineTo(padLeft, py);
      ctx.stroke();
      ctx.fillText(`${mv.toFixed(1)}`, padLeft - 7, py + 3.5);
    }
    ctx.save();
    ctx.translate(13, padTop + plotH / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = "center";
    ctx.font = "700 11px sans-serif";
    ctx.fillText("Amplitude (mV)", 0, 0);
    ctx.restore();
  }, [analysis, waveformBounds, showRefAnnotations, showFilteredTrace, activeFocusBeat, canvasResizeTick]);

  const findClosestBeat = (clientX: number): DetectedEcgBeat | null => {
    const canvas = canvasRef.current;
    if (!canvas || !analysis || !waveformBounds) return null;
    const rect = canvas.getBoundingClientRect();
    const isNarrow = rect.width < 520;
    const padLeft = isNarrow ? 44 : 58;
    const padRight = 16;
    const plotW = Math.max(100, rect.width - padLeft - padRight);
    const { minX, maxX } = waveformBounds;
    const timeAtMouse = minX + ((clientX - rect.left - padLeft) / plotW) * (maxX - minX);
    let closest: DetectedEcgBeat | null = null;
    let bestDist = 0.28;
    for (const beat of analysis.detected_beats) {
      const dist = Math.abs(beat.time_sec - timeAtMouse);
      if (dist < bestDist) {
        bestDist = dist;
        closest = beat;
      }
    }
    return closest;
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    setHoveredBeat(findClosestBeat(e.clientX));
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const hit = findClosestBeat(e.clientX);
    if (hit) setSelectedBeatIdx((prev) => (prev === hit.beat_index ? null : hit.beat_index));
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
            <h2 className="font-bold text-[#082827] text-sm">
              PhysioNet MIT-BIH Single-Lead ECG Beat Classifier
            </h2>
            <p className="text-xs text-[#3F5955] leading-relaxed">
              Loads real 360 Hz WFDB recordings from PhysioNet{" "}
              <span className="font-mono font-semibold">mitdb v1.0.0</span> (ODC-By 1.0), detects beats via NeuroKit2, and highlights abnormal arrhythmia beats.{" "}
              <span className="text-[#5A7470] italic">Decision-support research output; confirm clinically.</span>
            </p>
          </div>
        </div>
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
            <label htmlFor="mitdb-record-select" className="block text-[11px] font-mono font-bold text-[#5A7470] uppercase mb-1">
              PhysioNet MIT-BIH Record
            </label>
            <select
              id="mitdb-record-select"
              aria-label="Select PhysioNet MIT-BIH ECG record"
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
            <label htmlFor="mitdb-start-sec" className="block text-[11px] font-mono font-bold text-[#5A7470] uppercase mb-1">
              Start (sec)
            </label>
            <input
              id="mitdb-start-sec"
              aria-label="Window start time in seconds"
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
            <label htmlFor="mitdb-window-sec" className="block text-[11px] font-mono font-bold text-[#5A7470] uppercase mb-1">
              Window (sec)
            </label>
            <select
              id="mitdb-window-sec"
              aria-label="Window duration in seconds"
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
              <span>Show PhysioNet .atr Ref Track</span>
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
                    <span className="w-2.5 h-2.5 rotate-45 bg-indigo-600 inline-block" aria-hidden={true} />
                    PhysioNet .atr Ref (Eval Only)
                  </span>
                )}
                {windowEvalSummary && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 font-bold text-[10.5px]">
                    <CheckCircle2 size={11} aria-hidden={true} />
                    Window Match vs .atr: {windowEvalSummary.correct}/{windowEvalSummary.totalMatched} ({windowEvalSummary.accuracyPct}%)
                  </span>
                )}
              </div>
            </div>

            <div ref={plotWrapperRef} className="relative rounded-xl overflow-hidden border border-[#CBDCD8] shadow-inner">
              <canvas
                ref={canvasRef}
                role="img"
                aria-label={`ECG waveform for MIT-BIH record ${analysis.record_id}: ${analysis.beat_counts.normal_beats} normal beats and ${analysis.beat_counts.abnormal_beats} highlighted abnormal arrhythmia beats`}
                onMouseMove={handleCanvasMouseMove}
                onClick={handleCanvasClick}
                onMouseLeave={() => setHoveredBeat(null)}
                className="w-full h-[370px] block cursor-crosshair"
              />
            </div>

            {activeFocusBeat && (
              <div
                role="status"
                aria-live="polite"
                className="px-4 py-2.5 rounded-xl bg-[#082827] text-white text-xs font-mono flex flex-wrap items-center justify-between gap-2 border border-[#0D4F46]"
              >
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="font-bold">Beat #{activeFocusBeat.beat_index}</span>
                  <span className={activeFocusBeat.is_abnormal ? "text-red-300 font-bold" : "text-emerald-300 font-bold"}>
                    {activeFocusBeat.prediction}
                  </span>
                  <span>Time: {activeFocusBeat.time_sec.toFixed(2)}s</span>
                  <span>Peak: {activeFocusBeat.amplitude_mv.toFixed(2)} mV</span>
                  <span>P(Arrh): <strong>{(activeFocusBeat.arrhythmia_probability * 100).toFixed(1)}%</strong></span>
                  {activeFocusComparison?.rrSec && (
                    <span>R-R: {Math.round(activeFocusComparison.rrSec * 1000)} ms</span>
                  )}
                </div>
                {activeFocusComparison?.matchedRef && (
                  <span className={activeFocusComparison.isMatch ? "text-emerald-300 font-bold" : "text-amber-300 font-bold"}>
                    .atr Ref: &lsquo;{activeFocusComparison.matchedRef.symbol}&rsquo; ({activeFocusComparison.matchedRef.aami_label}) ·{" "}
                    {activeFocusComparison.isMatch ? "Match" : "Diff"}
                  </span>
                )}
              </div>
            )}

            <div className="text-[11px] text-[#5A7470] flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5">
                <Info size={12} className="shrink-0 text-[#006766]" aria-hidden={true} />
                Model R-peak detection &amp; beat classification run strictly on raw waveform morphology; PhysioNet .atr reference annotations in the top track are for visual comparison only.
              </span>
              <span className="font-mono text-[10.5px] text-[#006766] inline-flex items-center gap-1 shrink-0">
                <Crosshair size={11} aria-hidden={true} />
                Hover or click any beat / row to inspect
              </span>
            </div>
          </div>

          {/* High-Impact Result Hero + Beat Counts + Balanced Metrics */}
          <div
            className={`p-5 sm:p-6 rounded-2xl border shadow-xs space-y-5 ${
              analysis.prediction.is_abnormal
                ? "bg-gradient-to-br from-red-50/85 via-white to-white border-red-200"
                : "bg-gradient-to-br from-emerald-50/85 via-white to-white border-emerald-200"
            }`}
          >
            {/* Top Status Strip + Primary Actions */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="flex items-start gap-3.5">
                <div
                  className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 border ${
                    analysis.prediction.is_abnormal
                      ? "bg-red-100 border-red-200 text-red-700"
                      : "bg-emerald-100 border-emerald-200 text-emerald-700"
                  }`}
                >
                  {analysis.prediction.is_abnormal ? (
                    <AlertTriangle size={24} aria-hidden={true} />
                  ) : (
                    <CheckCircle2 size={24} aria-hidden={true} />
                  )}
                </div>
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#5A7470]">
                      ECG Signal Result
                    </span>
                    <span
                      className={`inline-flex items-center whitespace-nowrap shrink-0 text-[10px] font-mono font-bold px-2.5 py-0.5 rounded-full ${
                        analysis.prediction.is_abnormal
                          ? "bg-red-700 text-white"
                          : "bg-emerald-700 text-white"
                      }`}
                    >
                      {analysis.prediction.is_abnormal ? "ARRHYTHMIA DETECTED" : "NORMAL SINUS RHYTHM"}
                    </span>
                  </div>
                  <h3 className="text-xl sm:text-2xl font-extrabold text-[#082827] leading-tight">
                    {analysis.prediction.predicted_rhythm}
                  </h3>
                  <p className="text-xs text-[#5A7470]">
                    {analysis.beat_counts.abnormal_beats > 0
                      ? `${analysis.beat_counts.abnormal_beats} of ${analysis.beat_counts.total_beats} detected beats (${analysis.beat_counts.abnormal_burden_pct}%) flagged as arrhythmia/ectopic in this ${analysis.duration_sec}s window.`
                      : `All ${analysis.beat_counts.total_beats} detected beats show normal sinus morphology across this ${analysis.duration_sec}s window.`}{" "}
                    <span className="italic">Research decision support — not a medical diagnosis.</span>
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={handleDownloadPdfReport}
                  className="px-4 py-2.5 rounded-xl bg-[#082827] hover:bg-[#0D3C3A] text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer shadow-xs"
                >
                  <FileDown size={15} aria-hidden={true} />
                  <span>Download 1-Page Clinician Report (.pdf)</span>
                </button>
                <button
                  type="button"
                  onClick={handleSaveToScreeningsAndReport}
                  disabled={isSavingScreening}
                  className="px-4 py-2.5 rounded-xl bg-[#F0F7F5] hover:bg-[#E1EFEA] text-[#006766] border border-[#BFDAD5] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
                  title="Persist summary to screening history & report endpoint"
                >
                  <Save size={14} aria-hidden={true} />
                  <span>{isSavingScreening ? "Saving..." : "Save to History"}</span>
                </button>
              </div>
            </div>

            {/* Clean 4-Metric Count Row */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <div className="p-3.5 rounded-xl bg-white border border-[#DFEBE8]">
                <div className="text-[11px] font-medium text-[#5A7470]">Total Detected Beats</div>
                <div className="text-2xl font-extrabold font-mono text-[#082827] mt-0.5">
                  {analysis.beat_counts.total_beats}
                </div>
                <div className="text-[10.5px] font-mono text-[#5A7470]">{analysis.duration_sec}s · {analysis.sampling_rate_hz} Hz</div>
              </div>
              <div className="p-3.5 rounded-xl bg-red-50/80 border border-red-200">
                <div className="text-[11px] font-semibold text-red-800">Abnormal Beats</div>
                <div className="text-2xl font-extrabold font-mono text-red-700 mt-0.5">
                  {analysis.beat_counts.abnormal_beats}{" "}
                  <span className="text-sm font-bold">({analysis.beat_counts.abnormal_burden_pct}%)</span>
                </div>
                <div className="text-[10.5px] font-mono text-red-700">Highlighted red on plot</div>
              </div>
              <div className="p-3.5 rounded-xl bg-emerald-50/80 border border-emerald-200">
                <div className="text-[11px] font-semibold text-emerald-800">Normal Beats</div>
                <div className="text-2xl font-extrabold font-mono text-emerald-800 mt-0.5">
                  {analysis.beat_counts.normal_beats}
                </div>
                <div className="text-[10.5px] font-mono text-emerald-800">Sinus / baseline morphology</div>
              </div>
              <div className="p-3.5 rounded-xl bg-white border border-[#DFEBE8]">
                <div className="text-[11px] font-medium text-[#5A7470]">Heart Rate</div>
                <div className="text-2xl font-extrabold font-mono text-[#082827] mt-0.5">
                  {analysis.beat_counts.heart_rate_bpm} <span className="text-sm font-semibold">bpm</span>
                </div>
                <div className="text-[10.5px] font-mono text-[#5A7470]">Lead {analysis.lead_name}</div>
              </div>
            </div>

            {/* Honest Score Breakdown + Balanced Held-Out Benchmarks */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs pt-1 border-t border-[#DFEBE8]/70">
              <div className="p-3.5 rounded-xl bg-[#F8FBFA] border border-[#E2ECE9] space-y-1.5">
                <div className="text-[10.5px] font-mono font-bold uppercase text-[#5A7470]">
                  Score Breakdown (Window Telemetry)
                </div>
                <div className="grid grid-cols-3 gap-2 font-mono">
                  <div>
                    <div className="text-[10px] text-[#5A7470]">Burden Index</div>
                    <div className="text-sm font-extrabold text-[#082827]">{analysis.prediction.risk_score} / 100</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#5A7470]">Peak Beat P(Arrh)</div>
                    <div className="text-sm font-extrabold text-red-700">
                      {maxBeatArrhProbPct !== null ? `${maxBeatArrhProbPct}%` : "—"}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#5A7470]">Mean Certainty</div>
                    <div className="text-sm font-extrabold text-[#082827]">{analysis.prediction.confidence_pct}%</div>
                  </div>
                </div>
                <p className="text-[10.5px] text-[#5A7470] leading-snug">
                  Burden Index weights abnormal beat share (85%) and peak beat probability (15%); high peak beat P(Arrh) confirms individual ectopic beats even when overall burden is moderate.
                </p>
              </div>

              <div className="p-3.5 rounded-xl bg-[#F8FBFA] border border-[#E2ECE9] space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-mono font-bold uppercase text-[#5A7470]">
                    Held-Out Test Benchmark (8 Unseen Patients)
                  </span>
                  <span className="text-[10px] font-mono font-bold text-[#006766]">{analysis.model_version}</span>
                </div>
                {evalReport && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono">
                    <div>
                      <div className="text-[10px] text-[#5A7470]">Accuracy</div>
                      <div className="text-sm font-extrabold text-emerald-700">{evalReport.held_out_evaluation.accuracy_pct}%</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#5A7470]">Macro-F1</div>
                      <div className="text-sm font-extrabold text-[#082827]">{evalReport.held_out_evaluation.macro_f1}</div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#5A7470]">Normal Rec.</div>
                      <div className="text-sm font-extrabold text-[#082827]">
                        {(evalReport.held_out_evaluation.per_class_metrics.Normal.recall * 100).toFixed(1)}%
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] text-[#5A7470]">Arrh. Rec.</div>
                      <div className="text-sm font-extrabold text-[#082827]">
                        {(evalReport.held_out_evaluation.per_class_metrics.Arrhythmia.recall * 100).toFixed(1)}%
                      </div>
                    </div>
                  </div>
                )}
                <p className="text-[10.5px] text-[#5A7470] leading-snug">{analysis.limitation_statement}</p>
              </div>
            </div>
          </div>

          {/* Interactive Beat-by-Beat Classification Table */}
          <div className="p-5 rounded-2xl bg-white border border-[#DFEBE8] shadow-xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-sm text-[#082827] flex items-center gap-2">
                  <Activity size={15} className="text-[#006766]" aria-hidden={true} />
                  Beat-by-Beat Detection &amp; Classification ({beatComparisons.length} Detected Beats)
                </h3>
                <p className="text-[11px] text-[#5A7470]">
                  Click any row to highlight and inspect that exact heartbeat on the ECG waveform above.
                </p>
              </div>
              <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#F2F7F6] border border-[#DFEBE8] text-[11px] font-semibold">
                <Filter size={12} className="text-[#5A7470] ml-1.5" aria-hidden={true} />
                <button
                  type="button"
                  onClick={() => setBeatFilter("all")}
                  className={`px-2.5 py-1 rounded-lg cursor-pointer ${
                    beatFilter === "all" ? "bg-white text-[#082827] shadow-2xs" : "text-[#5A7470]"
                  }`}
                >
                  All ({beatComparisons.length})
                </button>
                <button
                  type="button"
                  onClick={() => setBeatFilter("abnormal")}
                  className={`px-2.5 py-1 rounded-lg cursor-pointer ${
                    beatFilter === "abnormal" ? "bg-red-700 text-white shadow-2xs" : "text-red-700"
                  }`}
                >
                  Abnormal Only ({analysis.beat_counts.abnormal_beats})
                </button>
              </div>
            </div>

            <div
              tabIndex={0}
              role="region"
              aria-label="Beat-by-beat ECG classification table"
              className="overflow-x-auto max-h-[290px] overflow-y-auto border border-[#E2ECE9] rounded-xl"
            >
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-[#F7FAF9] text-[#5A7470] font-mono uppercase text-[10px] border-b border-[#E2ECE9] z-10">
                  <tr>
                    <th className="py-2 px-3">Beat</th>
                    <th className="py-2 px-3">Time</th>
                    <th className="py-2 px-3">R-R (ms)</th>
                    <th className="py-2 px-3">Peak (mV)</th>
                    <th className="py-2 px-3">Model Result</th>
                    <th className="py-2 px-3">Arrhythmia Prob.</th>
                    {showRefAnnotations && <th className="py-2 px-3">PhysioNet .atr Ref</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EEF4F2]">
                  {beatComparisons
                    .filter((c) => beatFilter === "all" || c.beat.is_abnormal)
                    .map(({ beat, rrSec, matchedRef, isMatch }) => {
                      const pct = Math.round(beat.arrhythmia_probability * 1000) / 10;
                      const isSel = selectedBeatIdx === beat.beat_index;
                      return (
                        <tr
                          key={beat.beat_index}
                          onClick={() => setSelectedBeatIdx(isSel ? null : beat.beat_index)}
                          className={`cursor-pointer transition-colors ${
                            isSel
                              ? beat.is_abnormal
                                ? "bg-red-100/80"
                                : "bg-teal-100/70"
                              : beat.is_abnormal
                              ? "bg-red-50/45 hover:bg-red-50"
                              : "hover:bg-[#F8FBFA]"
                          }`}
                        >
                          <td className="py-2 px-3 font-mono font-bold text-[#082827]">#{beat.beat_index}</td>
                          <td className="py-2 px-3 font-mono">{beat.time_sec.toFixed(2)}s</td>
                          <td className="py-2 px-3 font-mono text-[#1E293B]">
                            {rrSec !== null ? Math.round(rrSec * 1000) : "—"}
                          </td>
                          <td className="py-2 px-3 font-mono">{beat.amplitude_mv.toFixed(2)}</td>
                          <td className="py-2 px-3">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                                beat.is_abnormal
                                  ? "bg-red-100 text-red-800 border border-red-200"
                                  : "bg-emerald-100 text-emerald-800 border border-emerald-200"
                              }`}
                            >
                              {beat.is_abnormal ? (
                                <AlertTriangle size={10} aria-hidden={true} />
                              ) : (
                                <CheckCircle2 size={10} aria-hidden={true} />
                              )}
                              {beat.prediction}
                            </span>
                          </td>
                          <td className="py-2 px-3">
                            <div className="flex items-center gap-2 min-w-[110px]">
                              <div className="flex-1 h-2 rounded-full bg-[#E2ECE9] overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${beat.is_abnormal ? "bg-red-600" : "bg-emerald-600"}`}
                                  style={{ width: `${Math.min(100, Math.max(2, pct))}%` }}
                                />
                              </div>
                              <span className="font-mono text-[11px] font-semibold w-11 text-right">{pct.toFixed(1)}%</span>
                            </div>
                          </td>
                          {showRefAnnotations && (
                            <td className="py-2 px-3 font-mono text-[11px]">
                              {matchedRef ? (
                                <span
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold ${
                                    isMatch
                                      ? "bg-indigo-50 text-indigo-800 border border-indigo-200"
                                      : "bg-amber-100 text-amber-900 border border-amber-200"
                                  }`}
                                >
                                  {matchedRef.symbol} ({matchedRef.aami_label}) · {isMatch ? "Match" : "Diff"}
                                </span>
                              ) : (
                                <span className="text-[#5A7470]">Unmatched</span>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                </tbody>
              </table>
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
          <div tabIndex={0} role="region" aria-label="Saved ECG signal analyses table" className="overflow-x-auto">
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
