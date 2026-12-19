"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Stethoscope,
  History,
  Database,
  ShieldAlert,
  ArrowRight,
  Lock,
  Activity,
  FileText,
  RefreshCw,
} from "lucide-react";
import { apiClient } from "@/lib/api";
import { AuthService, type UserProfile } from "@/services/auth.service";
import { DatasetService, type DatasetItem } from "@/services/dataset.service";
import {
  LabService,
  type AssignedPatientSummaryItem,
  type LabRequestItem,
  type PatientMedicalHistoryResponse,
} from "@/services/lab.service";
import { showToast } from "@/components/common/ToastNotification";
import { getDashboardPathForRole, normalizeUserRole, ROLE_METADATA } from "@/lib/roleRouting";

interface ScreeningRecord {
  id: string;
  patientId?: string;
  patientName?: string;
  diseaseType?: string;
  riskLevel?: string;
  riskScore?: number | null;
  quantumPrediction?: string;
  classicalPrediction?: string;
  clinicalNote?: string | null;
  doctorApproved?: boolean;
  createdAt?: string;
}

const CLINICAL_SUITES = [
  { label: "Breast Cancer Cytology", href: "/predict/breast-cancer", tag: "WDBC 30-Feature" },
  { label: "Chronic Kidney Disease", href: "/predict/chronic-kidney", tag: "Lab Panel" },
  { label: "Cardiac ECG Studio", href: "/predict/heart-disease", tag: "ECG + Signal" },
  { label: "Heart Disease Tabular", href: "/predict/heart-tabular", tag: "Clinical Vitals" },
  { label: "Hepatitis C Panel", href: "/predict/hepatitis-c", tag: "Serum Markers" },
  { label: "Liver ILPD", href: "/predict/liver-ilpd", tag: "Hepatic Panel" },
  { label: "Cardiomegaly CXR", href: "/predict/cardiomegaly", tag: "Chest X-Ray" },
  { label: "Neurological Suite", href: "/predict/neurological", tag: "MRI / Biomarkers" },
];

export default function DoctorDashboardPage() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  const [screenings, setScreenings] = useState<ScreeningRecord[]>([]);
  const [datasets, setDatasets] = useState<DatasetItem[]>([]);
  const [assignedPatients, setAssignedPatients] = useState<AssignedPatientSummaryItem[]>([]);
  const [labReports, setLabReports] = useState<LabRequestItem[]>([]);
  const [selectedHistory, setSelectedHistory] = useState<PatientMedicalHistoryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [guardCheck, setGuardCheck] = useState<{ status: number; detail: string } | null>(null);

  const loadDoctorData = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    try {
      const me = await AuthService.getCurrentUser();
      setUser(me);
      if (normalizeUserRole(me?.role) !== "CLINICIAN") {
        setAuthorized(false);
        return;
      }
      setAuthorized(true);
      const [scRes, dsRes, patRes, labRes] = await Promise.allSettled([
        apiClient.get<ScreeningRecord[]>("/screenings", { params: { limit: 25, offset: 0 } }),
        DatasetService.listDatasets(25, 0),
        LabService.listAssignedPatients(),
        LabService.listRequests(),
      ]);
      if (scRes.status === "fulfilled") {
        setScreenings(Array.isArray(scRes.value.data) ? scRes.value.data : []);
      }
      if (dsRes.status === "fulfilled") {
        setDatasets(dsRes.value);
      }
      if (patRes.status === "fulfilled") {
        setAssignedPatients(patRes.value);
      }
      if (labRes.status === "fulfilled") {
        setLabReports(labRes.value);
      }
    } catch {
      setAuthorized(false);
    } finally {
      setLoading(false);
    }
  }, []);

  const handleApproveScreening = async (screeningId: string) => {
    try {
      await LabService.approveScreening(screeningId, true);
      showToast({ title: "Approved", message: "Prediction released to patient portal.", type: "success" });
      await loadDoctorData();
    } catch {
      showToast({ title: "Approval Failed", message: "Could not approve screening.", type: "warning" });
    }
  };

  const handleReviewLab = async (requestId: string) => {
    try {
      await LabService.reviewLabReport(requestId, true, "Reviewed and approved by clinician.");
      showToast({ title: "Lab Report Approved", message: "Lab report marked reviewed & released.", type: "success" });
      await loadDoctorData();
    } catch {
      showToast({ title: "Review Failed", message: "Could not review lab report.", type: "warning" });
    }
  };

  const handleOpenHistory = async (patientId: string) => {
    try {
      const history = await LabService.getPatientHistory(patientId);
      setSelectedHistory(history);
    } catch {
      showToast({ title: "Access Denied", message: "Could not load patient medical history.", type: "warning" });
    }
  };

  useEffect(() => {
    let active = true;
    const run = async () => {
      if (!active) return;
      await loadDoctorData(false);
    };
    void run();
    return () => {
      active = false;
    };
  }, [loadDoctorData]);

  const runAdminGuardCheck = async () => {
    try {
      const res = await apiClient.get("/admin/audit-logs");
      setGuardCheck({ status: res.status, detail: "Unexpectedly allowed." });
    } catch (err: unknown) {
      const e = err as { response?: { status?: number; data?: { detail?: string } } };
      setGuardCheck({
        status: e?.response?.status ?? 0,
        detail: e?.response?.data?.detail || "Access denied by server RBAC policy.",
      });
    }
  };

  if (authorized === false) {
    const actualRole = normalizeUserRole(user?.role);
    return (
      <div className="max-w-2xl mx-auto mt-10 bg-white rounded-3xl border border-amber-200 p-8 text-center space-y-4 shadow-2xs">
        <ShieldAlert className="mx-auto text-amber-600" size={36} />
        <h1 className="text-xl font-bold text-[#082827]">Doctor / Clinician Portal Only</h1>
        <p className="text-sm text-[#5A7470]">
          Your server-verified role is <strong>{ROLE_METADATA[actualRole].label}</strong> ({actualRole}). Access to the Doctor Dashboard is restricted to <code className="font-mono">CLINICIAN</code> accounts.
        </p>
        <Link
          href={getDashboardPathForRole(actualRole)}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#006766] text-white text-xs font-semibold hover:bg-[#084E4D]"
        >
          Go to {ROLE_METADATA[actualRole].label} Dashboard <ArrowRight size={14} />
        </Link>
      </div>
    );
  }

  const highRiskCount = screenings.filter((s) => s.riskLevel === "High").length;

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-10">
      <div className="bg-white rounded-3xl border border-[#DFEBE8] p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4 shadow-2xs">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold ${ROLE_METADATA.CLINICIAN.badgeClass}`}>
              CLINICIAN PORTAL
            </span>
            <span className="text-[11px] font-mono text-[#5A7470]">/doctor</span>
          </div>
          <h1 className="text-2xl font-bold text-[#082827] flex items-center gap-2">
            <Stethoscope className="text-[#006766]" size={24} />
            Doctor &amp; Clinician Dashboard
          </h1>
          <p className="text-xs text-[#5A7470]">
            Signed in as <strong>{user?.fullName || user?.email || "Clinician"}</strong> · Access scoped strictly to your own and explicitly assigned patient records.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadDoctorData(true)}
            className="px-3.5 py-2 rounded-xl border border-[#DFEBE8] text-xs font-semibold text-[#082827] hover:bg-[#F7FAF9] flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Refresh
          </button>
          <Link
            href="/history"
            className="px-4 py-2 rounded-xl bg-[#006766] text-white text-xs font-semibold hover:bg-[#084E4D] flex items-center gap-1.5"
          >
            <History size={14} /> Case History
          </Link>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl border border-[#DFEBE8] p-5">
          <div className="text-[11px] font-mono uppercase text-[#5A7470]">Accessible Screenings</div>
          <div className="text-3xl font-bold text-[#082827] mt-1">{screenings.length}</div>
          <div className="text-[11px] text-[#5A7470] mt-1">Own + explicitly assigned patients</div>
        </div>
        <div className="bg-white rounded-2xl border border-[#DFEBE8] p-5">
          <div className="text-[11px] font-mono uppercase text-[#5A7470]">High-Risk Flagged</div>
          <div className="text-3xl font-bold text-amber-700 mt-1">{highRiskCount}</div>
          <div className="text-[11px] text-[#5A7470] mt-1">Require clinician review &amp; follow-up</div>
        </div>
        <div className="bg-white rounded-2xl border border-[#DFEBE8] p-5">
          <div className="text-[11px] font-mono uppercase text-[#5A7470]">Clinical CSV Datasets</div>
          <div className="text-3xl font-bold text-[#006766] mt-1">{datasets.length}</div>
          <div className="text-[11px] text-[#5A7470] mt-1">Upload, export &amp; delete enabled</div>
        </div>
      </div>

      {/* Diagnostic Suites Launcher */}
      <div className="bg-white rounded-3xl border border-[#DFEBE8] p-6 space-y-4 shadow-2xs">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-[#082827] flex items-center gap-2">
            <Activity size={16} className="text-[#006766]" /> Authorized Diagnostic Suites (All 8 Modules)
          </h2>
          <Link href="/predict" className="text-xs font-semibold text-[#006766] hover:underline">
            Open Intake Hub →
          </Link>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {CLINICAL_SUITES.map((suite) => (
            <Link
              key={suite.href}
              href={suite.href}
              className="p-3.5 rounded-2xl border border-[#DFEBE8] bg-[#F7FAF9] hover:bg-[#E6F7F4]/60 hover:border-[#006766]/40 transition-all space-y-1"
            >
              <div className="text-xs font-bold text-[#082827]">{suite.label}</div>
              <div className="text-[10px] font-mono text-[#5A7470]">{suite.tag}</div>
            </Link>
          ))}
        </div>
      </div>

      {/* Recent Scoped Screenings */}
      <div className="bg-white rounded-3xl border border-[#DFEBE8] p-6 space-y-4 shadow-2xs">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-[#082827] flex items-center gap-2">
            <FileText size={16} className="text-[#006766]" /> Recent Scoped Patient Screenings
          </h2>
          <span className="text-[11px] font-mono text-[#5A7470] flex items-center gap-1">
            <Database size={12} /> Full CRUD &amp; Export Authorized
          </span>
        </div>
        <div
          tabIndex={0}
          role="region"
          aria-label="Accessible patient screenings table"
          className="overflow-x-auto border border-[#DFEBE8] rounded-2xl focus-visible:outline-2 focus-visible:outline-[#006766]"
        >
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F7FAF9] text-[#5A7470] font-mono uppercase text-[10px] border-b border-[#DFEBE8]">
              <tr>
                <th className="py-2.5 px-3">Patient</th>
                <th className="py-2.5 px-3">Module</th>
                <th className="py-2.5 px-3">Classical / Quantum</th>
                <th className="py-2.5 px-3">Risk</th>
                <th className="py-2.5 px-3">Patient Release</th>
                <th className="py-2.5 px-3">Created</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DFEBE8]">
              {screenings.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[#5A7470]">
                    No screenings yet for your clinician account or assigned patients.
                  </td>
                </tr>
              ) : (
                screenings.slice(0, 10).map((s) => (
                  <tr key={s.id} className="hover:bg-[#F7FAF9]">
                    <td className="py-2.5 px-3 font-semibold text-[#082827]">
                      {s.patientName || s.patientId || s.id}
                      <span className="block font-mono text-[10px] text-[#5A7470]">{s.patientId || s.id}</span>
                    </td>
                    <td className="py-2.5 px-3 text-[#5A7470]">{s.diseaseType || "—"}</td>
                    <td className="py-2.5 px-3 font-mono text-[11px]">
                      {s.classicalPrediction || "—"} / {s.quantumPrediction || "—"}
                    </td>
                    <td className="py-2.5 px-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                          s.riskLevel === "High"
                            ? "bg-red-50 text-red-700 border border-red-200"
                            : s.riskLevel === "Borderline"
                            ? "bg-amber-50 text-amber-800 border border-amber-200"
                            : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                        }`}
                      >
                        {s.riskLevel || "—"}
                      </span>
                    </td>
                    <td className="py-2.5 px-3">
                      {s.doctorApproved !== false ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-emerald-50 text-emerald-700 border border-emerald-200">
                          Approved
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleApproveScreening(s.id)}
                          className="px-2.5 py-1 rounded-lg bg-[#006766] text-white text-[10px] font-semibold cursor-pointer hover:bg-[#084E4D]"
                        >
                          Approve
                        </button>
                      )}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-[#5A7470]">
                      {s.createdAt ? new Date(s.createdAt).toLocaleDateString() : "—"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Assigned Patients & Submitted Lab Reports */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-3xl border border-[#DFEBE8] p-5 space-y-3 shadow-2xs">
          <h3 className="text-xs font-bold uppercase font-mono text-[#5A7470]">
            Assigned Patients &amp; Medical History ({assignedPatients.length})
          </h3>
          <div className="divide-y divide-[#DFEBE8] text-xs">
            {assignedPatients.length === 0 ? (
              <p className="py-6 text-center text-[#5A7470]">No patients assigned or recorded yet.</p>
            ) : (
              assignedPatients.map((p) => (
                <div key={p.patientId} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-[#082827]">
                      {p.patientName || p.patientId} <span className="font-mono text-[10px] text-[#5A7470]">({p.patientId})</span>
                    </div>
                    <div className="text-[11px] text-[#5A7470]">
                      Screenings: {p.screeningsCount} · Labs: {p.labReportsCount} · ECG: {p.ecgReportsCount}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleOpenHistory(p.patientId)}
                    className="px-3 py-1.5 rounded-lg border border-[#DFEBE8] hover:bg-[#E6F7F4] text-[11px] font-semibold text-[#006766] cursor-pointer"
                  >
                    Review History
                  </button>
                </div>
              ))
            )}
          </div>
          {selectedHistory && (
            <div className="mt-3 p-3.5 rounded-2xl bg-[#F7FAF9] border border-[#DFEBE8] space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-[#082827]">History: {selectedHistory.patientId}</span>
                <button
                  type="button"
                  onClick={() => setSelectedHistory(null)}
                  className="text-[11px] text-[#5A7470] hover:underline cursor-pointer"
                >
                  Close
                </button>
              </div>
              <div className="text-[#5A7470]">
                {selectedHistory.screenings.length} screenings · {selectedHistory.labReports.length} lab reports · {selectedHistory.ecgReports.length} ECG reports
              </div>
            </div>
          )}
        </div>

        <div className="bg-white rounded-3xl border border-[#DFEBE8] p-5 space-y-3 shadow-2xs">
          <h3 className="text-xs font-bold uppercase font-mono text-[#5A7470]">
            Laboratory Reports Queue ({labReports.length})
          </h3>
          <div className="divide-y divide-[#DFEBE8] text-xs">
            {labReports.length === 0 ? (
              <p className="py-6 text-center text-[#5A7470]">No laboratory reports submitted yet.</p>
            ) : (
              labReports.map((lr) => (
                <div key={lr.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-[#082827]">{lr.testType} ({lr.patientId})</div>
                    <div className="text-[11px] font-mono text-[#5A7470]">
                      Status: {lr.status} · Validation: {lr.validationStatus}
                    </div>
                  </div>
                  {lr.doctorApproved ? (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-emerald-50 text-emerald-700 border border-emerald-200">
                      Approved
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleReviewLab(lr.id)}
                      className="px-3 py-1.5 rounded-lg bg-[#006766] text-white text-[10px] font-semibold cursor-pointer hover:bg-[#084E4D]"
                    >
                      Review &amp; Approve
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Role Boundary Verification */}
      <div className="bg-white rounded-3xl border border-[#DFEBE8] p-6 space-y-3 shadow-2xs">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-[#082827] flex items-center gap-2">
              <Lock size={15} className="text-[#006766]" /> Verify Restricted Access (Admin Guard)
            </h2>
            <p className="text-xs text-[#5A7470]">
              Clinicians cannot manage roles or read the global audit log (`403 Forbidden`).
            </p>
          </div>
          <button
            type="button"
            onClick={() => void runAdminGuardCheck()}
            className="px-4 py-2 rounded-xl border border-[#DFEBE8] bg-[#F7FAF9] hover:bg-amber-50 text-xs font-semibold text-[#082827] cursor-pointer"
          >
            Test GET /admin/audit-logs
          </button>
        </div>
        {guardCheck && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs font-mono text-amber-900">
            HTTP {guardCheck.status}: {guardCheck.detail}
          </div>
        )}
      </div>
    </div>
  );
}
