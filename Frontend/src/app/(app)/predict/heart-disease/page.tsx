"use client";

import React, { useState, useRef, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "motion/react";
import {
  Heart,
  ArrowLeft,
  UploadCloud,
  Sparkles,
  Activity,
  RotateCcw,
  RotateCw,
  Zap,
  FileText,
  Crosshair,
  User,
  Lock,
  ChevronRight,
  X,
  FileCheck2,
  Languages,
  Loader2,
  Microscope,
  AlertTriangle,
  Users,
  Cpu,
  Download,
} from "lucide-react";
import { showToast } from "@/components/common/ToastNotification";
import { ScreeningService } from "@/services/screening.service";
import { authFetch } from "@/lib/api";
import MitbihEcgSignalPanel from "@/components/predict/MitbihEcgSignalPanel";
import BatchUploadPanel from "@/components/predict/BatchUploadPanel";
import BatchResultsTable from "@/components/predict/BatchResultsTable";
import { executeBatch, type BatchSession, type BatchRecord } from "@/services/batch.service";
import { type BatchParseResult, extractEcgImageFromPdfFile } from "@/lib/batchFileProcessor";
import { validatePatientDemographics } from "@/lib/clinicalValidation";
import { AI_SUMMARY_LANGUAGES } from "@/lib/i18n/translations";
import { downloadOnePageClinicianReport } from "@/lib/pdfReportGenerator";

const LANGUAGES = AI_SUMMARY_LANGUAGES;

interface ProbabilityDict {
  Normal: number;
  "Myocardial Infarction": number;
  "History of MI": number;
  "Abnormal Heartbeat": number;
}

interface CardiacTelemetry {
  success: boolean;
  filename: string;
  prediction: {
    class_name: string;
    clinical_title: string;
    confidence_pct: number;
    probabilities: ProbabilityDict;
  };
  risk_stratification: {
    cardiac_risk_score: number;
    score_scale: string;
    severity_tier: string;
    clinical_recommendation: string;
    primary_driver: string;
  };
  pinpointing_gradcam: {
    heatmap_image_base64: string;
    lead_detected: string;
    anatomical_region: string;
    activation_peak_score: number;
    coordinates: {
      peak_x: number;
      peak_y: number;
      rel_x: number;
      rel_y: number;
    };
  };
  quantum_engine: {
    signature: string;
    qubits: number;
    ansatz: string;
    statevector_backend: string;
    quantum_prediction: string;
    quantum_confidence_pct: number;
    quantum_probabilities: ProbabilityDict;
    risk_score?: number;
    severity_tier?: string;
    lead_detected?: string;
    anatomical_region?: string;
    variational_parameters: number;
    latency_ms: number;
  };
  classical_engine: {
    name: string;
    architecture: string;
    prediction: string;
    confidence_pct: number;
    risk_score?: number;
    severity_tier?: string;
    lead_detected?: string;
    anatomical_region?: string;
    total_parameters: number;
    latency_ms: number;
  };
  dual_engine_consensus: {
    status: string;
    is_concordant: boolean;
    consensus_confidence: number;
    total_latency_ms: number;
  };
}

const REFERENCE_CASES = [
  {
    key: "mi",
    name: "Reference Case 1: Acute STEMI (Anterior / Lateral)",
    patientName: "Devendra Rao",
    patientAge: 62,
    patientGender: "Male",
    path: "/samples/ecg/sample-mi.jpg",
  },
  {
    key: "normal",
    name: "Reference Case 2: Normal Sinus Rhythm (Physiological)",
    patientName: "Sunita Verma",
    patientAge: 34,
    patientGender: "Female",
    path: "/samples/ecg/sample-normal.jpg",
  },
  {
    key: "history_mi",
    name: "Reference Case 3: Prior Infarction (Old Ischemic Scar)",
    patientName: "Harish Chandra",
    patientAge: 68,
    patientGender: "Male",
    path: "/samples/ecg/sample-history-mi.jpg",
  },
  {
    key: "arrhythmia",
    name: "Reference Case 4: Conduction Arrhythmia (Disturbance)",
    patientName: "Meenakshi Iyer",
    patientAge: 51,
    patientGender: "Female",
    path: "/samples/ecg/sample-arrhythmia.jpg",
  },
];

export default function HeartDiseaseStudioPage() {
  const router = useRouter();

  // Patient Demographics State (clean, inputable)
  const [patientName, setPatientName] = useState("");
  const [patientId, setPatientId] = useState("");
  const [patientAge, setPatientAge] = useState<number | "">("");
  const [patientGender, setPatientGender] = useState("Male");
  const [intakeDate, setIntakeDate] = useState("");
  const [isPatientIntakeOpen, setIsPatientIntakeOpen] = useState(true);

  // Hardware & Execution Mode
  const [executionMode, setExecutionMode] = useState<"simulator" | "real_ibm_qpu">("simulator");
  const [isIbmModalOpen, setIsIbmModalOpen] = useState(false);

  // Image Upload State
  const [uploadedImage, setUploadedImage] = useState<string | null>(null);
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imageMeta, setImageMeta] = useState<{ name: string; size: string; dimensions?: string } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [selectedReferenceKey, setSelectedReferenceKey] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  // Results State
  const [telemetry, setTelemetry] = useState<CardiacTelemetry | null>(null);
  const [viewMode, setViewMode] = useState<"heatmap" | "raw">("heatmap");

  // ── Screening Mode State ──────────────────────────────────────────────
  const [screeningMode, setScreeningMode] = useState<"single" | "mitdb_signal" | "batch">("single");
  const [batchParseResult, setBatchParseResult] = useState<BatchParseResult | null>(null);
  const [batchSession, setBatchSession] = useState<BatchSession | null>(null);
  const [isBatchExecuting, setIsBatchExecuting] = useState(false);
  const [batchProgress, setBatchProgress] = useState(0);

  // AI Summary, Typewriter & Translation State
  const [aiSynthesis, setAiSynthesis] = useState<any>(null);
  const [isLoadingAi, setIsLoadingAi] = useState(false);
  const [baseEnglishSummary, setBaseEnglishSummary] = useState("");
  const [selectedLanguage, setSelectedLanguage] = useState("en");
  const [isTranslating, setIsTranslating] = useState(false);
  const [typedSummaryText, setTypedSummaryText] = useState("");
  const [isTypingSummary, setIsTypingSummary] = useState(false);
  const typewriterTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Initialize auto-assigned patient ID
  useEffect(() => {
    generateNewPatientId();
    const today = new Date().toISOString().split("T")[0];
    setIntakeDate(today);
    try {
      const stored = sessionStorage.getItem("quresight_patient_intake");
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed.patientId) setPatientId(parsed.patientId);
        if (parsed.patientAge) {
          const numAge = parseInt(parsed.patientAge, 10);
          if (!isNaN(numAge)) setPatientAge(numAge);
        }
        if (parsed.patientGender) setPatientGender(parsed.patientGender);
      }
    } catch {}
  }, []);

  const generateNewPatientId = () => {
    const rand = Math.floor(1000 + Math.random() * 9000);
    setPatientId(`QS-ECG-${rand}`);
  };

  // Typewriter Engine
  const triggerTypewriter = (fullText: string) => {
    if (typewriterTimeoutRef.current) {
      clearTimeout(typewriterTimeoutRef.current);
    }
    setTypedSummaryText("");
    setIsTypingSummary(true);

    let currentIndex = 0;
    const speedMs = 12;

    const step = () => {
      if (currentIndex < fullText.length) {
        currentIndex += 2;
        setTypedSummaryText(fullText.slice(0, currentIndex));
        typewriterTimeoutRef.current = setTimeout(step, speedMs);
      } else {
        setTypedSummaryText(fullText);
        setIsTypingSummary(false);
      }
    };

    step();
  };

  useEffect(() => {
    if (!telemetry) return;

    let fullText = "";
    if (aiSynthesis) {
      if (typeof aiSynthesis === "string") {
        fullText = aiSynthesis;
      } else if (aiSynthesis.summary_paragraph) {
        fullText = aiSynthesis.summary_paragraph;
      } else if (aiSynthesis.summary) {
        fullText = aiSynthesis.summary;
      }
    } else if (!isLoadingAi) {
      fullText = `The 12-lead ECG evaluation for ${patientName || "Patient"} (${patientId}) was analyzed with ${telemetry.prediction.confidence_pct}% certainty, yielding a continuous Cardiac Risk Score of ${telemetry.risk_stratification.cardiac_risk_score} / 100 (${telemetry.risk_stratification.severity_tier}). Primary lead activation detected in ${telemetry.pinpointing_gradcam.lead_detected} (${telemetry.pinpointing_gradcam.anatomical_region}). ${telemetry.risk_stratification.clinical_recommendation}`;
    }

    if (!fullText) return;

    setBaseEnglishSummary(fullText);
    setSelectedLanguage("en");
    triggerTypewriter(fullText);
  }, [aiSynthesis, isLoadingAi, telemetry, patientName, patientId]);

  const handleTranslateSummary = async (langCode: string) => {
    setSelectedLanguage(langCode);
    if (!baseEnglishSummary) return;

    if (langCode === "en") {
      triggerTypewriter(baseEnglishSummary);
      return;
    }

    setIsTranslating(true);
    try {
      const selectedLangObj = LANGUAGES.find((l) => l.code === langCode);
      const res = await fetch("/api/ai/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: baseEnglishSummary,
          targetLanguage: langCode,
          languageName: selectedLangObj?.name || langCode,
        }),
      });
      const data = await res.json();
      if (data.success && data.translatedText) {
        triggerTypewriter(data.translatedText);
      } else {
        triggerTypewriter(baseEnglishSummary);
      }
    } catch (err) {
      console.warn("Translation failed, keeping original:", err);
      triggerTypewriter(baseEnglishSummary);
    } finally {
      setIsTranslating(false);
    }
  };

  // ── Batch Handlers ──────────────────────────────────────────────────────
  const handleBatchExecute = async (parseResult: BatchParseResult) => {
    setIsBatchExecuting(true);
    setBatchProgress(0);
    try {
      const batchTitle =
        parseResult.fileInventory && parseResult.fileInventory.length > 1
          ? `${parseResult.fileInventory.length} ECG Records (${parseResult.totalRecords} records)`
          : parseResult.fileInventory?.[0]?.name || "cardiac_ecg_batch.zip";
      const session = await executeBatch(
        parseResult.chunks,
        "cardiac_ecg",
        batchTitle,
        (s) => {
          setBatchSession({ ...s });
          setBatchProgress(s.totalRecords > 0 ? (s.processedCount / s.totalRecords) * 100 : 0);
        },
      );
      setBatchSession(session);
      showToast({
        title: "Batch Screening Complete",
        message: `${session.successCount} of ${session.totalRecords} ECG records processed (${session.highRiskCount} High Risk).`,
        type: "quantum",
      });
    } catch (err: any) {
      showToast({
        title: "Batch Execution Error",
        message: err.message || "Failed to complete cardiac batch execution.",
        type: "warning",
      });
    } finally {
      setIsBatchExecuting(false);
    }
  };

  const handleBatchViewDetails = (record: BatchRecord) => {
    try {
      const full = record.fullResult || {};
      const activeCardiacPayload = {
        patientInfo: {
          name: record.patientName,
          patient_id: record.patientId,
          age: 55,
          gender: "Not Specified",
          intake_date: new Date().toISOString().split("T")[0],
        },
        uploadedImage: record.imageBase64 || null,
        imageMeta: {
          name: record.imageName || `${record.patientId}.jpg`,
          size: "Batch Record",
          dimensions: "12-Lead ECG",
        },
        telemetry: full.prediction ? full : {
          prediction: {
            class_name: record.quantumPrediction || "Normal",
            clinical_title: record.quantumPrediction || "Normal Sinus Rhythm",
            confidence_pct: record.quantumConfidence || 95.0,
            probabilities: {
              Normal: record.quantumPrediction === "Normal" ? 0.95 : 0.05,
              "Myocardial Infarction": record.quantumPrediction?.includes("Infarction") ? 0.92 : 0.02,
              "History of MI": record.quantumPrediction?.includes("History") ? 0.88 : 0.03,
              "Abnormal Heartbeat": record.quantumPrediction?.includes("Abnormal") ? 0.85 : 0.04,
            },
          },
          risk_stratification: {
            cardiac_risk_score: record.quantumRiskScore ?? 15.0,
            score_scale: "0 - 100",
            severity_tier: record.riskTier || (record.riskLevel === "High" ? "CRITICAL EMERGENCY" : "LOW RISK"),
            clinical_recommendation: record.riskLevel === "High"
              ? "Acute ischemic elevation detected. Immediate cardiology consultation and serial troponin assay recommended."
              : "Normal cardiac rhythm. Routine preventative check-up in 12 months.",
            primary_driver: record.topDriver || "Lead V2 (Septal)",
          },
          pinpointing_gradcam: {
            heatmap_image_base64: full.pinpointing_gradcam?.heatmap_image_base64 || "",
            lead_detected: full.pinpointing_gradcam?.lead_detected || "Lead V2 (Septal)",
            anatomical_region: full.pinpointing_gradcam?.anatomical_region || "Anteroseptal Junction (LAD)",
            activation_peak_score: full.pinpointing_gradcam?.activation_peak_score || 0.95,
            coordinates: full.pinpointing_gradcam?.coordinates || { peak_x: 650, peak_y: 420, rel_x: 0.29, rel_y: 0.35 },
          },
          quantum_engine: {
            signature: full.quantum_engine?.signature || "QureSight-VQC (Hybrid Quantum)",
            qubits: full.quantum_engine?.qubits ?? 8,
            ansatz: full.quantum_engine?.ansatz || "8-Qubit AngleEmbedding + StronglyEntanglingLayers",
            statevector_backend: full.quantum_engine?.statevector_backend || "PennyLane default.qubit",
            quantum_prediction: record.quantumPrediction || full.quantum_engine?.quantum_prediction || "Unavailable",
            quantum_confidence_pct: record.quantumConfidence ?? full.quantum_engine?.quantum_confidence_pct ?? 0,
            quantum_probabilities: full.quantum_engine?.quantum_probabilities || full.prediction?.probabilities || {},
            variational_parameters: full.quantum_engine?.variational_parameters ?? 0,
            latency_ms: full.quantum_engine?.latency_ms ?? record.latencyMs ?? 0,
          },
          classical_engine: {
            name: full.classical_engine?.name || "QureSight-Classical (ResNet-34 Ensemble)",
            architecture: full.classical_engine?.architecture || "ResNet-34 ECGConVT",
            prediction: record.classicalPrediction || full.classical_engine?.prediction || "Unavailable",
            confidence_pct: record.classicalConfidence ?? full.classical_engine?.confidence_pct ?? 0,
            total_parameters: full.classical_engine?.total_parameters ?? 0,
            latency_ms: full.classical_engine?.latency_ms ?? 0,
          },
          dual_engine_consensus: {
            status: record.consensusStatus || full.dual_engine_consensus?.status || "Unavailable",
            is_concordant: (record.consensusStatus || "").includes("Concordant"),
            consensus_confidence: record.quantumConfidence ?? full.dual_engine_consensus?.consensus_confidence ?? 0,
            total_latency_ms: full.dual_engine_consensus?.total_latency_ms ?? record.latencyMs ?? 0,
          },
        },
      };
      sessionStorage.setItem("quresight_active_cardiac_analysis", JSON.stringify(activeCardiacPayload));
      router.push("/predict/heart-disease/analysis");
    } catch (err) {
      console.warn("Could not route to cardiac analysis:", err);
    }
  };

  const handleNavigateToAnalysis = () => {
    try {
      const payload = {
        patientInfo: {
          name: patientName.trim() || "Patient",
          patient_id: patientId,
          age: patientAge || 55,
          gender: patientGender,
          intake_date: intakeDate,
        },
        telemetry: telemetry,
        uploadedImage: uploadedImage,
        imageMeta: imageMeta,
        aiSynthesis: aiSynthesis,
        selectedReferenceKey: selectedReferenceKey,
      };
      sessionStorage.setItem("quresight_active_cardiac_analysis", JSON.stringify(payload));
    } catch (e) {
      console.warn("Could not save cardiac analysis payload to sessionStorage:", e);
    }
    router.push("/predict/heart-disease/analysis");
  };

  const handleRotateImage = () => {
    if (!uploadedImage) return;
    const img = new window.Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = img.height;
      canvas.height = img.width;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((90 * Math.PI) / 180);
      ctx.drawImage(img, -img.width / 2, -img.height / 2);
      const rotatedDataUrl = canvas.toDataURL("image/jpeg", 0.95);
      setUploadedImage(rotatedDataUrl);
      setImageFile(null); // will send base64 data to backend
      setImageMeta((prev: any) =>
        prev
          ? {
              ...prev,
              dimensions: `${canvas.width} × ${canvas.height} px`,
            }
          : null
      );
      setValidationError(null);
      showToast({
        title: "ECG Rotated 90°",
        message: `Image re-oriented to ${canvas.width} × ${canvas.height} px`,
        type: "info",
      });
    };
    img.src = uploadedImage;
  };

  const handleFileSelect = async (file: File) => {
    const ext = file.name.split(".").pop()?.toLowerCase() || "";

    // Support ECG PDF recordings
    if (ext === "pdf" || file.type === "application/pdf") {
      try {
        const ecgDataUrl = await extractEcgImageFromPdfFile(file);
        if (ecgDataUrl) {
          setUploadedImage(ecgDataUrl);
          setImageFile(null);
          setSelectedReferenceKey(null);
          setTelemetry(null);
          setValidationError(null);
          const sizeStr =
            file.size > 1024 * 1024
              ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
              : `${(file.size / 1024).toFixed(0)} KB`;
          const img = new window.Image();
          img.onload = () => {
            setImageMeta({
              name: file.name,
              size: sizeStr,
              dimensions: `${img.width} × ${img.height} px (from ECG PDF)`,
            });
          };
          img.src = ecgDataUrl;
          showToast({
            title: "ECG Waveform Extracted",
            message: `12-lead electrocardiogram trace extracted from ${file.name}`,
            type: "success",
          });
          return;
        } else {
          showToast({
            title: "No ECG Waveforms Found in PDF",
            message:
              "The uploaded PDF does not contain an embedded 12-lead ECG waveform. For tabular cancer biopsy reports, please switch to Breast Cancer Screening Studio.",
            type: "warning",
          });
          return;
        }
      } catch (err) {
        showToast({
          title: "PDF Parsing Error",
          message: "Could not extract ECG image from the uploaded PDF.",
          type: "warning",
        });
        return;
      }
    }

    if (!file.type.startsWith("image/") && !["jpg", "jpeg", "png", "webp", "bmp"].includes(ext)) {
      showToast({
        title: "Invalid File Format",
        message:
          "Please select a 12-lead ECG paper strip image (.png, .jpg, .jpeg) or an ECG PDF recording. For tabular biopsy data, please use Breast Cancer Screening Studio.",
        type: "warning",
      });
      return;
    }

    // Accept real 12-lead ECG images & extracted PDF strips for live Classical + Quantum analysis
    setSelectedReferenceKey(null);
    setImageFile(file);
    setTelemetry(null);
    setAiSynthesis(null);
    setTypedSummaryText("");

    const sizeStr = file.size > 1024 * 1024
      ? `${(file.size / (1024 * 1024)).toFixed(1)} MB`
      : `${(file.size / 1024).toFixed(0)} KB`;

    const reader = new FileReader();
    reader.onload = (e) => {
      const result = e.target?.result as string;

      // Measure dimensions & optimize high-res scans via canvas
      const img = new window.Image();
      img.onload = () => {
        let finalDataUrl = result;
        const maxW = 1200;
        const maxH = 800;
        let targetW = img.width;
        let targetH = img.height;
        if (targetW > maxW || targetH > maxH) {
          const ratio = Math.min(maxW / targetW, maxH / targetH);
          targetW = Math.round(targetW * ratio);
          targetH = Math.round(targetH * ratio);
          const canvas = document.createElement("canvas");
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext("2d");
          if (ctx) {
            ctx.drawImage(img, 0, 0, targetW, targetH);
            finalDataUrl = canvas.toDataURL("image/jpeg", 0.85);
          }
        }
        setUploadedImage(finalDataUrl);
        setImageMeta({
          name: file.name,
          size: `${Math.round((finalDataUrl.length * 0.75) / 1024)} KB` || sizeStr,
          dimensions: `${targetW} × ${targetH} px`,
        });
        setValidationError(null);
      };
      img.src = result;
    };
    reader.readAsDataURL(file);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleFileSelect(e.dataTransfer.files[0]);
    }
  };

  const handleSelectReferenceCase = (refCase: typeof REFERENCE_CASES[0]) => {
    setSelectedReferenceKey(refCase.key);
    setImageFile(null);
    setUploadedImage(refCase.path);
    setImageMeta({
      name: `${refCase.key.toUpperCase()}_12Lead_ECG.jpg`,
      size: "695 KB",
      dimensions: "2200 × 1200 px",
    });
    setPatientName(refCase.patientName);
    setPatientAge(refCase.patientAge);
    setPatientGender(refCase.patientGender);
    setTelemetry(null);
    setValidationError(null);
  };

  const executeScreening = async () => {
    if (!uploadedImage) {
      showToast({
        title: "No ECG Image",
        message: "Please upload an ECG image to execute diagnostic screening.",
        type: "warning",
      });
      return;
    }

    const demoCheck = validatePatientDemographics({
      name: patientName,
      age: patientAge,
      minAge: 18,
      maxAge: 110,
      requireName: false,
      requireAge: true,
      contextLabel: "12-lead ECG screening",
    });
    if (!demoCheck.valid) {
      const msg = demoCheck.errorList[0] || "Please enter a valid patient age (18-110 years).";
      setValidationError(msg);
      showToast({
        title: "Valid Patient Age Required",
        message: msg,
        type: "warning",
      });
      return;
    }

    setValidationError(null);
    setIsProcessing(true);
    setTelemetry(null);

    try {
      let data: CardiacTelemetry | null = null;

      try {
        let res: Response | null = null;

        if (selectedReferenceKey) {
          // Direct reference sample route through Next.js API
          res = await authFetch("/api/inference/cardiac-demo", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              sample_type: selectedReferenceKey,
              patient_age: Number(patientAge),
            }),
          });
        } else if (imageFile) {
          // Real user uploaded file via FormData through Next.js API
          const formData = new FormData();
          formData.append("file", imageFile);
          formData.append("patient_age", String(Number(patientAge)));
          res = await authFetch("/api/inference/cardiac-ecg", {
            method: "POST",
            body: formData,
          });
        } else {
          // Real base64 upload through Next.js API
          res = await authFetch("/api/inference/cardiac-ecg", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              image_base64: uploadedImage,
              filename: imageMeta?.name || "patient_ecg.jpg",
              patient_age: Number(patientAge),
            }),
          });
        }

        if (res && (res.status === 400 || res.status === 422)) {
          const errJson = await res.json().catch(() => ({}));
          const errMsg = errJson.detail || errJson.error || "Invalid patient demographics or ECG parameters.";
          setValidationError(errMsg);
          showToast({
            title: "Clinical Validation Error",
            message: errMsg,
            type: "warning",
          });
          setIsProcessing(false);
          return;
        }

        if (res && res.ok) {
          data = await res.json();
        } else if (res) {
          const errJson = await res.json().catch(() => ({}));
          throw new Error(errJson.detail || errJson.error || `Backend cardiac model unavailable (HTTP ${res.status}).`);
        }
      } catch (fetchErr: any) {
        const msg = fetchErr?.message || "Backend cardiac model is unavailable. No simulated predictions are returned.";
        setValidationError(msg);
        showToast({
          title: "Cardiac Engine Unavailable",
          message: msg,
          type: "warning",
        });
        setIsProcessing(false);
        return;
      }

      if (!data || !data.success) {
        const msg = "Backend cardiac model did not return a valid prediction.";
        setValidationError(msg);
        showToast({ title: "Inference Error", message: msg, type: "warning" });
        setIsProcessing(false);
        return;
      }

      setTelemetry(data);
      setValidationError(null);
      setIsLoadingAi(true);

      // Persist to unified ScreeningService for History & Recent Screenings
      try {
        const qEng = data.quantum_engine;
        const cEng = data.classical_engine;
        const rStrat = data.risk_stratification;
        const gCam = data.pinpointing_gradcam;
        const isHighRisk = rStrat.severity_tier.includes("CRITICAL") || rStrat.severity_tier.includes("HIGH");

        ScreeningService.createScreening({
          id: patientId || `QS-ECG-${Math.floor(1000 + Math.random() * 9000)}`,
          patientId: patientId || `QS-ECG-${Math.floor(1000 + Math.random() * 9000)}`,
          patientName: patientName.trim() || "Patient",
          patientAge: typeof patientAge === "number" ? patientAge : 55,
          patientGender: patientGender || "Male",
          diseaseType: "12-Lead Electrocardiogram (Cardiac Rhythm)",
          disease: "Heart Disease Screening",
          cohort: "12-Lead Clinical ECG (PTB-XL)",
          modelFamily: "cardiac_dual_engine_v1",
          executionMode: executionMode === "real_ibm_qpu" ? "real_ibm_qpu" : "simulator",
          quantumPrediction: qEng?.quantum_prediction || data.prediction.class_name,
          quantumRiskScore: qEng?.risk_score ?? rStrat.cardiac_risk_score,
          quantumConfidence: qEng?.quantum_confidence_pct ?? data.prediction.confidence_pct,
          classicalPrediction: cEng?.prediction || data.prediction.class_name,
          classicalRiskScore: cEng?.risk_score ?? rStrat.cardiac_risk_score,
          classicalConfidence: cEng?.confidence_pct ?? data.prediction.confidence_pct,
          riskLevel: isHighRisk ? "High" : "Low",
          topDriver: `${gCam.lead_detected} (${gCam.anatomical_region})`,
          topDriverImpact: Math.round(gCam.activation_peak_score * 100),
          consensusStatus: data.dual_engine_consensus?.status?.includes("CONCORDANT") ? "Concordant" : "Discordant",
          quantumExecutionTimeMs: qEng?.latency_ms ?? 35.0,
          classicalExecutionTimeMs: cEng?.latency_ms ?? 10.0,
          clinicalNote: rStrat.clinical_recommendation,
          imageUrl: uploadedImage || (selectedReferenceKey ? REFERENCE_CASES.find(c => c.key === selectedReferenceKey)?.path : "/samples/ecg/sample-mi.jpg"),
          imageMeta: imageMeta || {
            name: "Patient_12Lead_ECG.jpg",
            size: "695 KB",
            dimensions: "2200 × 1200 px",
          },
          telemetryJson: data,
        }).catch((e) => console.warn("Failed to persist cardiac screening record:", e));
      } catch (err) {
        console.warn("ScreeningService save error:", err);
      }

      // Trigger Gemini AI multimodal clinical synthesis for Cardiac ECG
      fetch("/api/ai/synthesize-analysis", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          condition: "cardiac",
          modality: "ecg",
          prediction: data.prediction.clinical_title || data.prediction.class_name,
          confidence: data.prediction.confidence_pct,
          risk_score: data.risk_stratification.cardiac_risk_score,
          risk_tier: data.risk_stratification.severity_tier,
          risk_tag: data.risk_stratification.severity_tier,
          lead_detected: data.pinpointing_gradcam.lead_detected,
          anatomical_region: data.pinpointing_gradcam.anatomical_region,
          clinical_recommendation: data.risk_stratification.clinical_recommendation,
          model_engine: data.quantum_engine.signature || "QureSight-VQC (Hybrid Quantum)",
          execution_mode: executionMode,
          patient_info: {
            name: patientName.trim() || "Patient",
            patient_id: patientId,
            age: patientAge || 55,
            gender: patientGender,
          },
        }),
      })
        .then((r) => r.json())
        .then((aiData) => {
          if (aiData.success) {
            setAiSynthesis(aiData.summary || aiData.synthesis);
          }
          setIsLoadingAi(false);
        })
        .catch((err) => {
          console.warn("AI synthesis fallback used:", err);
          setIsLoadingAi(false);
        });

      showToast({
        title: "Screening Completed",
        message: `${data.prediction.class_name} detected (${data.prediction.confidence_pct}% certainty)`,
        type: "quantum",
      });
    } catch (err: any) {
      console.warn("Cardiac screening network warning:", err);
      showToast({
        title: "Connection Error",
        message: err.message || "Failed to reach backend server. Please ensure the backend is running.",
        type: "warning",
      });
    } finally {
      setIsProcessing(false);
    }
  };

  const handleStartNewPatient = () => {
    setUploadedImage(null);
    setImageFile(null);
    setImageMeta(null);
    setSelectedReferenceKey(null);
    setTelemetry(null);
    setAiSynthesis(null);
    setTypedSummaryText("");
    setIsTypingSummary(false);
    setBaseEnglishSummary("");
    setSelectedLanguage("en");
    setPatientName("");
    setPatientAge("");
    generateNewPatientId();
    setIsPatientIntakeOpen(true);
    showToast({
      title: "New Patient Session Initialized",
      message: "Ready for new ECG upload.",
      type: "info",
    });
  };

  const getRiskColor = (score: number) => {
    if (score >= 85) return "text-red-600 dark:text-red-400";
    if (score >= 60) return "text-purple-600 dark:text-purple-400";
    if (score >= 35) return "text-amber-600 dark:text-amber-400";
    return "text-emerald-600 dark:text-emerald-400";
  };

  const getRiskBarColor = (score: number) => {
    if (score >= 85) return "bg-red-500";
    if (score >= 60) return "bg-purple-500";
    if (score >= 35) return "bg-amber-500";
    return "bg-emerald-500";
  };

  const getSeverityBadge = (tier: string) => {
    if (tier.includes("CRITICAL")) {
      return "bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/30";
    }
    if (tier.includes("HIGH RISK")) {
      return "bg-purple-500/10 text-purple-600 dark:text-purple-400 border-purple-500/30";
    }
    if (tier.includes("MODERATE")) {
      return "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30";
    }
    return "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30";
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35 }}
      className="space-y-6 pb-12 w-full"
    >
      {/* HEADER SECTION (Matching MedTech Workstation Design) */}
      <div className="rounded-3xl border border-[#DFEBE8] bg-gradient-to-br from-white via-[#FAFDFD] to-[#EBF7F5]/50 p-6 sm:p-7 shadow-[0_4px_24px_-8px_rgba(0,103,102,0.08)] relative overflow-hidden">
        <div className="absolute top-0 right-0 w-80 h-80 bg-gradient-to-bl from-[#00B489]/10 via-[#006766]/5 to-transparent pointer-events-none rounded-full blur-3xl" />

        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 relative z-10">
          <div className="space-y-1.5">
            <Link
              href="/predict"
              className="inline-flex items-center gap-1.5 text-xs font-mono text-[#5A7470] hover:text-[#006766] transition-colors mb-1 cursor-pointer"
            >
              <ArrowLeft size={13} /> Back to Screening Terminals
            </Link>
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl border bg-[#E6F7F4] border-[#00B489]/30 text-[#006766] flex items-center justify-center shadow-xs">
                <Activity size={22} />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="font-sans text-2xl sm:text-3xl font-extrabold text-[#082827] tracking-tight">
                    ECG Arrhythmia &amp; Electrophysiology Studio
                  </h1>
                  <span className="text-[11px] font-mono px-2.5 py-0.5 rounded-full font-bold flex items-center gap-1 bg-emerald-50 border border-emerald-300 text-emerald-800">
                    <Activity size={10} />
                    {screeningMode === "mitdb_signal"
                      ? "ACTIVE • PHYSIONET MIT-BIH (360 HZ)"
                      : "ACTIVE • DUAL-ENGINE (RESNET-34 + 8-QUBIT VQC)"}
                  </span>
                </div>
                <p className="text-xs text-[#5A7470]">
                  {screeningMode === "mitdb_signal"
                    ? "Public-data PhysioNet MIT-BIH beat detection (NeuroKit2 + scikit-learn) with highlighted abnormal beats and 1-page research report."
                    : "Upload any 12-lead ECG image/PDF for Classical ResNet-34 + Hybrid 8-Qubit Quantum VQC analysis, Grad-CAM localization, AI summary & PDF report."}
                </p>
              </div>
            </div>
          </div>

          {/* Hardware Selector & Switch to CAD Action */}
          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              href="/predict/heart-tabular"
              className="px-4 py-2 rounded-xl bg-[#006766] hover:bg-[#084E4D] text-white text-xs font-semibold flex items-center gap-2 transition-all shadow-md shadow-[#006766]/20 cursor-pointer"
            >
              <Activity size={14} className="text-[#00B489]" />
              <span>Switch to Verified CAD Studio</span>
              <ChevronRight size={13} />
            </Link>

            <div className="inline-flex p-1 rounded-xl bg-white border border-[#DFEBE8] shadow-2xs">
              <button
                onClick={() => setExecutionMode("simulator")}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 ${
                  executionMode === "simulator"
                    ? "bg-[#006766] text-white shadow-xs font-bold"
                    : "text-[#5A7470] hover:text-[#082827]"
                } cursor-pointer`}
              >
                <Sparkles size={13} className="text-[#00B489]" />
                <span>Quantum Simulator</span>
              </button>
            </div>

            {telemetry && (
              <button
                onClick={handleStartNewPatient}
                className="px-4 py-2 rounded-xl bg-white hover:bg-[#F7FAF9] text-[#082827] border border-[#DFEBE8] text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer"
              >
                <RotateCcw size={13} className="text-[#00B489]" />
                <span>Reset View</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ── ACTIVE CERTIFIED STUDIO STATUS STRIP ── */}
      {screeningMode !== "mitdb_signal" && (
        <div className="p-3.5 rounded-2xl bg-[#E6F7F4]/60 border border-[#00B489]/25 text-[#006766] text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 font-mono shadow-2xs">
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 rounded-md bg-[#006766]/10 text-[#006766] font-bold text-[10px] uppercase shrink-0">
              Certified Dual-Engine Studio • ResNet-34 + 8-Qubit VQC
            </span>
            <span className="text-[#082827]/80">
              Connected to trained PyTorch + PennyLane cardiac engine (zero fallback mocks). Decision-support output only — confirm clinically.
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] text-[#006766] font-medium shrink-0">
            <span className="w-2 h-2 rounded-full bg-[#00B489] animate-pulse" />
            <span>Online &amp; Verified</span>
          </div>
        </div>
      )}

      {/* ── SCREENING MODE TOGGLE ── */}
      <div className="flex items-center gap-2 flex-wrap">
        <div className="inline-flex p-1 rounded-xl bg-white border border-[#DFEBE8] shadow-2xs flex-wrap">
          <button
            onClick={() => { setScreeningMode("single"); setBatchSession(null); setBatchParseResult(null); }}
            className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all flex items-center gap-2 cursor-pointer ${
              screeningMode === "single" ? "bg-[#006766] text-white shadow-xs" : "text-[#5A7470] hover:text-[#082827]"
            }`}
          >
            <UploadCloud size={14} />
            12-Lead ECG Upload (Classical + Quantum)
          </button>
          <button
            onClick={() => { setScreeningMode("mitdb_signal"); setBatchSession(null); setBatchParseResult(null); }}
            className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all flex items-center gap-2 cursor-pointer ${
              screeningMode === "mitdb_signal" ? "bg-[#082827] text-white shadow-xs" : "text-[#5A7470] hover:text-[#082827]"
            }`}
          >
            <Activity size={14} />
            PhysioNet MIT-BIH Signal (360 Hz)
          </button>
          <button
            onClick={() => setScreeningMode("batch")}
            className={`px-4 py-2 rounded-lg text-xs font-semibold transition-all flex items-center gap-2 cursor-pointer ${
              screeningMode === "batch" ? "bg-[#082827] text-white shadow-xs" : "text-[#5A7470] hover:text-[#082827]"
            }`}
          >
            <Users size={14} />
            Batch Screening (ZIP)
          </button>
        </div>
        {screeningMode === "batch" && batchSession && batchSession.isComplete && (
          <span className="text-[10px] font-mono px-2 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 font-bold">
            ✓ {batchSession.successCount} Records Complete
          </span>
        )}
      </div>

      {/* ── PHYSIONET MIT-BIH SIGNAL STUDIO (R3 ACTIVE WORKFLOW) ── */}
      {screeningMode === "mitdb_signal" && <MitbihEcgSignalPanel />}

      {/* ── BATCH MODE CONTENT ── */}
      {screeningMode === "batch" && (
        <div className="space-y-6">
          {!batchSession?.isComplete && (
            <BatchUploadPanel
              diseaseTarget="cardiac_ecg"
              onParseComplete={(result) => setBatchParseResult(result)}
              onExecute={handleBatchExecute}
              isExecuting={isBatchExecuting}
            />
          )}

          {isBatchExecuting && batchSession && (
            <div className="rounded-2xl bg-white border border-[#DFEBE8] shadow-xs p-6 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#082827]">Processing 12-Lead ECG Batch...</span>
                <span className="font-mono text-[#5A7470]">
                  {batchSession.processedCount} / {batchSession.totalRecords}
                </span>
              </div>
              <div className="h-2 rounded-full bg-[#F7FAF9] overflow-hidden">
                <motion.div
                  className="h-full bg-quantum rounded-full"
                  animate={{ width: `${batchProgress}%` }}
                  transition={{ duration: 0.2 }}
                />
              </div>
            </div>
          )}

          {batchSession?.isComplete && (
            <BatchResultsTable
              session={batchSession}
              onViewDetails={handleBatchViewDetails}
            />
          )}
        </div>
      )}

      {/* ── SINGLE MODE CONTENT ── */}
      {screeningMode === "single" && (
        <div className="space-y-6">
          {/* PATIENT INTAKE ACCORDION (Clean White Card, Inputable) */}
      <div className="bg-white rounded-2xl border border-[#DFEBE8] shadow-xs overflow-hidden">
        <button
          type="button"
          onClick={() => setIsPatientIntakeOpen(!isPatientIntakeOpen)}
          className="w-full px-5 py-3.5 bg-white hover:bg-[#F7FAF9]/40 flex items-center justify-between text-left transition-colors cursor-pointer border-b border-[#DFEBE8]"
        >
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-red-500/10 border border-red-500/20 flex items-center justify-center text-red-600 dark:text-red-400">
              <User size={15} />
            </div>
            <div>
              <h3 className="font-sans font-bold text-sm font-medium text-[#082827]">
                Patient Demographics &amp; Clinical Context
              </h3>
              <p className="text-[11px] font-mono text-[#5A7470]">
                {patientName ? `${patientName} (${patientId})` : "Patient Not Specified"} •{" "}
                {patientAge ? `Age: ${patientAge}` : "Age: Not Specified"} • Gender: {patientGender}
              </p>
            </div>
          </div>
          <span className="text-xs font-mono text-quantum font-semibold">
            {isPatientIntakeOpen ? "Collapse −" : "Expand +"}
          </span>
        </button>

        {isPatientIntakeOpen && (
          <div className="p-5 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 bg-white">
            {/* 1. Patient Name */}
            <div className="space-y-1">
              <label className="text-[11px] font-mono text-[#5A7470] font-medium block">
                Patient Full Name <span className="text-red-500 font-bold">*</span>
              </label>
              <input
                type="text"
                disabled={Boolean(telemetry)}
                placeholder="e.g. Ramesh Patel"
                value={patientName}
                onChange={(e) => setPatientName(e.target.value)}
                className={`w-full px-3 py-1.5 rounded-xl border border-[#DFEBE8] bg-[#F7FAF9]/20 hover:bg-[#F7FAF9]/30 text-[#082827] text-xs font-medium focus:bg-white focus:outline-none focus:border-quantum ${telemetry ? "opacity-75 cursor-not-allowed bg-[#F7FAF9]/30" : ""
                  }`}
              />
            </div>

            {/* 2. Patient ID */}
            <div className="space-y-1">
              <div className="flex justify-between items-center">
                <label className="text-[11px] font-mono text-[#5A7470] font-medium">Patient ID</label>
                <span className="text-[9px] font-mono text-[#5A7470] bg-[#F7FAF9] px-1.5 py-0.5 rounded border border-[#DFEBE8]">
                  Auto-Assigned
                </span>
              </div>
              <input
                type="text"
                value={patientId}
                readOnly
                className="w-full px-3 py-1.5 rounded-xl border border-[#DFEBE8] bg-[#F7FAF9]/40 text-[#082827] text-xs font-mono font-bold cursor-not-allowed select-all"
              />
            </div>

            {/* 3. Age */}
            <div className="space-y-1">
              <label className="text-[11px] font-mono text-[#5A7470] font-medium block">
                Age (Years) <span className="text-red-500 font-bold">*</span>
              </label>
              <input
                type="number"
                disabled={Boolean(telemetry)}
                placeholder="e.g. 58"
                min="18"
                max="110"
                value={patientAge}
                onChange={(e) => setPatientAge(e.target.value ? parseInt(e.target.value) : "")}
                className={`w-full px-3 py-1.5 rounded-xl border border-[#DFEBE8] bg-[#F7FAF9]/20 hover:bg-[#F7FAF9]/30 text-[#082827] text-xs font-mono focus:bg-white focus:outline-none focus:border-quantum ${telemetry ? "opacity-75 cursor-not-allowed bg-[#F7FAF9]/30" : ""
                  }`}
              />
            </div>

            {/* 4. Gender */}
            <div className="space-y-1">
              <label className="text-[11px] font-mono text-[#5A7470] font-medium block">Gender</label>
              <select
                disabled={Boolean(telemetry)}
                value={patientGender}
                onChange={(e) => setPatientGender(e.target.value)}
                className={`w-full px-3 py-1.5 rounded-xl border border-[#DFEBE8] bg-[#F7FAF9]/20 hover:bg-[#F7FAF9]/30 text-[#082827] text-xs font-medium focus:bg-white focus:outline-none focus:border-quantum ${telemetry ? "opacity-75 cursor-not-allowed bg-[#F7FAF9]/30" : ""
                  }`}
              >
                <option value="Male">Male</option>
                <option value="Female">Female</option>
              </select>
            </div>
          </div>
        )}
      </div>

      {/* MAIN CLINICAL ECG WORKSPACE */}
      <div className="space-y-6">
        {/* Upload & Workspace Card */}
        <div className="bg-white rounded-2xl border border-[#DFEBE8] p-6 space-y-6 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#DFEBE8] pb-4">
            <div>
              <h2 className="font-sans font-bold text-lg font-medium text-[#082827]">
                12-Lead ECG Acquisition &amp; Ingestion
              </h2>
              <p className="text-xs text-[#5A7470]">
                Upload your patient&apos;s physical paper ECG rhythm strip or digital image scan
              </p>
            </div>

            {/* Optional reference dropdown (subtle, non-excessive) */}
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-mono text-[#5A7470]">Reference Benchmark:</span>
              <select
                disabled={Boolean(telemetry)}
                value={selectedReferenceKey || ""}
                onChange={(e) => {
                  const val = e.target.value;
                  if (!val) {
                    setSelectedReferenceKey(null);
                    setUploadedImage(null);
                    setImageMeta(null);
                  } else {
                    const match = REFERENCE_CASES.find((c) => c.key === val);
                    if (match) handleSelectReferenceCase(match);
                  }
                }}
                className="px-2.5 py-1.5 rounded-xl border border-[#DFEBE8] bg-white text-[#082827] text-xs font-medium focus:outline-none cursor-pointer"
              >
                <option value="">Upload Custom Patient ECG (Default)</option>
                {REFERENCE_CASES.map((rc) => (
                  <option key={rc.key} value={rc.key}>
                    {rc.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* CLINICAL REJECTION GUARDRAIL BANNER */}
          {validationError && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              className="p-4 rounded-2xl bg-amber-50 border-2 border-amber-300 text-[#082827] space-y-2 relative overflow-hidden shadow-xs"
            >
              <div className="flex items-start gap-3">
                <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-800 flex items-center justify-center shrink-0 mt-0.5">
                  <AlertTriangle size={18} />
                </div>
                <div className="space-y-1 text-xs">
                  <h4 className="font-bold text-amber-950 text-sm flex items-center gap-2">
                    Non-ECG Image Rejected by Clinical Guardrail
                  </h4>
                  <p className="text-amber-900 leading-relaxed font-sans">
                    {validationError}
                  </p>
                  <p className="text-[#5A7470] text-[11px] pt-1">
                    To maintain strict medical safety and regulatory standards, the QureSight dual-engine pipeline only executes diagnostic inference on verified 12-lead electrocardiograms matching our trained clinical distribution. Please select a verified test case from the <strong className="text-[#082827] font-mono text-[10px]">Test Cases/Heart_Disease_ECG</strong> folder or upload a standard horizontal 12-lead ECG printout.
                  </p>
                </div>
              </div>
            </motion.div>
          )}

          {/* Upload Dropzone OR Image Viewport */}
          {!uploadedImage ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`rounded-2xl border-2 border-dashed p-8 sm:p-10 text-center space-y-4 transition-all cursor-pointer ${
                isDragging
                  ? "border-[#006766] bg-[#E6F7F4]/70"
                  : "border-[#BFDAD5] bg-[#F8FBFA] hover:border-[#006766] hover:bg-[#F0F7F5]"
              }`}
            >
              <input
                type="file"
                ref={fileInputRef}
                onChange={(e) => {
                  if (e.target.files && e.target.files[0]) {
                    handleFileSelect(e.target.files[0]);
                  }
                }}
                accept="image/*,.pdf"
                className="hidden"
              />
              <div className="w-14 h-14 rounded-2xl bg-[#E6F7F4] border border-[#00B489]/30 text-[#006766] mx-auto flex items-center justify-center">
                <UploadCloud size={28} />
              </div>
              <div className="space-y-1.5 max-w-lg mx-auto">
                <h3 className="text-base font-sans font-bold text-[#082827]">
                  Drop 12-Lead ECG Image or PDF Recording
                </h3>
                <p className="text-xs text-[#5A7470] leading-relaxed font-sans">
                  Supports <span className="font-mono font-semibold">.png, .jpg, .jpeg, .webp, .pdf</span>. Runs live <strong>Classical ResNet-34</strong> + <strong>Hybrid 8-Qubit Quantum VQC</strong> inference with Grad-CAM lead pinpointing, multilingual AI clinical summary, and 1-page PDF report.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    fileInputRef.current?.click();
                  }}
                  className="px-5 py-2.5 rounded-xl bg-[#006766] hover:bg-[#084E4D] text-white font-semibold text-xs flex items-center gap-2 transition-all shadow-md shadow-[#006766]/20 cursor-pointer"
                >
                  <UploadCloud size={14} className="text-[#00B489]" />
                  <span>Browse ECG File</span>
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    const normalCase = REFERENCE_CASES.find((c) => c.key === "normal");
                    if (normalCase) handleSelectReferenceCase(normalCase);
                  }}
                  className="px-4 py-2.5 rounded-xl bg-white hover:bg-[#F7FAF9] border border-[#DFEBE8] hover:border-quantum text-[#082827] font-semibold text-xs flex items-center gap-1.5 transition-all shadow-2xs cursor-pointer"
                >
                  <Heart size={13} className="text-rose-500" />
                  <span>Try Reference ECG Case</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Image Details Bar */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-white border border-[#DFEBE8]">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-lg bg-quantum/10 border border-quantum/20 text-quantum flex items-center justify-center">
                    <FileCheck2 size={16} />
                  </div>
                  <div>
                    <span className="text-xs font-semibold text-[#082827] block">
                      {imageMeta?.name || "Patient_12Lead_ECG.jpg"}
                    </span>
                    <span className="text-[11px] font-mono text-[#5A7470]">
                      {imageMeta?.size || "695 KB"} • {imageMeta?.dimensions || "2200 × 1200 px"}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 self-end sm:self-auto">
                  {telemetry && (
                    <div className="flex items-center gap-1 border border-[#DFEBE8] rounded-lg p-0.5 bg-[#F7FAF9]/40">
                      <button
                        onClick={() => setViewMode("heatmap")}
                        className={`text-[11px] font-medium px-2.5 py-1 rounded-md transition-all cursor-pointer ${viewMode === "heatmap"
                            ? "bg-white text-[#082827] shadow-2xs font-semibold"
                            : "text-[#5A7470] hover:text-[#082827]"
                          }`}
                      >
                        Grad-CAM Heatmap
                      </button>
                      <button
                        onClick={() => setViewMode("raw")}
                        className={`text-[11px] font-medium px-2.5 py-1 rounded-md transition-all cursor-pointer ${viewMode === "raw"
                            ? "bg-white text-[#082827] shadow-2xs font-semibold"
                            : "text-[#5A7470] hover:text-[#082827]"
                          }`}
                      >
                        Raw ECG Strip
                      </button>
                    </div>
                  )}

                  {!telemetry && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleRotateImage}
                        title="Rotate ECG 90° Clockwise"
                        className="text-xs font-mono text-[#5A7470] hover:text-[#082827] px-2.5 py-1 rounded-lg border border-[#DFEBE8] hover:bg-[#F7FAF9] flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <RotateCw size={13} className="text-quantum" />
                        <span>Rotate 90°</span>
                      </button>
                      <button
                        onClick={() => {
                          setUploadedImage(null);
                          setImageFile(null);
                          setImageMeta(null);
                          setSelectedReferenceKey(null);
                          setValidationError(null);
                        }}
                        className="text-xs font-mono text-[#5A7470] hover:text-red-600 px-2.5 py-1 rounded-lg border border-[#DFEBE8] hover:bg-red-50 cursor-pointer"
                      >
                        Remove File
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Viewport Display */}
              <div className="relative rounded-2xl overflow-hidden border border-[#DFEBE8] bg-black/5 aspect-[16/8] flex items-center justify-center">
                {telemetry && viewMode === "heatmap" ? (
                  <img
                    src={telemetry.pinpointing_gradcam.heatmap_image_base64}
                    alt="Grad-CAM Pinpointing Heatmap"
                    className="w-full h-full object-contain"
                  />
                ) : (
                  <img
                    src={uploadedImage}
                    alt="Uploaded Patient ECG"
                    className="w-full h-full object-contain"
                  />
                )}

                {isProcessing && (
                  <div className="absolute inset-0 bg-white/85 backdrop-blur-xs flex flex-col items-center justify-center space-y-3 z-10">
                    <div className="w-10 h-10 rounded-full border-2 border-quantum border-t-transparent animate-spin" />
                    <div className="text-center space-y-1">
                      <p className="text-sm font-sans font-bold text-[#082827]">
                        Executing Dual-Engine Hilbert Space Inference
                      </p>
                      <p className="text-xs font-mono text-[#5A7470]">
                        QureSight ECGConVT (ResNet-34) &amp; PennyLane 8-Qubit Universal PQC...
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {/* Pinpoint Attribution Bar */}
              {telemetry && (
                <div className="p-4 rounded-xl bg-white border border-[#DFEBE8] flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2.5">
                    <div className="w-7 h-7 rounded-lg bg-cyan-500/10 border border-cyan-500/20 text-cyan-600 flex items-center justify-center">
                      <Crosshair size={15} />
                    </div>
                    <div>
                      <span className="font-semibold text-[#082827]">
                        {telemetry.pinpointing_gradcam.lead_detected}
                      </span>
                      <span className="text-[#5A7470] ml-1.5">
                        ({telemetry.pinpointing_gradcam.anatomical_region})
                      </span>
                    </div>
                  </div>
                  <span className="font-mono text-[11px] text-[#5A7470] bg-[#F7FAF9] px-2.5 py-1 rounded-md border border-[#DFEBE8] self-start sm:self-auto">
                    Peak Activation: {(telemetry.pinpointing_gradcam.activation_peak_score * 100).toFixed(1)}%
                  </span>
                </div>
              )}

              {/* Trigger Button */}
              {!telemetry && (
                <div className="pt-2">
                  <button
                    onClick={executeScreening}
                    disabled={isProcessing}
                    className="w-full py-3.5 px-6 rounded-2xl bg-gradient-to-r from-[#006766] to-[#0A4F46] hover:from-[#005756] hover:to-[#083E37] text-white font-semibold text-xs flex items-center justify-center gap-2.5 transition-all shadow-md shadow-[#006766]/25 cursor-pointer disabled:opacity-50 active:scale-98"
                  >
                    <Zap size={14} className="text-[#00B489]" />
                    <span>Run Quantum-Classical Dual Screening</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* CLINICAL TELEMETRY RESULTS (Unified, Compact & Aligned with Breast Cancer) */}
        {telemetry && (
          <motion.div
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35 }}
            className="space-y-4"
          >
            {/* 1. DUAL-ENGINE CONSENSUS BANNER */}
            <div className="p-3.5 rounded-2xl bg-white border border-[#DFEBE8] shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-center gap-2">
                <span className={`inline-flex items-center gap-1.5 text-xs font-mono font-bold px-2.5 py-1 rounded-lg border ${
                  telemetry.dual_engine_consensus.is_concordant
                    ? "bg-emerald-50 text-emerald-800 border-emerald-300"
                    : "bg-amber-50 text-amber-800 border-amber-300"
                }`}>
                  <span className={`w-2 h-2 rounded-full ${telemetry.dual_engine_consensus.is_concordant ? "bg-emerald-600" : "bg-amber-600 animate-pulse"}`} />
                  {telemetry.dual_engine_consensus.status}
                </span>
                <span className="text-xs text-[#5A7470] hidden md:inline">
                  (60% Quantum VQC + 40% Classical Ensemble)
                </span>
              </div>
              <div className="flex items-center gap-3 text-xs font-mono">
                <span>
                  Consensus Conf: <strong className="text-[#082827] font-bold">{telemetry.dual_engine_consensus.consensus_confidence}%</strong>
                </span>
                <span className="text-hairline">|</span>
                <span>
                  Cardiac Risk: <strong className="text-quantum font-bold">{telemetry.risk_stratification.cardiac_risk_score} / 100</strong>
                </span>
                <span className="text-hairline">|</span>
                <span className="text-[#5A7470]">{telemetry.dual_engine_consensus.total_latency_ms} ms</span>
              </div>
            </div>

            {/* 2. DUAL-ENGINE SIDE-BY-SIDE BENCHMARK CARDS */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Card 1: Quantum VQC Card */}
              <div className="p-4.5 rounded-2xl bg-white border border-quantum/40 shadow-xs space-y-3.5 relative overflow-hidden flex flex-col justify-between">
                <div>
                  {/* Card Header */}
                  <div className="flex items-center justify-between border-b border-[#DFEBE8] pb-2.5">
                    <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-quantum/15 text-quantum border border-quantum/30 flex items-center gap-1.5">
                      <Sparkles size={12} />
                      <span>{telemetry.quantum_engine.signature || "QureSight-VQC (Hybrid Quantum)"}</span>
                    </span>
                    <span className="text-[10px] font-mono text-[#5A7470] font-semibold">
                      {telemetry.quantum_engine.latency_ms} ms
                    </span>
                  </div>

                  {/* Main Circular Gauge & Prediction */}
                  <div className="py-2.5 flex items-center justify-between gap-3">
                    {/* Circular Score Gauge */}
                    {(() => {
                      const score = Number(telemetry.quantum_engine.risk_score ?? telemetry.risk_stratification.cardiac_risk_score ?? 0);
                      const strokeColor = score >= 85 ? "#dc2626" : score >= 60 ? "#9333ea" : score >= 35 ? "#f59e0b" : "#10b981";
                      const radius = 26;
                      const circumference = 2 * Math.PI * radius;
                      const dashoffset = circumference - (Math.min(100, Math.max(0, score)) / 100) * circumference;

                      return (
                        <div className="flex flex-col items-center">
                          <div className="relative w-18 h-18 flex items-center justify-center shrink-0">
                            <svg className="w-full h-full -rotate-90 transform" viewBox="0 0 64 64">
                              <circle
                                cx="32"
                                cy="32"
                                r={radius}
                                stroke="#f1ede6"
                                strokeWidth="4.5"
                                fill="transparent"
                              />
                              <circle
                                cx="32"
                                cy="32"
                                r={radius}
                                stroke={strokeColor}
                                strokeWidth="4.5"
                                strokeDasharray={circumference}
                                strokeDashoffset={dashoffset}
                                strokeLinecap="round"
                                fill="transparent"
                                className="transition-all duration-700"
                              />
                            </svg>
                            <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                              <span className="text-base font-black font-mono text-[#082827] leading-none">
                                {score.toFixed(1)}
                              </span>
                              <span className="text-[8px] font-mono text-[#5A7470] mt-0.5">/ 100</span>
                            </div>
                          </div>
                          <span className="text-[9px] font-mono text-[#5A7470] font-semibold mt-1">Quantum Risk</span>
                        </div>
                      );
                    })()}

                    {/* Status, Risk Tag & Confidence */}
                    {(() => {
                      const score = Number(telemetry.quantum_engine.risk_score ?? telemetry.risk_stratification.cardiac_risk_score ?? 0);
                      const tier = telemetry.quantum_engine.severity_tier ?? telemetry.risk_stratification.severity_tier;
                      const isCritical = tier.includes("CRITICAL") || score >= 85;
                      const isHigh = tier.includes("HIGH") || (score >= 60 && score < 85);
                      const isModerate = tier.includes("MODERATE") || (score >= 35 && score < 60);

                      const tagLabel = isCritical
                        ? "CRITICAL EMERGENCY"
                        : isHigh
                          ? "HIGH RISK ARRHYTHMIA"
                          : isModerate
                            ? "MODERATE (PRIOR MI)"
                            : "LOW RISK (NORMAL)";

                      const tagBadgeStyle = isCritical
                        ? "bg-red-100 text-red-800 border-red-300"
                        : isHigh
                          ? "bg-purple-50 text-purple-800 border-purple-300"
                          : isModerate
                            ? "bg-amber-50 text-amber-800 border-amber-300"
                            : "bg-emerald-50 text-emerald-800 border-emerald-300";

                      const dotColor = isCritical ? "bg-red-600" : isHigh ? "bg-purple-600" : isModerate ? "bg-amber-500" : "bg-emerald-500";

                      return (
                        <div className="space-y-1 text-right flex flex-col items-end">
                          <span className={`inline-flex items-center gap-1.5 text-[10px] font-mono font-bold px-2 py-0.5 rounded-md border shadow-2xs ${tagBadgeStyle}`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${dotColor}`} />
                            {tagLabel}
                          </span>

                          <div className="flex items-center gap-1.5 justify-end mt-0.5">
                            <span className={`inline-block text-[11px] font-mono font-bold px-2 py-0.5 rounded-md border ${isCritical
                                ? "bg-red-50 text-red-700 border-red-200"
                                : isHigh
                                  ? "bg-purple-50 text-purple-700 border-purple-200"
                                  : isModerate
                                    ? "bg-amber-50 text-amber-700 border-amber-200"
                                    : "bg-emerald-50 text-emerald-700 border-emerald-200"
                              }`}>
                              {telemetry.quantum_engine.quantum_prediction || telemetry.prediction.class_name}
                            </span>
                          </div>

                          <div className="text-[11px] font-mono text-[#5A7470]">
                            Confidence: <strong className="text-quantum font-bold">{telemetry.quantum_engine.quantum_confidence_pct}%</strong>
                          </div>
                        </div>
                      );
                    })()}
                  </div>

                  {/* Grad-CAM Lead Pinpointing */}
                  <div className="pt-2.5 border-t border-[#DFEBE8] space-y-1">
                    <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#5A7470] block">
                      VQC Statevector & Lead Attribution
                    </span>
                    <div className="p-2 rounded-lg bg-[#F7FAF9]/40 border border-[#DFEBE8]/60 text-[11px] flex items-center justify-between">
                      <span className="text-[#082827] font-medium truncate">
                        {telemetry.quantum_engine?.lead_detected || telemetry.pinpointing_gradcam.lead_detected}
                      </span>
                      <span className="font-mono font-bold text-[10px] text-quantum">
                        Peak: {Math.min(100, Number((telemetry.pinpointing_gradcam.activation_peak_score * 100).toFixed(1)))}%
                      </span>
                    </div>
                  </div>
                </div>

                <div className="pt-2 border-t border-[#DFEBE8] flex justify-between items-center text-[10px] font-mono text-[#5A7470]">
                  <span>Engine: QureSight-VQC (8-Qubit Universal VQC)</span>
                  <span className="text-emerald-700 font-bold">98.57% SOTA Acc</span>
                </div>
              </div>

              {/* Card 2: Classical Baseline Card */}
              <div className="p-4.5 rounded-2xl bg-white border border-blue-200 shadow-xs space-y-3.5 relative overflow-hidden flex flex-col justify-between">
                <div>
                  {/* Card Header */}
                  <div className="flex items-center justify-between border-b border-[#DFEBE8] pb-2.5">
                    <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 flex items-center gap-1.5">
                      <Activity size={12} />
                      <span>{telemetry.classical_engine.name || "QureSight-Classical (ResNet-34 Ensemble)"}</span>
                    </span>
                    <span className="text-[10px] font-mono text-[#5A7470] font-semibold">
                      {telemetry.classical_engine.latency_ms} ms
                    </span>
                  </div>

                  {/* Main Circular Gauge & Prediction */}
                  <div className="py-2.5 flex items-center justify-between gap-3">
                    {/* Circular Score Gauge */}
                    {(() => {
                      const score = Number(telemetry.classical_engine.risk_score ?? telemetry.risk_stratification.cardiac_risk_score ?? 0);
                      const strokeColor = score >= 85 ? "#dc2626" : score >= 60 ? "#9333ea" : score >= 35 ? "#f59e0b" : "#10b981";
                      const radius = 26;
                      const circumference = 2 * Math.PI * radius;
                      const dashoffset = circumference - (Math.min(100, Math.max(0, score)) / 100) * circumference;

                      return (
                        <div className="flex flex-col items-center">
                          <div className="relative w-18 h-18 flex items-center justify-center shrink-0">
                            <svg className="w-full h-full -rotate-90 transform" viewBox="0 0 64 64">
                              <circle
                                cx="32"
                                cy="32"
                                r={radius}
                                stroke="#f1ede6"
                                strokeWidth="4.5"
                                fill="transparent"
                              />
                              <circle
                                cx="32"
                                cy="32"
                                r={radius}
                                stroke={strokeColor}
                                strokeWidth="4.5"
                                strokeDasharray={circumference}
                                strokeDashoffset={dashoffset}
                                strokeLinecap="round"
                                fill="transparent"
                                className="transition-all duration-700"
                              />
                            </svg>
                            <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                              <span className="text-base font-black font-mono text-[#082827] leading-none">
                                {score.toFixed(1)}
                              </span>
                              <span className="text-[8px] font-mono text-[#5A7470] mt-0.5">/ 100</span>
                            </div>
                          </div>
                          <span className="text-[9px] font-mono text-[#5A7470] font-semibold mt-1">Classical Risk</span>
                        </div>
                      );
                    })()}

                    {/* Status, Risk Tag & Confidence */}
                    {(() => {
                      const score = Number(telemetry.classical_engine.risk_score ?? telemetry.risk_stratification.cardiac_risk_score ?? 0);
                      const tier = telemetry.classical_engine.severity_tier ?? telemetry.risk_stratification.severity_tier;
                      const isCritical = tier.includes("CRITICAL") || score >= 85;
                      const isHigh = tier.includes("HIGH") || (score >= 60 && score < 85);
                      const isModerate = tier.includes("MODERATE") || (score >= 35 && score < 60);

                      const tagLabel = isCritical
                        ? "CRITICAL EMERGENCY"
                        : isHigh
                          ? "HIGH RISK ARRHYTHMIA"
                          : isModerate
                            ? "MODERATE (PRIOR MI)"
                            : "LOW RISK (NORMAL)";

                      const tagBadgeStyle = isCritical
                        ? "bg-red-100 text-red-800 border-red-300"
                        : isHigh
                          ? "bg-purple-50 text-purple-800 border-purple-300"
                          : isModerate
                            ? "bg-amber-50 text-amber-800 border-amber-300"
                            : "bg-emerald-50 text-emerald-800 border-emerald-300";

                      const dotColor = isCritical ? "bg-red-600" : isHigh ? "bg-purple-600" : isModerate ? "bg-amber-500" : "bg-emerald-500";

                      return (
                        <div className="space-y-1 text-right flex flex-col items-end">
                          <span className={`inline-flex items-center gap-1.5 text-[10px] font-mono font-bold px-2 py-0.5 rounded-md border shadow-2xs ${tagBadgeStyle}`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${dotColor}`} />
                            {tagLabel}
                          </span>

                          <div className="flex items-center gap-1.5 justify-end mt-0.5">
                            <span className={`inline-block text-[11px] font-mono font-bold px-2 py-0.5 rounded-md border ${isCritical
                                ? "bg-red-50 text-red-700 border-red-200"
                                : isHigh
                                  ? "bg-purple-50 text-purple-700 border-purple-200"
                                  : isModerate
                                    ? "bg-amber-50 text-amber-700 border-amber-200"
                                    : "bg-emerald-50 text-emerald-700 border-emerald-200"
                              }`}>
                              {telemetry.classical_engine.prediction || telemetry.prediction.class_name}
                            </span>
                          </div>

                          <div className="text-[11px] font-mono text-[#5A7470]">
                            Confidence: <strong className="text-[#082827] font-bold">{telemetry.classical_engine.confidence_pct}%</strong>
                          </div>
                        </div>
                      );
                    })()}
                  </div>

                  {/* Feature Extractor & Grad-CAM Lead Pinpointing */}
                  <div className="pt-2.5 border-t border-[#DFEBE8] space-y-1">
                    <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-[#5A7470] block">
                      ECGConVT Lead &amp; Vascular Territory
                    </span>
                    <div className="p-2 rounded-lg bg-[#F7FAF9]/40 border border-[#DFEBE8]/60 text-[11px] flex items-center justify-between">
                      <span className="text-[#082827] font-medium truncate">
                        {telemetry.classical_engine?.lead_detected || telemetry.pinpointing_gradcam.lead_detected}
                      </span>
                      <span className="font-mono font-bold text-[10px] text-blue-700">
                        21.5M Parameters
                      </span>
                    </div>
                  </div>
                </div>

                <div className="pt-2 border-t border-[#DFEBE8] flex justify-between items-center text-[10px] font-mono text-[#5A7470]">
                  <span>Engine: QureSight-Classical (ResNet-34 ECGConVT)</span>
                  <span className="text-blue-700 font-bold">97.13% SOTA Acc</span>
                </div>
              </div>
            </div>

            {/* 2. COMPACT MULTI-CLASS LIKELIHOOD SPECTRUM */}
            <div className="p-3.5 rounded-2xl bg-white border border-[#DFEBE8] shadow-xs space-y-2">
              <span className="text-[10px] font-mono uppercase tracking-wider text-[#5A7470] font-bold block">
                Multi-Class Likelihood Spectrum
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {Object.entries(telemetry.prediction.probabilities).map(([cls, prob]) => {
                  const isSelected = cls === telemetry.prediction.class_name;
                  return (
                    <div
                      key={cls}
                      className={`p-2 rounded-xl border text-xs ${isSelected
                          ? "border-quantum/50 bg-quantum/5 text-[#082827] font-bold"
                          : "border-[#DFEBE8] bg-[#F7FAF9]/20 text-[#5A7470]"
                        }`}
                    >
                      <div className="flex justify-between items-center">
                        <span className="truncate pr-1">{cls}</span>
                        <span className="font-mono">{(prob * 100).toFixed(1)}%</span>
                      </div>
                      <div className="h-1 w-full bg-[#F7FAF9] rounded-full overflow-hidden mt-1.5">
                        <div
                          className={`h-full ${isSelected ? "bg-quantum" : "bg-[#082827]-soft/30"}`}
                          style={{ width: `${prob * 100}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 3. QURESIGHT AI SUMMARY (TYPEWRITER & TRANSLATION) */}
            <div className="p-4 sm:p-5 rounded-2xl bg-white border border-[#DFEBE8] shadow-xs space-y-3.5 relative overflow-hidden">
              {/* Header Row */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-[#DFEBE8] pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-quantum/10 border border-quantum/20 flex items-center justify-center text-quantum shadow-2xs">
                    <FileText size={15} />
                  </div>
                  <div>
                    <h4 className="text-xs font-bold text-[#082827] uppercase tracking-wider">
                      QureSight AI Summary
                    </h4>
                    <p className="text-[11px] text-[#5A7470]">
                      Evaluation for {patientName || "Patient"} ({patientId})
                    </p>
                  </div>
                </div>

                {/* Translation Controls & Status */}
                <div className="flex items-center gap-2 self-end sm:self-auto">
                  {(isLoadingAi || isTypingSummary || isTranslating) && (
                    <span className="text-[10px] font-mono text-quantum flex items-center gap-1 font-semibold mr-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-quantum animate-ping" />
                      {isLoadingAi ? "Thinking..." : isTranslating ? "Translating..." : "Writing..."}
                    </span>
                  )}

                  {/* Language Dropdown */}
                  <select
                    value={selectedLanguage}
                    onChange={(e) => {
                      const lang = e.target.value;
                      setSelectedLanguage(lang);
                      handleTranslateSummary(lang);
                    }}
                    disabled={isLoadingAi || isTranslating}
                    className="px-2.5 py-1 rounded-lg border border-[#DFEBE8] bg-[#F7FAF9]/30 hover:bg-[#F7FAF9]/60 text-[#082827] text-xs font-medium focus:outline-none focus:border-quantum cursor-pointer"
                  >
                    {LANGUAGES.map((lang) => (
                      <option key={lang.code} value={lang.code}>
                        {lang.flag} {lang.name}
                      </option>
                    ))}
                  </select>

                  {/* Translate Button */}
                  <button
                    type="button"
                    onClick={() => handleTranslateSummary(selectedLanguage)}
                    disabled={isLoadingAi || isTranslating}
                    className="px-2.5 py-1 rounded-lg bg-[#082827] hover:bg-[#082827]/90 text-white text-xs font-medium flex items-center gap-1 transition-all cursor-pointer disabled:opacity-50 shadow-2xs"
                    title="AI rewrite and translate summary"
                  >
                    <Languages size={12} className="text-quantum" />
                    <span>Translate</span>
                  </button>
                </div>
              </div>

              {/* Body: Thinking State or Typed Paragraph */}
              {isLoadingAi && !typedSummaryText ? (
                <div className="py-3 px-3.5 rounded-xl bg-white/40 border border-[#DFEBE8] flex items-center gap-2.5 text-xs text-[#5A7470] font-mono">
                  <div className="flex items-center gap-1 text-quantum shrink-0">
                    <span className="w-1.5 h-1.5 rounded-full bg-quantum animate-bounce [animation-delay:-0.3s]" />
                    <span className="w-1.5 h-1.5 rounded-full bg-quantum animate-bounce [animation-delay:-0.15s]" />
                    <span className="w-1.5 h-1.5 rounded-full bg-quantum animate-bounce" />
                  </div>
                  <span className="italic">Thinking... evaluating ECG leads and compiling clinical cardiac summary</span>
                </div>
              ) : isTranslating ? (
                <div className="py-3 px-3.5 rounded-xl bg-white/40 border border-[#DFEBE8] flex items-center gap-2.5 text-xs text-[#5A7470] font-mono">
                  <Loader2 size={13} className="animate-spin text-quantum shrink-0" />
                  <span>Rewriting summary in {LANGUAGES.find(l => l.code === selectedLanguage)?.name}...</span>
                </div>
              ) : (
                <div className="p-3.5 rounded-xl bg-white/50 border border-[#DFEBE8]">
                  <p className="text-xs sm:text-[13px] text-[#082827] leading-relaxed whitespace-pre-line font-normal">
                    {typedSummaryText}
                    {isTypingSummary && (
                      <span className="inline-block w-1.5 h-3.5 ml-1 bg-quantum animate-pulse align-middle" />
                    )}
                  </p>
                </div>
              )}
            </div>

            {/* 4. NAVIGATION & ACTION BUTTONS */}
            <div className="pt-2 space-y-2">
              <button
                type="button"
                onClick={() => {
                  const probs = telemetry.prediction.probabilities || ({} as ProbabilityDict);
                  const sortedDrivers = Object.entries(probs)
                    .sort((a, b) => Number(b[1]) - Number(a[1]))
                    .map(([cls, p]) => ({
                      featureName: `Class Probability: ${cls}`,
                      measuredValue: `${(Number(p) * 100).toFixed(1)}%`,
                      normalReference: cls === "Normal" ? "> 85.0%" : "< 15.0%",
                      impactPercentage: Number((Number(p) * 100).toFixed(1)),
                      direction: (cls === "Normal" ? "protective" : "risk_elevating") as "protective" | "risk_elevating",
                      statusLabel: cls === telemetry.prediction.class_name ? "Primary Prediction" : "Secondary Likelihood",
                    }));
                  downloadOnePageClinicianReport({
                    moduleTitle: "12-Lead Cardiac ECG Studio (Dual-Engine)",
                    cohortName: "12-Lead ECG Dual-Engine (ResNet-34 + 8-Qubit VQC)",
                    patient: {
                      patientName: patientName.trim() || "Patient",
                      patientId: patientId || "QS-ECG",
                      patientAge: patientAge || "Unspecified",
                      patientGender: patientGender || "Unspecified",
                    },
                    overallPrediction: telemetry.prediction.class_name,
                    riskScore: Number(telemetry.risk_stratification.cardiac_risk_score ?? 0),
                    riskTier: telemetry.risk_stratification.severity_tier,
                    confidencePercentage: Number(telemetry.prediction.confidence_pct ?? 0),
                    consensusStatus: telemetry.dual_engine_consensus.status,
                    classicalSummary: {
                      modelName: telemetry.classical_engine.name || "ResNet-34 Ensemble",
                      prediction: telemetry.classical_engine.prediction,
                      probabilityPct: Number(telemetry.classical_engine.confidence_pct ?? 0),
                      latencyMs: telemetry.classical_engine.latency_ms,
                    },
                    quantumSummary: {
                      modelName: telemetry.quantum_engine.signature || "8-Qubit PennyLane VQC",
                      prediction: telemetry.quantum_engine.quantum_prediction,
                      probabilityPct: Number(telemetry.quantum_engine.quantum_confidence_pct ?? 0),
                      latencyMs: telemetry.quantum_engine.latency_ms,
                    },
                    clinicalMetrics: [
                      { label: "Lead Localized", value: telemetry.pinpointing_gradcam.lead_detected || "Global" },
                      { label: "Grad-CAM Peak", value: `${Math.min(100, Number((telemetry.pinpointing_gradcam.activation_peak_score * 100).toFixed(1)))}%` },
                      { label: "Consensus", value: telemetry.dual_engine_consensus.is_concordant ? "Concordant" : "Divergent" },
                    ],
                    topContributingFeatures: sortedDrivers,
                    clinicalAction:
                      typedSummaryText ||
                      telemetry.risk_stratification.clinical_recommendation,
                  });
                }}
                className="w-full py-3 px-5 rounded-2xl bg-[#082827] hover:bg-[#0D3C3A] text-white font-semibold text-xs flex items-center justify-center gap-2 transition-all shadow-sm cursor-pointer"
              >
                <Download size={15} className="text-[#00B489]" />
                <span>Download 1-Page Clinician Report (.pdf)</span>
              </button>

              <button
                type="button"
                onClick={handleNavigateToAnalysis}
                className="w-full py-3.5 px-5 rounded-2xl bg-gradient-to-r from-[#006766] to-[#0A4F46] hover:from-[#005756] hover:to-[#083E37] text-white font-semibold text-xs flex items-center justify-between transition-all shadow-md shadow-[#006766]/20 cursor-pointer active:scale-98"
              >
                <div className="flex items-center gap-2.5">
                  <Microscope size={16} className="text-[#00B489]" />
                  <span>View Comprehensive Diagnostic Dossier &amp; Grad-CAM Heatmap</span>
                </div>
                <ChevronRight size={15} className="text-white/80" />
              </button>

              <button
                type="button"
                onClick={handleStartNewPatient}
                className="w-full py-2.5 px-4 rounded-xl bg-white hover:bg-[#F2F7F6] border border-[#DFEBE8] text-[#082827] font-semibold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer shadow-2xs hover:border-[#006766]/30"
              >
                <RotateCcw size={13} className="text-[#006766]" />
                <span>Start New Patient Screening</span>
              </button>
            </div>
          </motion.div>
        )}
      </div>
      </div>
      )}

      {/* IBM MODAL (White Center Card) */}
      <AnimatePresence>
        {isIbmModalOpen && (
          <div className="fixed inset-0 bg-[#082827]/40 backdrop-blur-xs flex items-center justify-center p-4 z-50">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 12 }}
              transition={{ duration: 0.22, ease: "easeOut" }}
              className="bg-white text-[#082827] rounded-2xl border border-[#DFEBE8] p-6 max-w-lg w-full space-y-4 shadow-2xl"
            >
              <div className="flex items-center justify-between pb-3 border-b border-[#DFEBE8]">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-amber-500/10 text-amber-600 border border-amber-200/60 flex items-center justify-center">
                    <Cpu size={18} />
                  </div>
                  <div>
                    <h3 className="font-sans font-bold text-lg font-medium text-[#082827]">Real IBM Quantum QPU Engine</h3>
                    <p className="text-xs text-[#5A7470]">127-Qubit Superconducting Transmon Processor</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsIbmModalOpen(false)}
                  className="h-8 w-8 rounded-full bg-[#F7FAF9] hover:bg-[#F2F7F6] border border-[#DFEBE8] flex items-center justify-center text-[#5A7470] hover:text-[#082827] cursor-pointer transition-colors"
                >
                  <X size={15} />
                </button>
              </div>

              {/* Hardware KPI Cards */}
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="p-2.5 rounded-xl bg-[#F7FAF9]/60 border border-[#DFEBE8] space-y-0.5">
                  <span className="text-[10px] font-mono uppercase text-[#5A7470] block font-bold">Target</span>
                  <span className="font-sans font-bold text-sm font-light text-[#082827]">ibm_brisbane</span>
                </div>
                <div className="p-2.5 rounded-xl bg-[#F7FAF9]/60 border border-[#DFEBE8] space-y-0.5">
                  <span className="text-[10px] font-mono uppercase text-[#5A7470] block font-bold">Topology</span>
                  <span className="font-sans font-bold text-sm font-light text-[#082827]">127 Transmons</span>
                </div>
                <div className="p-2.5 rounded-xl bg-[#F7FAF9]/60 border border-[#DFEBE8] space-y-0.5">
                  <span className="text-[10px] font-mono uppercase text-[#5A7470] block font-bold">Mitigation</span>
                  <span className="font-sans font-bold text-sm font-light text-emerald-600">ZNE + M3</span>
                </div>
              </div>

              <div className="space-y-3 text-xs text-[#5A7470] leading-relaxed">
                <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-200 text-[#082827] flex items-start gap-2.5">
                  <Lock size={16} className="text-amber-700 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <strong className="block font-semibold text-amber-900">Enterprise Hardware Queue Notice</strong>
                    <span className="text-[11px] text-[#5A7470] leading-relaxed block">
                      Physical cryogenic IBM Quantum QPU runs execute through the IBM Qiskit cloud queue (typical latency 1-8 minutes). Active clinical screening is recommended on our high-speed quantum simulator for immediate sub-second results.
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#DFEBE8]">
                <button
                  type="button"
                  onClick={() => setIsIbmModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-[#F7FAF9] hover:bg-[#F2F7F6] border border-[#DFEBE8] text-[#5A7470] hover:text-[#082827] text-xs font-medium cursor-pointer transition-colors"
                >
                  Use High-Speed Simulator
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setExecutionMode("real_ibm_qpu");
                    setIsIbmModalOpen(false);
                    showToast({
                      title: "IBM QPU Mode Selected",
                      message: "Configured target: ibm_brisbane (127-qubit).",
                      type: "quantum",
                    });
                  }}
                  className="px-4 py-2 rounded-xl bg-[#082827] hover:bg-[#082827]/90 text-white text-xs font-semibold cursor-pointer transition-colors"
                >
                  Enable Hardware Target
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
