"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  FlaskConical,
  Upload,
  Activity,
  ShieldAlert,
  ArrowRight,
  Lock,
  RefreshCw,
  FileSpreadsheet,
} from "lucide-react";
import { apiClient } from "@/lib/api";
import { AuthService, type UserProfile } from "@/services/auth.service";
import { DatasetService, type DatasetItem } from "@/services/dataset.service";
import { LabService, type LabRequestItem } from "@/services/lab.service";
import { showToast } from "@/components/common/ToastNotification";
import { getDashboardPathForRole, normalizeUserRole, ROLE_METADATA } from "@/lib/roleRouting";

interface ScreeningIntakeRow {
  id: string;
  patientId?: string;
  patientName?: string;
  diseaseType?: string;
  riskLevel?: string;
  createdAt?: string;
}

export default function LabTechDashboardPage() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  const [datasets, setDatasets] = useState<DatasetItem[]>([]);
  const [intakes, setIntakes] = useState<ScreeningIntakeRow[]>([]);
  const [labRequests, setLabRequests] = useState<LabRequestItem[]>([]);
  const [selectedReqId, setSelectedReqId] = useState<string | null>(null);
  const [resultJsonDraft, setResultJsonDraft] = useState<string>('{"serum_creatinine": 1.2, "hemoglobin": 13.8}');
  const [techNoteDraft, setTechNoteDraft] = useState<string>("");
  const [loading, setLoading] = useState(true);

  // CSV Upload Form
  const [dsName, setDsName] = useState("");
  const [dsPatientId, setDsPatientId] = useState("");
  const [dsDesc, setDsDesc] = useState("");
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  // Sample Intake Form
  const [intakePatientId, setIntakePatientId] = useState("");
  const [intakePatientName, setIntakePatientName] = useState("");
  const [intakeModule, setIntakeModule] = useState("Chronic Kidney Lab Panel");
  const [creatingIntake, setCreatingIntake] = useState(false);

  // Guard checks
  const [guardResults, setGuardResults] = useState<Record<string, { status: number; detail: string }>>({});

  const loadLabData = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    try {
      const me = await AuthService.getCurrentUser();
      setUser(me);
      if (normalizeUserRole(me?.role) !== "LAB_TECH") {
        setAuthorized(false);
        return;
      }
      setAuthorized(true);
      const [dsRes, scRes, lrRes] = await Promise.allSettled([
        DatasetService.listDatasets(30, 0),
        apiClient.get<ScreeningIntakeRow[]>("/screenings", { params: { limit: 20, offset: 0 } }),
        LabService.listRequests(),
      ]);
      if (dsRes.status === "fulfilled") {
        setDatasets(dsRes.value);
      }
      if (scRes.status === "fulfilled") {
        setIntakes(Array.isArray(scRes.value.data) ? scRes.value.data : []);
      }
      if (lrRes.status === "fulfilled") {
        setLabRequests(lrRes.value);
      }
    } catch {
      setAuthorized(false);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const run = async () => {
      if (!active) return;
      await loadLabData(false);
    };
    void run();
    return () => {
      active = false;
    };
  }, [loadLabData]);

  const handleCsvUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!csvFile || !dsName.trim()) {
      showToast({ title: "Missing Details", message: "Please provide a dataset name and select a CSV file.", type: "warning" });
      return;
    }
    setUploading(true);
    try {
      await DatasetService.uploadCsv({
        name: dsName,
        description: dsDesc,
        patientId: dsPatientId,
        file: csvFile,
      });
      showToast({ title: "Upload Complete", message: "Lab CSV uploaded and validated.", type: "success" });
      setDsName("");
      setDsPatientId("");
      setDsDesc("");
      setCsvFile(null);
      await loadLabData();
    } catch (err: unknown) {
      const e2 = err as { response?: { data?: { detail?: string } } };
      showToast({ title: "Upload Rejected", message: e2?.response?.data?.detail || "CSV upload rejected.", type: "warning" });
    } finally {
      setUploading(false);
    }
  };

  const handleSaveLabResults = async (requestId: string) => {
    try {
      const parsed = JSON.parse(resultJsonDraft || "{}") as Record<string, unknown>;
      await LabService.updateResults(requestId, parsed, techNoteDraft || undefined);
      showToast({ title: "Results Saved", message: `Lab results recorded for ${requestId}.`, type: "success" });
      await loadLabData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Invalid JSON or permission denied.";
      showToast({ title: "Save Failed", message: msg, type: "warning" });
    }
  };

  const handleValidateLab = async (requestId: string) => {
    try {
      const updated = await LabService.validateData(requestId);
      showToast({
        title: `Validation: ${updated.validationStatus}`,
        message: updated.validationNotes || "Laboratory data checked.",
        type: updated.validationStatus === "valid" ? "success" : "warning",
      });
      await loadLabData();
    } catch {
      showToast({ title: "Validation Failed", message: "Could not validate laboratory data.", type: "warning" });
    }
  };

  const handleSubmitLab = async (requestId: string) => {
    try {
      await LabService.submitToDoctor(requestId, techNoteDraft || undefined);
      showToast({ title: "Submitted to Doctor", message: `Report ${requestId} submitted for clinician review.`, type: "success" });
      setSelectedReqId(null);
      await loadLabData();
    } catch (err: unknown) {
      const e2 = err as { response?: { data?: { detail?: string } } };
      showToast({ title: "Submit Failed", message: e2?.response?.data?.detail || "Validate results before submitting.", type: "warning" });
    }
  };

  const handleCreateIntake = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!intakePatientId.trim()) {
      showToast({ title: "Missing Patient ID", message: "Patient ID is required for sample intake.", type: "warning" });
      return;
    }
    setCreatingIntake(true);
    try {
      await apiClient.post("/screenings", {
        patient_id: intakePatientId.trim(),
        patient_name: intakePatientName.trim() || intakePatientId.trim(),
        disease_type: intakeModule,
        quantum_prediction: "Pending Clinician Review",
        quantum_confidence: 0,
        classical_prediction: "Pending Clinician Review",
        classical_confidence: 0,
        risk_level: "Borderline",
      });
      showToast({ title: "Intake Submitted", message: "Intake record submitted for clinician review.", type: "success" });
      setIntakePatientId("");
      setIntakePatientName("");
      await loadLabData();
    } catch (err: unknown) {
      const e2 = err as { response?: { data?: { detail?: string } } };
      showToast({ title: "Submission Failed", message: e2?.response?.data?.detail || "Could not create intake record.", type: "warning" });
    } finally {
      setCreatingIntake(false);
    }
  };

  const runGuardCheck = async (key: string, fn: () => Promise<{ status: number }>) => {
    try {
      const res = await fn();
      setGuardResults((prev) => ({
        ...prev,
        [key]: { status: res.status, detail: "Unexpectedly allowed." },
      }));
    } catch (err: unknown) {
      const e = err as { response?: { status?: number; data?: { detail?: string } } };
      setGuardResults((prev) => ({
        ...prev,
        [key]: {
          status: e?.response?.status ?? 0,
          detail: e?.response?.data?.detail || "Blocked by server RBAC policy.",
        },
      }));
    }
  };

  if (authorized === false) {
    const actualRole = normalizeUserRole(user?.role);
    return (
      <div className="max-w-2xl mx-auto mt-10 bg-white rounded-3xl border border-sky-200 p-8 text-center space-y-4 shadow-2xs">
        <ShieldAlert className="mx-auto text-sky-700" size={36} />
        <h1 className="text-xl font-bold text-[#082827]">Lab Technician Portal Only</h1>
        <p className="text-sm text-[#5A7470]">
          Your server-verified role is <strong>{ROLE_METADATA[actualRole].label}</strong> ({actualRole}). Lab CSV &amp; ECG ingestion is scoped strictly to <code className="font-mono">LAB_TECH</code> accounts.
        </p>
        <Link
          href={getDashboardPathForRole(actualRole)}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-sky-700 text-white text-xs font-semibold hover:bg-sky-800"
        >
          Go to {ROLE_METADATA[actualRole].label} Dashboard <ArrowRight size={14} />
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-10">
      <div className="bg-white rounded-3xl border border-[#DFEBE8] p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4 shadow-2xs">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold ${ROLE_METADATA.LAB_TECH.badgeClass}`}>
              LAB TECHNICIAN PORTAL
            </span>
            <span className="text-[11px] font-mono text-[#5A7470]">/lab</span>
          </div>
          <h1 className="text-2xl font-bold text-[#082827] flex items-center gap-2">
            <FlaskConical className="text-sky-700" size={24} />
            Lab &amp; ECG Ingestion Dashboard
          </h1>
          <p className="text-xs text-[#5A7470]">
            Signed in as <strong>{user?.fullName || user?.email || "Lab Technician"}</strong> · Permitted: CSV uploads, ECG signal intake &amp; sample intake logging. Blocked: clinical note edits, exports, deletions, diagnostic suites &amp; Admin console.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadLabData(true)}
            className="px-3.5 py-2 rounded-xl border border-[#DFEBE8] text-xs font-semibold text-[#082827] hover:bg-[#F7FAF9] flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Refresh
          </button>
          <Link
            href="/predict/heart-disease"
            className="px-4 py-2 rounded-xl bg-sky-700 text-white text-xs font-semibold hover:bg-sky-800 flex items-center gap-1.5"
          >
            <Activity size={14} /> ECG Signal Studio
          </Link>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* CSV Upload Card */}
        <form onSubmit={handleCsvUpload} className="bg-white rounded-3xl border border-[#DFEBE8] p-6 space-y-3 shadow-2xs">
          <h2 className="text-sm font-bold text-[#082827] flex items-center gap-2">
            <Upload size={16} className="text-sky-700" /> Upload Lab CSV Dataset
          </h2>
          <input
            type="text"
            value={dsName}
            onChange={(e) => setDsName(e.target.value)}
            placeholder="Dataset Name (e.g. CKD Panel Batch #12)"
            className="w-full h-10 px-3 rounded-xl border border-[#DFEBE8] text-xs"
            required
          />
          <input
            type="text"
            value={dsPatientId}
            onChange={(e) => setDsPatientId(e.target.value)}
            placeholder="Patient ID (optional, e.g. PT-LAB-101)"
            className="w-full h-10 px-3 rounded-xl border border-[#DFEBE8] text-xs"
          />
          <input
            type="text"
            value={dsDesc}
            onChange={(e) => setDsDesc(e.target.value)}
            placeholder="Batch note (optional)"
            className="w-full h-10 px-3 rounded-xl border border-[#DFEBE8] text-xs"
          />
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => setCsvFile(e.target.files?.[0] || null)}
            className="w-full text-xs text-[#5A7470] file:mr-3 file:px-3 file:py-1.5 file:rounded-lg file:border-0 file:bg-sky-50 file:text-sky-800 file:font-semibold"
            required
          />
          <button
            type="submit"
            disabled={uploading}
            className="w-full h-10 rounded-xl bg-sky-700 hover:bg-sky-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            {uploading ? "Validating & Uploading..." : "Upload & Validate CSV"}
          </button>
        </form>

        {/* Screening Sample Intake */}
        <form onSubmit={handleCreateIntake} className="bg-white rounded-3xl border border-[#DFEBE8] p-6 space-y-3 shadow-2xs">
          <h2 className="text-sm font-bold text-[#082827] flex items-center gap-2">
            <FileSpreadsheet size={16} className="text-sky-700" /> Log Sample Intake for Clinician Review
          </h2>
          <input
            type="text"
            value={intakePatientId}
            onChange={(e) => setIntakePatientId(e.target.value)}
            placeholder="Patient ID (e.g. PT-LAB-101)"
            className="w-full h-10 px-3 rounded-xl border border-[#DFEBE8] text-xs"
            required
          />
          <input
            type="text"
            value={intakePatientName}
            onChange={(e) => setIntakePatientName(e.target.value)}
            placeholder="Patient Name / Label (optional)"
            className="w-full h-10 px-3 rounded-xl border border-[#DFEBE8] text-xs"
          />
          <select
            value={intakeModule}
            onChange={(e) => setIntakeModule(e.target.value)}
            className="w-full h-10 px-3 rounded-xl border border-[#DFEBE8] text-xs bg-white"
          >
            <option>Chronic Kidney Lab Panel</option>
            <option>Breast Cytology (Fine Needle Aspirate)</option>
            <option>Cardiac ECG Signal Intake</option>
            <option>Hepatitis C Serum Panel</option>
            <option>Liver Function (ILPD)</option>
          </select>
          <button
            type="submit"
            disabled={creatingIntake}
            className="w-full h-10 rounded-xl bg-[#006766] hover:bg-[#084E4D] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            {creatingIntake ? "Submitting Intake..." : "Submit Lab Intake Record"}
          </button>
        </form>
      </div>

      {/* Uploaded Datasets & Logged Intakes */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-3xl border border-[#DFEBE8] p-5 space-y-3 shadow-2xs">
          <h3 className="text-xs font-bold uppercase font-mono text-[#5A7470]">My Uploaded CSV Datasets ({datasets.length})</h3>
          <div className="divide-y divide-[#DFEBE8] text-xs">
            {datasets.length === 0 ? (
              <p className="py-6 text-center text-[#5A7470]">No CSV datasets uploaded yet.</p>
            ) : (
              datasets.map((d) => (
                <div key={d.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-[#082827]">{d.name}</div>
                    <div className="text-[11px] font-mono text-[#5A7470]">
                      {d.fileName} {d.patientId ? `· ${d.patientId}` : ""}
                    </div>
                  </div>
                  <span className="text-[10px] font-mono text-sky-700 bg-sky-50 border border-sky-200 px-2 py-0.5 rounded-full">
                    CSV
                  </span>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="bg-white rounded-3xl border border-[#DFEBE8] p-5 space-y-3 shadow-2xs">
          <h3 className="text-xs font-bold uppercase font-mono text-[#5A7470]">My / Assigned Intake Queue ({intakes.length})</h3>
          <div className="divide-y divide-[#DFEBE8] text-xs">
            {intakes.length === 0 ? (
              <p className="py-6 text-center text-[#5A7470]">No sample intakes logged yet.</p>
            ) : (
              intakes.map((r) => (
                <div key={r.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-[#082827]">{r.patientName || r.patientId || r.id}</div>
                    <div className="text-[11px] text-[#5A7470]">{r.diseaseType || "Intake"}</div>
                  </div>
                  <span className="text-[10px] font-mono text-[#5A7470]">{r.patientId || r.id}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Assigned Laboratory Requests */}
      <div className="bg-white rounded-3xl border border-[#DFEBE8] p-6 space-y-4 shadow-2xs">
        <h2 className="text-sm font-bold text-[#082827] flex items-center gap-2">
          <FlaskConical size={16} className="text-sky-700" /> Assigned Laboratory Requests ({labRequests.length})
        </h2>
        {labRequests.length === 0 ? (
          <p className="text-xs text-[#5A7470] py-4">No laboratory requests currently assigned to your queue.</p>
        ) : (
          <div className="space-y-3">
            {labRequests.map((req) => (
              <div key={req.id} className="p-4 rounded-2xl border border-[#DFEBE8] bg-[#F7FAF9] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-[#082827]">
                      {req.testType} · Patient {req.patientName || req.patientId} ({req.patientId})
                    </div>
                    <div className="text-[11px] font-mono text-[#5A7470]">
                      {req.id} · Status: {req.status} · Validation: {req.validationStatus}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedReqId(selectedReqId === req.id ? null : req.id);
                        if (req.labResults) setResultJsonDraft(JSON.stringify(req.labResults, null, 2));
                        setTechNoteDraft(req.technicianNotes || "");
                      }}
                      className="px-3 py-1.5 rounded-lg border border-[#DFEBE8] bg-white text-[11px] font-semibold cursor-pointer"
                    >
                      Enter / Edit Results
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleValidateLab(req.id)}
                      className="px-3 py-1.5 rounded-lg bg-sky-700 text-white text-[11px] font-semibold cursor-pointer"
                    >
                      Validate Data
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSubmitLab(req.id)}
                      className="px-3 py-1.5 rounded-lg bg-[#006766] text-white text-[11px] font-semibold cursor-pointer"
                    >
                      Submit to Doctor
                    </button>
                  </div>
                </div>
                {selectedReqId === req.id && (
                  <div className="space-y-2 pt-2 border-t border-[#DFEBE8]">
                    <textarea
                      value={resultJsonDraft}
                      onChange={(e) => setResultJsonDraft(e.target.value)}
                      rows={3}
                      className="w-full p-2.5 rounded-xl border border-[#DFEBE8] bg-white font-mono text-xs"
                      placeholder='{"hemoglobin": 13.8, "creatinine": 1.1}'
                    />
                    <input
                      type="text"
                      value={techNoteDraft}
                      onChange={(e) => setTechNoteDraft(e.target.value)}
                      placeholder="Technician notes (optional)"
                      className="w-full h-9 px-3 rounded-xl border border-[#DFEBE8] bg-white text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => void handleSaveLabResults(req.id)}
                      className="px-4 py-1.5 rounded-xl bg-sky-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      Save Lab Results
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Live RBAC Boundary Verification */}
      <div className="bg-white rounded-3xl border border-[#DFEBE8] p-6 space-y-3 shadow-2xs">
        <h2 className="text-sm font-bold text-[#082827] flex items-center gap-2">
          <Lock size={15} className="text-sky-700" /> Verify Lab Tech Restrictions (Server `403 Forbidden`)
        </h2>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void runGuardCheck("export", () => apiClient.get("/screenings/export"))}
            className="px-3.5 py-2 rounded-xl border border-[#DFEBE8] bg-[#F7FAF9] hover:bg-amber-50 text-xs font-semibold cursor-pointer"
          >
            Test Bulk Export (403)
          </button>
          <button
            type="button"
            onClick={() => void runGuardCheck("diagnosis", () => apiClient.post("/inference/breast-cancer", { biomarkers: {} }))}
            className="px-3.5 py-2 rounded-xl border border-[#DFEBE8] bg-[#F7FAF9] hover:bg-amber-50 text-xs font-semibold cursor-pointer"
          >
            Test Diagnostic Suite (403)
          </button>
          <button
            type="button"
            onClick={() => void runGuardCheck("admin", () => apiClient.get("/admin/audit-logs"))}
            className="px-3.5 py-2 rounded-xl border border-[#DFEBE8] bg-[#F7FAF9] hover:bg-amber-50 text-xs font-semibold cursor-pointer"
          >
            Test Admin Audit Logs (403)
          </button>
        </div>
        {Object.entries(guardResults).length > 0 && (
          <div className="space-y-2 pt-2">
            {Object.entries(guardResults).map(([k, v]) => (
              <div key={k} className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs font-mono text-amber-900">
                [{k}] HTTP {v.status}: {v.detail}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
