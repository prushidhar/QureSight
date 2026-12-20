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
import AccessibleAlertBanner from "@/components/common/AccessibleAlertBanner";
import VoiceStatusControls from "@/components/common/VoiceStatusControls";
import { useLanguage } from "@/context/LanguageContext";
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
  { labelKey: "doctor.suite.breastCancer", href: "/predict/breast-cancer", tagKey: "doctor.suite.breastCancerTag" },
  { labelKey: "doctor.suite.ckd", href: "/predict/chronic-kidney", tagKey: "doctor.suite.ckdTag" },
  { labelKey: "doctor.suite.ecg", href: "/predict/heart-disease", tagKey: "doctor.suite.ecgTag" },
  { labelKey: "doctor.suite.heartTabular", href: "/predict/heart-tabular", tagKey: "doctor.suite.heartTabularTag" },
  { labelKey: "doctor.suite.hepC", href: "/predict/hepatitis-c", tagKey: "doctor.suite.hepCTag" },
  { labelKey: "doctor.suite.liver", href: "/predict/liver-ilpd", tagKey: "doctor.suite.liverTag" },
  { labelKey: "doctor.suite.cxr", href: "/predict/cardiomegaly", tagKey: "doctor.suite.cxrTag" },
  { labelKey: "doctor.suite.neuro", href: "/predict/neurological", tagKey: "doctor.suite.neuroTag" },
];

export default function DoctorDashboardPage() {
  const { tKey } = useLanguage();
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authorized, setAuthorized] = useState<boolean | null>(null);
  const [screenings, setScreenings] = useState<ScreeningRecord[]>([]);
  const [datasets, setDatasets] = useState<DatasetItem[]>([]);
  const [assignedPatients, setAssignedPatients] = useState<AssignedPatientSummaryItem[]>([]);
  const [labReports, setLabReports] = useState<LabRequestItem[]>([]);
  const [selectedHistory, setSelectedHistory] = useState<PatientMedicalHistoryResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [guardCheck, setGuardCheck] = useState<{ status: number; detail: string } | null>(null);

  const loadDoctorData = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    setLoadError(null);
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
      } else {
        setLoadError("Unable to load saved screenings from the backend server. Click Refresh to retry.");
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
      <div data-no-translate="true" className="max-w-2xl mx-auto mt-10 bg-white rounded-3xl border border-amber-200 p-6 sm:p-8 text-center space-y-4 shadow-2xs">
        <ShieldAlert className="mx-auto text-amber-600" size={36} aria-hidden={true} />
        <h1 className="text-xl font-bold text-[#082827]">{tKey("doctor.deniedTitle")}</h1>
        <p className="text-sm text-[#5A7470]">
          {tKey("doctor.deniedDesc", { label: ROLE_METADATA[actualRole].label, role: actualRole })}
        </p>
        <Link
          href={getDashboardPathForRole(actualRole)}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#006766] text-white text-xs font-semibold hover:bg-[#084E4D]"
        >
          <span>{tKey("doctor.goToDashboard", { label: ROLE_METADATA[actualRole].label })}</span> <ArrowRight size={14} aria-hidden={true} />
        </Link>
      </div>
    );
  }

  const highRiskCount = screenings.filter((s) => s.riskLevel === "High").length;

  return (
    <div data-no-translate="true" className="max-w-6xl mx-auto space-y-6 pb-10">
      <div className="bg-white rounded-3xl border border-[#DFEBE8] p-4 sm:p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-4 shadow-2xs">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold ${ROLE_METADATA.CLINICIAN.badgeClass}`}>
              {tKey("doctor.portalBadge")}
            </span>
            <span className="text-[11px] font-mono text-[#5A7470]">/doctor</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#082827] flex items-center gap-2 break-words">
            <Stethoscope className="text-[#006766] shrink-0" size={24} aria-hidden={true} />
            <span>{tKey("doctor.title")}</span>
          </h1>
          <p className="text-xs text-[#5A7470] break-words">
            {tKey("doctor.signedInAs", { name: user?.fullName || user?.email || tKey("role.clinician") })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadDoctorData(true)}
            className="px-3.5 py-2 rounded-xl border border-[#DFEBE8] text-xs font-semibold text-[#082827] hover:bg-[#F7FAF9] flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} aria-hidden={true} /> <span>{tKey("doctor.refresh")}</span>
          </button>
          <Link
            href="/history"
            className="px-4 py-2 rounded-xl bg-[#006766] text-white text-xs font-semibold hover:bg-[#084E4D] flex items-center gap-1.5"
          >
            <History size={14} aria-hidden={true} /> <span>{tKey("doctor.caseHistory")}</span>
          </Link>
        </div>
      </div>

      {/* Load Error Banner (never silently show 0 records when server fails) */}
      {loadError && (
        <AccessibleAlertBanner
          severity="warning"
          title="History Load Warning"
          message={loadError}
        />
      )}

      {/* High-risk accessible banner + non-sensitive voice/audio cue for doctors */}
      {highRiskCount > 0 && (
        <AccessibleAlertBanner
          severity="high"
          title={tKey("doctor.highRiskAlertTitle", { count: highRiskCount })}
          message={tKey("doctor.highRiskAlertMsg")}
        >
          <VoiceStatusControls severity="high" compact className="mt-2 bg-white/90" />
        </AccessibleAlertBanner>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl border border-[#DFEBE8] p-5">
          <div className="text-[11px] font-mono uppercase text-[#5A7470]">{tKey("doctor.kpiScreenings")}</div>
          <div className="text-3xl font-bold text-[#082827] mt-1">{screenings.length}</div>
          <div className="text-[11px] text-[#5A7470] mt-1">{tKey("doctor.kpiScreeningsSub")}</div>
        </div>
        <div className="bg-white rounded-2xl border border-[#DFEBE8] p-5">
          <div className="text-[11px] font-mono uppercase text-[#5A7470]">{tKey("doctor.kpiHighRisk")}</div>
          <div className="text-3xl font-bold text-amber-700 mt-1">{highRiskCount}</div>
          <div className="text-[11px] text-[#5A7470] mt-1">{tKey("doctor.kpiHighRiskSub")}</div>
        </div>
        <div className="bg-white rounded-2xl border border-[#DFEBE8] p-5">
          <div className="text-[11px] font-mono uppercase text-[#5A7470]">{tKey("doctor.kpiDatasets")}</div>
          <div className="text-3xl font-bold text-[#006766] mt-1">{datasets.length}</div>
          <div className="text-[11px] text-[#5A7470] mt-1">{tKey("doctor.kpiDatasetsSub")}</div>
        </div>
      </div>

      {/* Diagnostic Suites Launcher */}
      <div className="bg-white rounded-3xl border border-[#DFEBE8] p-4 sm:p-6 space-y-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[#082827] flex items-center gap-2">
            <Activity size={16} className="text-[#006766] shrink-0" aria-hidden={true} /> <span>{tKey("doctor.suitesTitle")}</span>
          </h2>
          <Link href="/predict" className="text-xs font-semibold text-[#006766] hover:underline">
            {tKey("doctor.openIntakeHub")} →
          </Link>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {CLINICAL_SUITES.map((suite) => (
            <Link
              key={suite.href}
              href={suite.href}
              className="p-3.5 rounded-2xl border border-[#DFEBE8] bg-[#F7FAF9] hover:bg-[#E6F7F4]/60 hover:border-[#006766]/40 transition-all space-y-1"
            >
              <div className="text-xs font-bold text-[#082827]">{tKey(suite.labelKey)}</div>
              <div className="text-[10px] font-mono text-[#5A7470]">{tKey(suite.tagKey)}</div>
            </Link>
          ))}
        </div>
      </div>

      {/* Recent Scoped Screenings */}
      <div className="bg-white rounded-3xl border border-[#DFEBE8] p-4 sm:p-6 space-y-4 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[#082827] flex items-center gap-2">
            <FileText size={16} className="text-[#006766] shrink-0" aria-hidden={true} /> <span>{tKey("doctor.recentTitle")}</span>
          </h2>
          <span className="text-[11px] font-mono text-[#5A7470] flex items-center gap-1">
            <Database size={12} aria-hidden={true} /> {tKey("doctor.fullCrud")}
          </span>
        </div>
        <div
          tabIndex={0}
          role="region"
          aria-label={tKey("doctor.recentTitle")}
          className="overflow-x-auto border border-[#DFEBE8] rounded-2xl focus-visible:outline-2 focus-visible:outline-[#006766]"
        >
          <table className="w-full text-left text-xs min-w-[580px]">
            <thead className="bg-[#F7FAF9] text-[#5A7470] font-mono uppercase text-[10px] border-b border-[#DFEBE8]">
              <tr>
                <th className="py-2.5 px-3">{tKey("doctor.colPatient")}</th>
                <th className="py-2.5 px-3">{tKey("doctor.colModule")}</th>
                <th className="py-2.5 px-3">{tKey("doctor.colEngines")}</th>
                <th className="py-2.5 px-3">{tKey("doctor.colRisk")}</th>
                <th className="py-2.5 px-3">{tKey("doctor.colRelease")}</th>
                <th className="py-2.5 px-3">{tKey("doctor.colCreated")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DFEBE8]">
              {screenings.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[#5A7470]">
                    {tKey("doctor.noScreenings")}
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
                        {s.riskLevel === "High"
                          ? tKey("alert.severity.high")
                          : s.riskLevel === "Borderline"
                          ? tKey("alert.severity.borderline")
                          : s.riskLevel === "Low"
                          ? tKey("alert.severity.low")
                          : "—"}
                      </span>
                    </td>
                    <td className="py-2.5 px-3">
                      {s.doctorApproved !== false ? (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-emerald-50 text-emerald-700 border border-emerald-200">
                          {tKey("doctor.approved")}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleApproveScreening(s.id)}
                          className="px-2.5 py-1 rounded-lg bg-[#006766] text-white text-[10px] font-semibold cursor-pointer hover:bg-[#084E4D]"
                        >
                          {tKey("doctor.approve")}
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
        <div className="bg-white rounded-3xl border border-[#DFEBE8] p-4 sm:p-5 space-y-3 shadow-2xs">
          <h3 className="text-xs font-bold uppercase font-mono text-[#5A7470]">
            {tKey("doctor.assignedTitle", { count: assignedPatients.length })}
          </h3>
          <div className="divide-y divide-[#DFEBE8] text-xs">
            {assignedPatients.length === 0 ? (
              <p className="py-6 text-center text-[#5A7470]">{tKey("doctor.noPatients")}</p>
            ) : (
              assignedPatients.map((p) => (
                <div key={p.patientId} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-[#082827]">
                      {p.patientName || p.patientId} <span className="font-mono text-[10px] text-[#5A7470]">({p.patientId})</span>
                    </div>
                    <div className="text-[11px] text-[#5A7470]">
                      {tKey("doctor.patientCounts", { s: p.screeningsCount, l: p.labReportsCount, e: p.ecgReportsCount })}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleOpenHistory(p.patientId)}
                    className="px-3 py-1.5 rounded-lg border border-[#DFEBE8] hover:bg-[#E6F7F4] text-[11px] font-semibold text-[#006766] cursor-pointer"
                  >
                    {tKey("doctor.reviewHistory")}
                  </button>
                </div>
              ))
            )}
          </div>
          {selectedHistory && (
            <div className="mt-3 p-4 rounded-2xl bg-[#F7FAF9] border border-[#DFEBE8] space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-[#082827]">{tKey("doctor.historyLabel", { id: selectedHistory.patientId })}</span>
                <button
                  type="button"
                  onClick={() => setSelectedHistory(null)}
                  className="text-[11px] text-[#5A7470] hover:underline cursor-pointer"
                >
                  {tKey("form.close")}
                </button>
              </div>
              <div className="text-[#5A7470] font-mono text-[11px]">
                {tKey("doctor.patientCounts", {
                  s: selectedHistory.screenings.length,
                  l: selectedHistory.labReports.length,
                  e: selectedHistory.ecgReports.length,
                })}
              </div>
              {selectedHistory.screenings.length > 0 && (
                <div className="space-y-1.5 pt-1 border-t border-[#DFEBE8]">
                  {selectedHistory.screenings.slice(0, 5).map((sc) => (
                    <div key={sc.id} className="p-2 rounded-xl bg-white border border-[#DFEBE8] flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-[#082827]">{sc.diseaseType}</div>
                        <div className="text-[10.5px] font-mono text-[#5A7470]">
                          {sc.classicalPrediction} / {sc.quantumPrediction} · {new Date(sc.createdAt).toLocaleDateString()}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                          sc.riskLevel === "High"
                            ? "bg-red-50 text-red-700 border border-red-200"
                            : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                        }`}
                      >
                        {sc.riskLevel}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {selectedHistory.ecgReports.length > 0 && (
                <div className="space-y-1.5 pt-1 border-t border-[#DFEBE8]">
                  {selectedHistory.ecgReports.slice(0, 5).map((er) => (
                    <div key={er.id} className="p-2 rounded-xl bg-white border border-[#DFEBE8] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                      <span className="font-semibold text-[#082827]">ECG #{er.recordId}: {er.predictedRhythm}</span>
                      <span className={er.isAbnormal ? "text-red-700 font-bold" : "text-emerald-700 font-bold"}>
                        HR {Math.round(er.heartRateBpm)} bpm
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="bg-white rounded-3xl border border-[#DFEBE8] p-4 sm:p-5 space-y-3 shadow-2xs">
          <h3 className="text-xs font-bold uppercase font-mono text-[#5A7470]">
            {tKey("doctor.labQueueTitle", { count: labReports.length })}
          </h3>
          <div className="divide-y divide-[#DFEBE8] text-xs">
            {labReports.length === 0 ? (
              <p className="py-6 text-center text-[#5A7470]">{tKey("doctor.noLabReports")}</p>
            ) : (
              labReports.map((lr) => (
                <div key={lr.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-[#082827]">{lr.testType} ({lr.patientId})</div>
                    <div className="text-[11px] font-mono text-[#5A7470]">
                      {tKey("doctor.statusMeta", { status: lr.status, validation: lr.validationStatus })}
                    </div>
                  </div>
                  {lr.doctorApproved ? (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-emerald-50 text-emerald-700 border border-emerald-200">
                      {tKey("doctor.approved")}
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleReviewLab(lr.id)}
                      className="px-3 py-1.5 rounded-lg bg-[#006766] text-white text-[10px] font-semibold cursor-pointer hover:bg-[#084E4D]"
                    >
                      {tKey("doctor.reviewAndApprove")}
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Role Boundary Verification */}
      <div className="bg-white rounded-3xl border border-[#DFEBE8] p-4 sm:p-6 space-y-3 shadow-2xs">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-[#082827] flex items-center gap-2">
              <Lock size={15} className="text-[#006766] shrink-0" aria-hidden={true} /> <span>{tKey("doctor.guardTitle")}</span>
            </h2>
            <p className="text-xs text-[#5A7470]">{tKey("doctor.guardDesc")}</p>
          </div>
          <button
            type="button"
            onClick={() => void runAdminGuardCheck()}
            className="px-4 py-2 rounded-xl border border-[#DFEBE8] bg-[#F7FAF9] hover:bg-amber-50 text-xs font-semibold text-[#082827] cursor-pointer shrink-0"
          >
            {tKey("doctor.guardBtn")}
          </button>
        </div>
        {guardCheck && (
          <AccessibleAlertBanner
            severity={guardCheck.status === 403 ? "warning" : "info"}
            title={`HTTP ${guardCheck.status}`}
            message={guardCheck.detail}
          />
        )}
      </div>
    </div>
  );
}
