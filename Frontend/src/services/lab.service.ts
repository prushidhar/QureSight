import { apiClient } from "@/lib/api";

export interface LabRequestItem {
  id: string;
  patientId: string;
  patientName?: string | null;
  testType: string;
  status: "assigned" | "in_progress" | "validated" | "submitted_to_doctor" | "reviewed" | string;
  assignedLabTechId?: number | null;
  orderingDoctorId?: number | null;
  labResults?: Record<string, unknown> | null;
  validationStatus: "pending" | "valid" | "flagged" | string;
  validationNotes?: string | null;
  technicianNotes?: string | null;
  doctorReviewNotes?: string | null;
  datasetId?: number | null;
  ecgAnalysisId?: string | null;
  doctorApproved: boolean;
  submittedAt?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
}

export interface PatientEcgReportItem {
  id: string;
  patientId?: string | null;
  recordId: string;
  sourceType: string;
  leadName: string;
  predictedRhythm: string;
  isAbnormal: boolean;
  riskScore: number;
  confidencePct: number;
  heartRateBpm: number;
  doctorApproved: boolean;
  approvedAt?: string | null;
  createdAt: string;
}

export interface AssignedPatientSummaryItem {
  patientId: string;
  patientName?: string | null;
  screeningsCount: number;
  labReportsCount: number;
  ecgReportsCount: number;
  latestRiskLevel?: string | null;
  assignmentSource: string;
}

export interface PatientMedicalHistoryResponse {
  patientId: string;
  screenings: Array<{
    id: string;
    diseaseType: string;
    classicalPrediction: string;
    quantumPrediction: string;
    riskLevel: string;
    riskScore?: number | null;
    clinicalNote?: string | null;
    doctorApproved: boolean;
    createdAt: string;
  }>;
  labReports: LabRequestItem[];
  ecgReports: Array<{
    id: string;
    recordId: string;
    predictedRhythm: string;
    isAbnormal: boolean;
    riskScore: number;
    confidencePct: number;
    heartRateBpm: number;
    doctorApproved: boolean;
    createdAt?: string | null;
  }>;
}

export class LabService {
  static async listRequests(): Promise<LabRequestItem[]> {
    const res = await apiClient.get<LabRequestItem[]>("/lab/requests");
    return res.data;
  }

  static async createRequest(payload: {
    patientId: string;
    patientName?: string;
    testType: string;
    assignedLabTechId?: number;
    technicianNotes?: string;
  }): Promise<LabRequestItem> {
    const res = await apiClient.post<LabRequestItem>("/lab/requests", {
      patient_id: payload.patientId,
      patient_name: payload.patientName || undefined,
      test_type: payload.testType,
      assigned_lab_tech_id: payload.assignedLabTechId || undefined,
      technician_notes: payload.technicianNotes || undefined,
    });
    return res.data;
  }

  static async updateResults(
    requestId: string,
    labResults: Record<string, unknown>,
    technicianNotes?: string
  ): Promise<LabRequestItem> {
    const res = await apiClient.patch<LabRequestItem>(`/lab/requests/${encodeURIComponent(requestId)}/results`, {
      lab_results: labResults,
      technician_notes: technicianNotes,
    });
    return res.data;
  }

  static async validateData(requestId: string, validationNotes?: string): Promise<LabRequestItem> {
    const res = await apiClient.post<LabRequestItem>(`/lab/requests/${encodeURIComponent(requestId)}/validate`, {
      validation_notes: validationNotes,
    });
    return res.data;
  }

  static async submitToDoctor(requestId: string, technicianNotes?: string): Promise<LabRequestItem> {
    const res = await apiClient.post<LabRequestItem>(`/lab/requests/${encodeURIComponent(requestId)}/submit`, {
      technician_notes: technicianNotes,
    });
    return res.data;
  }

  static async reviewLabReport(
    requestId: string,
    doctorApproved: boolean,
    doctorReviewNotes?: string
  ): Promise<LabRequestItem> {
    const res = await apiClient.post<LabRequestItem>(`/lab/requests/${encodeURIComponent(requestId)}/review`, {
      doctor_approved: doctorApproved,
      doctor_review_notes: doctorReviewNotes,
    });
    return res.data;
  }

  static async listPatientLabReports(): Promise<LabRequestItem[]> {
    const res = await apiClient.get<LabRequestItem[]>("/lab/my-reports");
    return res.data;
  }

  static async listPatientEcgReports(): Promise<PatientEcgReportItem[]> {
    const res = await apiClient.get<PatientEcgReportItem[]>("/ecg/my-reports");
    return res.data;
  }

  static async approveScreening(screeningId: string, doctorApproved = true, clinicalNote?: string): Promise<void> {
    await apiClient.post(`/screenings/${encodeURIComponent(screeningId)}/approve`, {
      doctor_approved: doctorApproved,
      clinical_note: clinicalNote,
    });
  }

  static async listAssignedPatients(): Promise<AssignedPatientSummaryItem[]> {
    const res = await apiClient.get<AssignedPatientSummaryItem[]>("/clinical/patients");
    return res.data;
  }

  static async getPatientHistory(patientId: string): Promise<PatientMedicalHistoryResponse> {
    const res = await apiClient.get<PatientMedicalHistoryResponse>(
      `/clinical/patients/${encodeURIComponent(patientId)}/history`
    );
    return res.data;
  }
}
