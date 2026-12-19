import { apiClient } from "@/lib/api";

export interface MitdbRecordMeta {
  record_id: string;
  split_cohort: "held_out_test" | "train" | string;
  is_cached: boolean;
  sampling_rate_hz: number;
  lead: string;
  description: string;
}

export interface EcgEvalPerClassMetric {
  label: number;
  precision: number;
  recall: number;
  f1_score: number;
  support: number;
}

export interface EcgEvaluationReport {
  model_version: string;
  selected_model: string;
  dataset_name: string;
  dataset_url: string;
  license: string;
  random_seed: number;
  split: {
    protocol: string;
    train_records: string[];
    test_records: string[];
    train_total_beats: number;
    test_total_beats: number;
    train_class_counts: { Normal: number; Arrhythmia: number };
    test_class_counts: { Normal: number; Arrhythmia: number };
  };
  held_out_evaluation: {
    accuracy_pct: number;
    target_accuracy_pct: number;
    target_met: boolean;
    macro_f1: number;
    weighted_f1: number;
    roc_auc: number;
    confusion_matrix: number[][];
    per_class_metrics: {
      Normal: EcgEvalPerClassMetric;
      Arrhythmia: EcgEvalPerClassMetric;
    };
  };
}

export interface EcgModuleStatus {
  success: boolean;
  dataset_name: string;
  dataset_url: string;
  license: string;
  dataset_cached: boolean;
  cached_records_count: number;
  total_curated_records: number;
  cached_records: string[];
  model_ready: boolean;
  model_version: string | null;
  setup_command: string;
  research_disclaimer: string;
  evaluation_report: EcgEvaluationReport | null;
}

export interface DetectedEcgBeat {
  beat_index: number;
  sample_idx: number;
  time_sec: number;
  amplitude_mv: number;
  filtered_mv: number;
  prediction: "Normal" | "Arrhythmia";
  is_abnormal: boolean;
  arrhythmia_probability: number;
  normal_probability: number;
}

export interface ReferenceEcgAnnotation {
  sample_idx: number;
  abs_sample_idx: number;
  time_sec: number;
  amplitude_mv: number;
  symbol: string;
  aami_label: "Normal" | "Arrhythmia";
  label_id: number;
}

export interface EcgAnalyzeResponse {
  success: boolean;
  is_research_demo: boolean;
  research_disclaimer: string;
  limitation_statement: string;
  record_id: string;
  source_type: string;
  cohort_split: string | null;
  record_description: string | null;
  lead_name: string;
  sampling_rate_hz: number;
  duration_sec: number;
  window_start_sec: number;
  saved_analysis_id?: string | null;
  prediction: {
    predicted_rhythm: string;
    is_abnormal: boolean;
    risk_score: number;
    confidence_pct: number;
    mean_arrhythmia_probability: number;
  };
  beat_counts: {
    total_beats: number;
    normal_beats: number;
    abnormal_beats: number;
    abnormal_burden_pct: number;
    heart_rate_bpm: number;
  };
  waveform: {
    timestamps_sec: number[];
    amplitude_mv: number[];
    filtered_mv: number[];
    sample_count: number;
  };
  detected_beats: DetectedEcgBeat[];
  reference_annotations: ReferenceEcgAnnotation[];
  model_version: string;
  inference_latency_ms?: number;
  beat_detection_ms?: number;
  classification_ms?: number;
  classifier_metrics: {
    model_version: string;
    dataset: string;
    held_out_accuracy_pct: number;
    held_out_f1_macro: number;
    held_out_records: string[];
    split_protocol: string;
  } | null;
}

export interface SavedEcgAnalysisItem {
  id: string;
  userId: number;
  organizationId?: string | null;
  recordId: string;
  sourceType: string;
  leadName: string;
  samplingRateHz: number;
  durationSec: number;
  predictedRhythm: string;
  isAbnormal: boolean;
  riskScore: number;
  confidencePct: number;
  totalBeats: number;
  normalBeats: number;
  abnormalBeats: number;
  heartRateBpm: number;
  modelVersion: string;
  createdAt: string;
}

export const EcgService = {
  async getStatus(): Promise<EcgModuleStatus> {
    const res = await apiClient.get<EcgModuleStatus>("/ecg/status", { timeout: 60000 });
    return res.data;
  },

  async getRecords(): Promise<{ success: boolean; dataset_cached: boolean; records: MitdbRecordMeta[] }> {
    const res = await apiClient.get("/ecg/records", { timeout: 60000 });
    return res.data;
  },

  async analyzeRecord(payload: {
    record_id?: string;
    start_sec?: number;
    duration_sec?: number;
    include_reference_annotations?: boolean;
    fetch_if_missing?: boolean;
    signal_mv?: number[];
    sampling_rate_hz?: number;
    lead_name?: string;
    save_record?: boolean;
  }): Promise<EcgAnalyzeResponse> {
    const res = await apiClient.post<EcgAnalyzeResponse>("/ecg/analyze", payload, {
      timeout: 90000,
    });
    return res.data;
  },

  async listUploads(): Promise<SavedEcgAnalysisItem[]> {
    const res = await apiClient.get<SavedEcgAnalysisItem[]>("/ecg/uploads");
    return res.data;
  },

  async exportUploadJson(analysisId: string): Promise<Blob> {
    const res = await apiClient.get(`/ecg/uploads/${encodeURIComponent(analysisId)}/export`, {
      responseType: "blob",
    });
    return res.data;
  },

  async deleteUpload(analysisId: string): Promise<void> {
    await apiClient.delete(`/ecg/uploads/${encodeURIComponent(analysisId)}`);
  },
};
