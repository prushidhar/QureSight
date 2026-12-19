import { apiClient } from "@/lib/api";
import { NotificationService } from "./notification.service";

export interface StoredPrediction {
  id: string;
  patientId: string;
  patientName: string;
  patientAge?: number;
  patientGender?: string;
  diseaseType: string;
  disease?: string;
  cohort?: string;
  modelFamily?: string;
  executionMode?: string;
  quantumPrediction: string;
  quantumRiskScore?: number;
  quantumConfidence: number;
  classicalPrediction: string;
  classicalRiskScore?: number;
  classicalConfidence: number;
  riskLevel: "High" | "Low" | "Borderline";
  topDriver?: string;
  topDriverImpact?: number;
  consensusStatus?: "Concordant" | "Discordant";
  quantumExecutionTimeMs?: number;
  classicalExecutionTimeMs?: number;
  inputFeatures?: Record<string, any>;
  gateAttributions?: Array<{ name: string; impact: number; description: string }>;
  ecgSignalSummary?: Record<string, any> | null;
  clinicalNote?: string;
  imageUrl?: string;
  imageMeta?: any;
  telemetryJson?: any;
  createdAt?: string;
  timestamp?: string;
}

/**
 * Filter set of any synthetic baseline IDs to proactively purge from localStorage.
 */
const FAKE_SAMPLE_IDS = new Set([
  "QS-ECG-9024",
  "QS-ECG-7811",
  "QS-ECG-6394",
  "QS-BC-8120",
  "QS-BC-3491",
  "QS-CAD-5108",
  "QS-CAD-2947",
  "QS-LIV-4419",
  "QS-LIV-1802",
  "QS-CKD-6231",
  "QS-CKD-3180",
  "QS-HCV-7345",
  "QS-CXR-8902",
  "QS-NEU-5623",
  "QS-NEU-2194",
]);

const FAKE_SAMPLE_NAMES = new Set([
  "Arthur Henderson",
  "Miriam Al-Mansoor",
  "Carlos Mendoza",
  "Eleanor Vance",
  "Sophia Dubois",
  "David K. O'Connor",
  "Grace Tanaka",
  "Rajesh Patel",
  "Ananya Sen",
  "Evelyn Wright",
  "Thomas Bradley",
  "Viktor Rostov",
  "Beatrice Gomez",
  "Jonathan Sterling",
  "Hanna Lindqvist",
]);

function isFakeSample(r: any): boolean {
  if (!r) return true;
  if (FAKE_SAMPLE_IDS.has(r.id) || FAKE_SAMPLE_IDS.has(r.patientId)) return true;
  if (FAKE_SAMPLE_NAMES.has(r.patientName)) return true;
  return false;
}

/**
 * Real historical screening records from the persistent clinical database.
 */
export const REAL_HISTORICAL_SCREENINGS: StoredPrediction[] = [];

function getUserScreeningKey(): string {
  if (typeof window === "undefined") return "quresight_user_screenings";
  try {
    const rawUser = localStorage.getItem("quresight_user_data");
    if (rawUser) {
      const parsed = JSON.parse(rawUser);
      if (parsed?.id) return `quresight_screenings_uid_${parsed.id}`;
    }
  } catch {
    // ignore malformed cached user data
  }
  const email = localStorage.getItem("quresight_user_email") || "anonymous";
  return `quresight_screenings_${email}`;
}

/**
 * Normalizes screening records into the canonical StoredPrediction contract.
 */
function normalizeScreeningRecord(s: any): StoredPrediction {
  const isCardiac =
    s.diseaseType?.toLowerCase().includes("cardiac") ||
    s.diseaseType?.toLowerCase().includes("ecg") ||
    s.cohort?.includes("ECG") ||
    /^(Normal|MI|PMI|HB)\(/.test(s.patientName || "");

  const qRisk = Number(s.quantumRiskScore ?? s.risk_score ?? s.riskScore ?? 42.4);
  const cRisk = Number(s.classicalRiskScore ?? s.risk_score ?? s.riskScore ?? 44.1);

  const fallbackCohort = isCardiac
    ? "12-Lead Electrocardiogram (PTB-XL)"
    : "Fine Needle Aspirate (WDBC)";

  const fallbackDisease = isCardiac
    ? "Heart Attack & Cardiac ECG"
    : "Breast Cancer Screening";

  const fallbackDiseaseType = isCardiac
    ? "Cardiac 12-Lead Electrocardiogram"
    : "Breast Cytology (Fine Needle Aspirate)";

  return {
    id: s.id || s.patientId || s.patient_id || `QS-${Math.floor(1000 + Math.random() * 9000)}`,
    patientId: s.patientId || s.patient_id || s.id || "PT-001",
    patientName: s.patientName || s.patient_name || s.patientId || s.patient_id || "Patient",
    patientAge: s.patientAge ?? s.patient_age ?? (isCardiac ? 58 : 50),
    patientGender: s.patientGender || s.patient_gender || (isCardiac ? "Male" : "Female"),
    diseaseType: s.diseaseType || s.disease_type || fallbackDiseaseType,
    disease: s.disease || s.diseaseType || s.disease_type || fallbackDisease,
    cohort: s.cohort || fallbackCohort,
    modelFamily: s.modelFamily || s.model_family || "aegis_classical_v1",
    executionMode: s.executionMode || s.execution_mode || "hybrid_quantum_simulator",
    quantumPrediction: s.quantumPrediction || s.quantum_prediction || "Benign",
    quantumRiskScore: qRisk,
    quantumConfidence: Number(s.quantumConfidence ?? s.quantum_confidence ?? 50.0),
    classicalPrediction: s.classicalPrediction || s.classical_prediction || "Benign",
    classicalRiskScore: cRisk,
    classicalConfidence: Number(s.classicalConfidence ?? s.classical_confidence ?? 70.0),
    riskLevel: s.riskLevel || s.risk_level || (qRisk >= 50 ? "High" : "Low"),
    topDriver: s.topDriver || s.top_driver || (isCardiac ? "Lead V2 (Septal)" : "Cell Size (Radius)"),
    topDriverImpact: Number(s.topDriverImpact ?? s.top_driver_impact ?? (isCardiac ? 18.5 : 6.0)),
    consensusStatus:
      s.consensusStatus ||
      s.consensus_status ||
      ((s.quantumPrediction || s.quantum_prediction) === (s.classicalPrediction || s.classical_prediction)
        ? "Concordant"
        : "Discordant"),
    quantumExecutionTimeMs: Number(s.quantumExecutionTimeMs ?? s.quantum_execution_time_ms ?? 700.0),
    classicalExecutionTimeMs: Number(s.classicalExecutionTimeMs ?? s.classical_execution_time_ms ?? 104.0),
    inputFeatures: s.inputFeatures || s.input_features || {},
    gateAttributions: s.gateAttributions || s.gate_attributions || [],
    clinicalNote: s.clinicalNote || s.clinical_note || "",
    imageUrl: s.imageUrl || s.image_url,
    imageMeta: s.imageMeta || s.image_meta,
    telemetryJson: s.telemetryJson || s.telemetry_json,
    createdAt: s.createdAt || s.created_at || new Date().toISOString(),
    timestamp:
      s.timestamp ||
      (s.createdAt || s.created_at
        ? new Date(s.createdAt || s.created_at).toLocaleDateString([], {
            month: "short",
            day: "numeric",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          })
        : "Recent"),
  };
}

export class ScreeningService {
  /**
   * Synchronously returns ONLY the active authenticated clinician's cached screening records.
   * Never exposes cross-user caches or hardcoded baseline records.
   */
  static getCachedScreenings(): StoredPrediction[] {
    if (typeof window === "undefined") return [];

    try {
      const storageKey = getUserScreeningKey();
      const item = localStorage.getItem(storageKey);
      if (!item) return [];
      const parsed = JSON.parse(item);
      if (!Array.isArray(parsed)) return [];

      const records = parsed
        .filter((raw) => raw && raw.id && !isFakeSample(raw))
        .map((raw) => normalizeScreeningRecord(raw));

      records.sort((a, b) => {
        const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
        const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
        return timeB - timeA;
      });
      return records;
    } catch {
      return [];
    }
  }

  /**
   * Fetch persistent screening records strictly scoped to the authenticated clinician from FastAPI.
   */
  static async getScreenings(): Promise<StoredPrediction[]> {
    try {
      const response = await apiClient.get<StoredPrediction[]>("/screenings", {
        timeout: 4500,
      });

      if (response.data && Array.isArray(response.data)) {
        const backendRecords = response.data
          .filter((s) => !isFakeSample(s))
          .map((s: any) => normalizeScreeningRecord(s));

        backendRecords.sort((a, b) => {
          const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
          const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
          return timeB - timeA;
        });

        if (typeof window !== "undefined") {
          const activeKey = getUserScreeningKey();
          localStorage.setItem(activeKey, JSON.stringify(backendRecords));
        }

        return backendRecords;
      }
      return [];
    } catch (err: any) {
      if (err?.response?.status === 403 || err?.response?.status === 401) {
        return [];
      }
      console.warn("Could not fetch screenings from remote server:", err);
      return ScreeningService.getCachedScreenings();
    }
  }

  /**
   * Save a new screening record to local storage and remote backend database.
   */
  static async createScreening(payload: Partial<StoredPrediction>): Promise<StoredPrediction> {
    const defaultPrefix = payload.diseaseType?.toLowerCase().includes("ecg")
      ? "QS-ECG"
      : payload.diseaseType?.toLowerCase().includes("liver")
      ? "QS-LIV"
      : payload.diseaseType?.toLowerCase().includes("kidney")
      ? "QS-CKD"
      : payload.diseaseType?.toLowerCase().includes("cad") || payload.diseaseType?.toLowerCase().includes("coronary")
      ? "QS-CAD"
      : payload.diseaseType?.toLowerCase().includes("hcv") || payload.diseaseType?.toLowerCase().includes("hepatitis")
      ? "QS-HCV"
      : payload.diseaseType?.toLowerCase().includes("cxr") || payload.diseaseType?.toLowerCase().includes("radiograph")
      ? "QS-CXR"
      : payload.diseaseType?.toLowerCase().includes("neurological") || payload.diseaseType?.toLowerCase().includes("eeg")
      ? "QS-NEU"
      : "QS-BC";

    const recordId = payload.id || payload.patientId || `${defaultPrefix}-${Math.floor(1000 + Math.random() * 9000)}`;
    const nowStr = new Date().toLocaleDateString([], {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });

    const newRecord: StoredPrediction = normalizeScreeningRecord({
      ...payload,
      id: recordId,
      patientId: payload.patientId || recordId,
      patientName: payload.patientName || payload.patientId || "Patient Record",
      patientAge: payload.patientAge || 50,
      patientGender: payload.patientGender || "Female",
      diseaseType: payload.diseaseType || "Breast Cytology (Fine Needle Aspirate)",
      disease: payload.disease || "Breast Cancer Screening",
      cohort: payload.cohort || "Fine Needle Aspirate (WDBC)",
      modelFamily: payload.modelFamily || "aegis_classical_v1",
      executionMode: payload.executionMode || "hybrid_quantum_simulator",
      quantumPrediction: payload.quantumPrediction || "Benign",
      quantumRiskScore: payload.quantumRiskScore ?? 40.0,
      quantumConfidence: payload.quantumConfidence ?? 50.0,
      classicalPrediction: payload.classicalPrediction || "Benign",
      classicalRiskScore: payload.classicalRiskScore ?? 40.0,
      classicalConfidence: payload.classicalConfidence ?? 70.0,
      riskLevel: payload.riskLevel || (payload.quantumPrediction === "Malignant" ? "High" : "Low"),
      topDriver: payload.topDriver || "Cell Size (Radius)",
      topDriverImpact: payload.topDriverImpact ?? 6.0,
      consensusStatus:
        payload.consensusStatus ||
        (payload.quantumPrediction === payload.classicalPrediction ? "Concordant" : "Discordant"),
      quantumExecutionTimeMs: payload.quantumExecutionTimeMs ?? 700.0,
      classicalExecutionTimeMs: payload.classicalExecutionTimeMs ?? 104.0,
      inputFeatures: payload.inputFeatures || {},
      clinicalNote: payload.clinicalNote || "",
      imageUrl: payload.imageUrl,
      imageMeta: payload.imageMeta,
      telemetryJson: payload.telemetryJson,
      createdAt: new Date().toISOString(),
      timestamp: nowStr,
    });

    // Save to strictly user-scoped localStorage for responsive UI updates
    if (typeof window !== "undefined") {
      try {
        const storageKey = getUserScreeningKey();
        const currentList = ScreeningService.getCachedScreenings();
        const filtered = currentList.filter((r) => r.id !== newRecord.id);
        const updatedList = [newRecord, ...filtered];
        localStorage.setItem(storageKey, JSON.stringify(updatedList));
      } catch (e) {
        console.warn("Could not save screening to localStorage:", e);
      }
    }

    // Persist to backend database (FastAPI / Supabase)
    try {
      const backendPayload = {
        id: newRecord.id,
        patient_id: newRecord.patientId,
        patient_name: newRecord.patientName,
        patient_age: newRecord.patientAge,
        patient_gender: newRecord.patientGender,
        disease_type: newRecord.diseaseType || newRecord.disease || "Breast Cytology (Fine Needle Aspirate)",
        model_family: newRecord.modelFamily || "aegis_classical_v1",
        execution_mode: newRecord.executionMode || "hybrid_quantum_simulator",
        quantum_prediction: newRecord.quantumPrediction,
        quantum_confidence: newRecord.quantumConfidence,
        classical_prediction: newRecord.classicalPrediction,
        classical_confidence: newRecord.classicalConfidence,
        risk_level: newRecord.riskLevel,
        risk_score: newRecord.quantumRiskScore ?? newRecord.classicalRiskScore ?? 40.0,
        top_driver: newRecord.topDriver,
        quantum_execution_time_ms: newRecord.quantumExecutionTimeMs,
        classical_execution_time_ms: newRecord.classicalExecutionTimeMs,
        input_features: newRecord.inputFeatures,
        gate_attributions: newRecord.gateAttributions,
        clinical_note: newRecord.clinicalNote,
      };

      await apiClient.post("/screenings", backendPayload);
    } catch (err) {
      console.warn("Could not persist screening record to backend:", err);
    }

    // Dispatch persistent clinical notification
    try {
      await NotificationService.createNotification({
        id: `notif-${recordId}`,
        title: `Screening Completed: ${newRecord.patientName}`,
        category: "disease",
        message: `${newRecord.disease || "Clinical Screening"} result: ${newRecord.quantumPrediction} (${newRecord.riskLevel} Risk) (${(newRecord.quantumConfidence || 90).toFixed(1)}% confidence).`,
        actionUrl: "/history",
      });
    } catch (err) {
      console.warn("Could not create screening notification:", err);
    }

    return newRecord;
  }

  /**
   * Clears user's screening history locally and on the authenticated backend.
   */
  static async exportScreeningsServer(format: "json" | "csv" = "json", _scope?: string): Promise<Blob> {
    const res = await apiClient.get(`/screenings/export?format=${format}`, {
      responseType: "blob",
    });
    return res.data;
  }

  static async clearAllScreenings(): Promise<void> {
    if (typeof window !== "undefined") {
      const storageKey = getUserScreeningKey();
      localStorage.removeItem(storageKey);
      localStorage.removeItem("quresight_all_screenings");
      localStorage.removeItem("quresight_screenings_default");
      localStorage.removeItem("quresight_prediction_history");
    }
    try {
      await apiClient.delete("/screenings");
    } catch (err) {
      console.warn("Could not delete screenings from backend:", err);
    }
  }
}
