"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  HeartPulse,
  Download,
  ShieldAlert,
  ArrowRight,
  Lock,
  RefreshCw,
  FileText,
} from "lucide-react";
import { apiClient } from "@/lib/api";
import { AuthService, type UserProfile } from "@/services/auth.service";
import { LabService, type LabRequestItem, type PatientEcgReportItem } from "@/services/lab.service";
import { showToast } from "@/components/common/ToastNotification";
import { getDashboardPathForRole, normalizeUserRole, ROLE_METADATA } from "@/lib/roleRouting";

interface PatientScreeningItem {
  id: string;
  patientId?: string;
  patientName?: string;
  diseaseType?: string;
  riskLevel?: string;
  riskScore?: number | null;
  quantumPrediction?: string;
  classicalPrediction?: string;
  clinicalNote?: string | null;
  createdAt?: string;
}

export default function PatientPortalPage() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  const [records, setRecords] = useState<PatientScreeningItem[]>([]);
  const [labReports, setLabReports] = useState<LabRequestItem[]>([]);
  const [ecgReports, setEcgReports] = useState<PatientEcgReportItem[]>([]);
  const [fullNameDraft, setFullNameDraft] = useState("");
  const [phoneDraft, setPhoneDraft] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);
  const [loading, setLoading] = useState(true);
  const [guardResults, setGuardResults] = useState<Record<string, { status: number; detail: string }>>({});

  const loadPatientRecords = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    try {
      const me = await AuthService.getCurrentUser();
      setUser(me);
      setFullNameDraft(me?.fullName || "");
      setPhoneDraft(me?.phone || "");
      if (normalizeUserRole(me?.role) !== "PATIENT") {
        setAuthorized(false);
        return;
      }
      setAuthorized(true);
      const [scRes, lrRes, ecgRes] = await Promise.allSettled([
        apiClient.get<PatientScreeningItem[]>("/screenings", { params: { limit: 50, offset: 0 } }),
        LabService.listPatientLabReports(),
        LabService.listPatientEcgReports(),
      ]);
      if (scRes.status === "fulfilled") {
        setRecords(Array.isArray(scRes.value.data) ? scRes.value.data : []);
      }
      if (lrRes.status === "fulfilled") {
        setLabReports(lrRes.value);
      }
      if (ecgRes.status === "fulfilled") {
        setEcgReports(ecgRes.value);
      }
    } catch {
      setAuthorized(false);
    } finally {
      setLoading(false);
    }
  }, []);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const updated = await AuthService.updateProfile({
        fullName: fullNameDraft.trim(),
        phone: phoneDraft.trim() || null,
      });
      setUser(updated);
      showToast({ title: "Profile Updated", message: "Personal information saved.", type: "success" });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Unable to update profile.";
      showToast({ title: "Update Failed", message: msg, type: "warning" });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleDownloadEcgReport = async (analysisId: string) => {
    try {
      const res = await apiClient.get(`/ecg/my-reports/${encodeURIComponent(analysisId)}/export`, {
        responseType: "blob",
      });
      const blob = new Blob([res.data], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${analysisId}_ecg_report.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast({ title: "Downloaded", message: "ECG report downloaded.", type: "success" });
    } catch {
      showToast({ title: "Download Failed", message: "Unable to download ECG report.", type: "warning" });
    }
  };

  useEffect(() => {
    let active = true;
    const run = async () => {
      if (!active) return;
      await loadPatientRecords(false);
    };
    void run();
    return () => {
      active = false;
    };
  }, [loadPatientRecords]);

  const handleDownloadOwnReport = async (screeningId: string) => {
    try {
      const res = await apiClient.get(`/screenings/${encodeURIComponent(screeningId)}/export`, {
        params: { format: "json" },
        responseType: "blob",
      });
      const blob = new Blob([res.data], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${screeningId}_report.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      showToast({ title: "Downloaded", message: "Report downloaded.", type: "success" });
    } catch (err: unknown) {
      const e = err as { response?: { data?: { detail?: string } } };
      showToast({ title: "Download Failed", message: e?.response?.data?.detail || "Unable to download report.", type: "warning" });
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
      <div className="max-w-2xl mx-auto mt-10 bg-white rounded-3xl border border-violet-200 p-8 text-center space-y-4 shadow-2xs">
        <ShieldAlert className="mx-auto text-violet-700" size={36} />
        <h1 className="text-xl font-bold text-[#082827]">Patient Portal Only</h1>
        <p className="text-sm text-[#5A7470]">
          Your server-verified role is <strong>{ROLE_METADATA[actualRole].label}</strong> ({actualRole}). This read-only view is dedicated to <code className="font-mono">PATIENT</code> accounts linked to their own record.
        </p>
        <Link
          href={getDashboardPathForRole(actualRole)}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-violet-700 text-white text-xs font-semibold hover:bg-violet-800"
        >
          Go to {ROLE_METADATA[actualRole].label} Dashboard <ArrowRight size={14} />
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6 pb-10">
      <div className="bg-white rounded-3xl border border-[#DFEBE8] p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4 shadow-2xs">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold ${ROLE_METADATA.PATIENT.badgeClass}`}>
              PATIENT PORTAL (READ-ONLY)
            </span>
            <span className="text-[11px] font-mono text-[#5A7470]">/patient</span>
          </div>
          <h1 className="text-2xl font-bold text-[#082827] flex items-center gap-2">
            <HeartPulse className="text-violet-700" size={24} />
            My Screening Reports
          </h1>
          <p className="text-xs text-[#5A7470]">
            Signed in as <strong>{user?.fullName || user?.email || "Patient"}</strong> · Linked Patient ID:{" "}
            <code className="font-mono font-bold text-[#082827]">
              {user?.patientId || "Not linked yet (ask an Admin to link your Patient ID)"}
            </code>
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadPatientRecords(true)}
          className="px-3.5 py-2 rounded-xl border border-[#DFEBE8] text-xs font-semibold text-[#082827] hover:bg-[#F7FAF9] flex items-center gap-1.5 cursor-pointer self-start md:self-auto"
        >
          <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Refresh Reports
        </button>
      </div>

      {/* Patient Records */}
      <div className="bg-white rounded-3xl border border-[#DFEBE8] p-6 space-y-4 shadow-2xs">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-[#082827] flex items-center gap-2">
            <FileText size={16} className="text-violet-700" /> Your Available Reports ({records.length})
          </h2>
          <span className="text-[10px] font-mono text-[#5A7470]">
            Strictly scoped by server `users.patient_id`
          </span>
        </div>

        {records.length === 0 ? (
          <div className="p-8 rounded-2xl bg-[#F7FAF9] border border-[#DFEBE8] text-center space-y-1">
            <p className="text-sm font-semibold text-[#082827]">No screening reports linked yet</p>
            <p className="text-xs text-[#5A7470]">
              {user?.patientId
                ? `No completed clinician screenings exist yet for Patient ID ${user.patientId}.`
                : "An administrator must link your account to your assigned Patient ID in /admin."}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {records.map((rec) => (
              <div
                key={rec.id}
                className="p-4 rounded-2xl border border-[#DFEBE8] bg-[#F7FAF9] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-sm text-[#082827]">{rec.diseaseType || "Clinical Screening"}</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                        rec.riskLevel === "High"
                          ? "bg-red-50 text-red-700 border border-red-200"
                          : rec.riskLevel === "Borderline"
                          ? "bg-amber-50 text-amber-800 border border-amber-200"
                          : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                      }`}
                    >
                      {rec.riskLevel || "Reviewed"}
                    </span>
                  </div>
                  <div className="text-xs text-[#5A7470]">
                    Result: <strong>{rec.classicalPrediction || rec.quantumPrediction || "Pending"}</strong>
                    {rec.createdAt ? ` · ${new Date(rec.createdAt).toLocaleString()}` : ""}
                  </div>
                  {rec.clinicalNote && (
                    <div className="text-xs text-[#082827] bg-white border border-[#DFEBE8] rounded-xl px-3 py-2 mt-1">
                      Clinician Note: {rec.clinicalNote}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void handleDownloadOwnReport(rec.id)}
                  className="px-3.5 py-2 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer self-start sm:self-auto shrink-0"
                >
                  <Download size={14} /> Download Report
                </button>
              </div>
            ))}
          </div>
        )}
        <p className="text-[11px] text-[#5A7470] border-t border-[#DFEBE8] pt-3">
          Disclaimer: QureSight assists clinicians and does not replace professional medical advice or diagnosis.
        </p>
      </div>

      {/* Profile & Personal Information */}
      <form onSubmit={handleSaveProfile} className="bg-white rounded-3xl border border-[#DFEBE8] p-6 space-y-3 shadow-2xs">
        <h2 className="text-sm font-bold text-[#082827]">My Profile &amp; Permitted Personal Details</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="text"
            value={fullNameDraft}
            onChange={(e) => setFullNameDraft(e.target.value)}
            placeholder="Full Name"
            className="h-10 px-3 rounded-xl border border-[#DFEBE8] text-xs"
          />
          <input
            type="text"
            value={phoneDraft}
            onChange={(e) => setPhoneDraft(e.target.value)}
            placeholder="Phone Number (optional)"
            className="h-10 px-3 rounded-xl border border-[#DFEBE8] text-xs"
          />
          <button
            type="submit"
            disabled={savingProfile}
            className="h-10 px-4 rounded-xl bg-violet-700 hover:bg-violet-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            {savingProfile ? "Saving..." : "Update Personal Info"}
          </button>
        </div>
      </form>

      {/* Doctor-Approved Lab & ECG Reports */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-3xl border border-[#DFEBE8] p-6 space-y-3 shadow-2xs">
          <h2 className="text-sm font-bold text-[#082827]">My Laboratory Reports ({labReports.length})</h2>
          {labReports.length === 0 ? (
            <p className="text-xs text-[#5A7470]">No doctor-approved laboratory reports available yet.</p>
          ) : (
            <div className="space-y-2.5">
              {labReports.map((lr) => (
                <div key={lr.id} className="p-3 rounded-2xl border border-[#DFEBE8] bg-[#F7FAF9] text-xs space-y-1">
                  <div className="font-bold text-[#082827]">{lr.testType}</div>
                  <div className="font-mono text-[11px] text-[#5A7470]">
                    {lr.id} · Approved {lr.reviewedAt ? new Date(lr.reviewedAt).toLocaleDateString() : ""}
                  </div>
                  {lr.doctorReviewNotes && <div className="text-[#082827]">Doctor Note: {lr.doctorReviewNotes}</div>}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="bg-white rounded-3xl border border-[#DFEBE8] p-6 space-y-3 shadow-2xs">
          <h2 className="text-sm font-bold text-[#082827]">My ECG Reports ({ecgReports.length})</h2>
          {ecgReports.length === 0 ? (
            <p className="text-xs text-[#5A7470]">No doctor-approved ECG reports available yet.</p>
          ) : (
            <div className="space-y-2.5">
              {ecgReports.map((er) => (
                <div key={er.id} className="p-3 rounded-2xl border border-[#DFEBE8] bg-[#F7FAF9] flex items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-bold text-[#082827]">{er.predictedRhythm} ({er.leadName})</div>
                    <div className="font-mono text-[11px] text-[#5A7470]">
                      HR {er.heartRateBpm.toFixed(0)} bpm · Risk {er.riskScore}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDownloadEcgReport(er.id)}
                    className="px-3 py-1.5 rounded-lg bg-violet-700 text-white text-[11px] font-semibold cursor-pointer"
                  >
                    Download
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Live Privacy Boundary Verification */}
      <div className="bg-white rounded-3xl border border-[#DFEBE8] p-6 space-y-3 shadow-2xs">
        <h2 className="text-sm font-bold text-[#082827] flex items-center gap-2">
          <Lock size={15} className="text-violet-700" /> Verify Patient Read-Only Privacy (Server `403 Forbidden`)
        </h2>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() =>
              void runGuardCheck("write", () =>
                apiClient.post("/screenings", {
                  patient_id: user?.patientId || "PT-SELF",
                  quantum_prediction: "Benign",
                  quantum_confidence: 99,
                  classical_prediction: "Benign",
                  classical_confidence: 99,
                  risk_level: "Low",
                })
              )
            }
            className="px-3.5 py-2 rounded-xl border border-[#DFEBE8] bg-[#F7FAF9] hover:bg-amber-50 text-xs font-semibold cursor-pointer"
          >
            Test Edit/Create Record (403)
          </button>
          <button
            type="button"
            onClick={() => void runGuardCheck("datasets", () => apiClient.get("/datasets"))}
            className="px-3.5 py-2 rounded-xl border border-[#DFEBE8] bg-[#F7FAF9] hover:bg-amber-50 text-xs font-semibold cursor-pointer"
          >
            Test Lab Datasets (403)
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
