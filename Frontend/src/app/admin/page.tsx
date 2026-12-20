"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ShieldCheck,
  ShieldAlert,
  Users,
  Activity,
  Lock,
  RefreshCw,
  UserCheck,
  FileSearch,
  Trash2,
  Plus,
  LogOut,
  Eye,
  EyeOff,
  Loader2,
  ArrowRight,
  CheckCircle2,
  XCircle,
  Clock,
  ClipboardList,
  UserPlus,
  Search,
  X,
} from "lucide-react";
import {
  AdminService,
  type AccountApprovalItem,
  type AdminActivityLogItem,
  type AdminPatientDirectoryItem,
  type AdminUserSummary,
  type AuditLogItem,
  type PatientAssignmentItem,
  type PerformanceMetricsSnapshot,
  type SecurityEventsResponse,
  type SystemSettingItem,
} from "@/services/admin.service";
import { AuthService, type UserProfile } from "@/services/auth.service";
import { isFirebaseConfigured } from "@/lib/firebase";
import BrandLogo from "@/components/common/BrandLogo";
import ToastContainer, { showToast } from "@/components/common/ToastNotification";
import {
  ROLE_METADATA,
  ROLE_ORDER,
  getDashboardPathForRole,
  normalizeUserRole,
  type UserRole,
} from "@/lib/roleRouting";

export default function AdminOnlyPage() {
  const [authState, setAuthState] = useState<"checking" | "unauthenticated" | "forbidden" | "authorized">("checking");
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  // Admin-only login form state (when unauthenticated at /admin)
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loggingIn, setLoggingIn] = useState(false);
  const [loginError, setLoginError] = useState("");

  // Dashboard tabs (Admin Activity Logs is strictly last)
  const [activeTab, setActiveTab] = useState<
    "audit" | "users" | "approvals" | "assignments" | "security" | "settings" | "performance" | "demo" | "activity"
  >("audit");

  // Audit state
  const [auditItems, setAuditItems] = useState<AuditLogItem[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditOffset, setAuditOffset] = useState(0);
  const [actionFilter, setActionFilter] = useState("");
  const [outcomeFilter, setOutcomeFilter] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [resourceFilter, setResourceFilter] = useState("");
  const [loadingAudit, setLoadingAudit] = useState(false);

  // Users state
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [updatingUserId, setUpdatingUserId] = useState<number | null>(null);
  const [patientIdDrafts, setPatientIdDrafts] = useState<Record<number, string>>({});
  const [createEmail, setCreateEmail] = useState("");
  const [createFullName, setCreateFullName] = useState("");
  const [createPassword, setCreatePassword] = useState("");
  const [createRole, setCreateRole] = useState<UserRole>("CLINICIAN");
  const [createPatientId, setCreatePatientId] = useState("");
  const [creatingUser, setCreatingUser] = useState(false);

  // Security Events, System Settings & Performance state
  const [securityEvents, setSecurityEvents] = useState<SecurityEventsResponse | null>(null);
  const [systemSettings, setSystemSettings] = useState<SystemSettingItem[]>([]);
  const [settingDrafts, setSettingDrafts] = useState<Record<string, string>>({});
  const [savingSettings, setSavingSettings] = useState(false);
  const [perfMetrics, setPerfMetrics] = useState<PerformanceMetricsSnapshot | null>(null);

  // Patient Assignments state
  const [assignments, setAssignments] = useState<PatientAssignmentItem[]>([]);
  const [patientRegistry, setPatientRegistry] = useState<AdminPatientDirectoryItem[]>([]);
  const [newPatientId, setNewPatientId] = useState("");
  const [selectedClinicianId, setSelectedClinicianId] = useState<number | "">("");

  // Account Approval state
  const [approvals, setApprovals] = useState<AccountApprovalItem[]>([]);
  const [approvalTotal, setApprovalTotal] = useState(0);
  const [approvalCounts, setApprovalCounts] = useState({ pending: 0, approved: 0, rejected: 0, total: 0 });
  const [approvalStatusFilter, setApprovalStatusFilter] = useState<"PENDING" | "APPROVED" | "REJECTED" | "ALL">("PENDING");
  const [approvalRoleFilter, setApprovalRoleFilter] = useState<"ALL" | "CLINICIAN" | "LAB_TECH">("ALL");
  const [approvalSearch, setApprovalSearch] = useState("");
  const [loadingApprovals, setLoadingApprovals] = useState(false);
  const [reviewingAccount, setReviewingAccount] = useState<AccountApprovalItem | null>(null);
  const [decisionNotes, setDecisionNotes] = useState("");
  const [decidingUserId, setDecidingUserId] = useState<number | null>(null);

  // Read-only Admin Activity Logs state
  const [activityItems, setActivityItems] = useState<AdminActivityLogItem[]>([]);
  const [activityTotal, setActivityTotal] = useState(0);
  const [activityOffset, setActivityOffset] = useState(0);
  const [activityAdmins, setActivityAdmins] = useState<string[]>([]);
  const [activitySearch, setActivitySearch] = useState("");
  const [activityAdminFilter, setActivityAdminFilter] = useState("");
  const [activityActionFilter, setActivityActionFilter] = useState("");
  const [activityDateFilter, setActivityDateFilter] = useState("");
  const [loadingActivity, setLoadingActivity] = useState(false);

  // Live R4 Demo state
  const [rawAccessTestResult, setRawAccessTestResult] = useState<{ status: number; detail: string } | null>(null);
  const [rateLimitResults, setRateLimitResults] = useState<
    Array<{ attempt: number; status: number; retryAfter?: string; detail?: string; remaining?: number }>
  >([]);

  const loadAuditLogs = useCallback(
    async (
      offsetVal = auditOffset,
      overrides?: {
        action?: string;
        outcome?: string;
        actor_role?: string;
        resource_type?: string;
      }
    ) => {
      setLoadingAudit(true);
      const nextAction = (overrides?.action ?? actionFilter).trim();
      const nextOutcome = (overrides?.outcome ?? outcomeFilter).trim();
      const nextRole = (overrides?.actor_role ?? roleFilter).trim();
      const nextResource = (overrides?.resource_type ?? resourceFilter).trim();
      try {
        const resp = await AdminService.listAuditLogs({
          limit: 20,
          offset: offsetVal,
          action: nextAction || undefined,
          outcome: nextOutcome || undefined,
          actor_role: nextRole || undefined,
          resource_type: nextResource || undefined,
        });
        setAuditItems(resp.items || []);
        setAuditTotal(resp.total || 0);
        setAuthState("authorized");
        setErrorBanner(null);
      } catch (err: unknown) {
        const e = err as { response?: { status?: number; data?: { detail?: string } } };
        const status = e?.response?.status;
        if (status === 401) {
          setAuthState("unauthenticated");
        } else if (status === 403) {
          setAuthState("forbidden");
          setErrorBanner(
            e?.response?.data?.detail ||
              "HTTP 403 Forbidden: Only server-verified ADMIN accounts can access role governance and audit logs."
          );
        } else {
          const msg = e?.response?.data?.detail || "Failed to query audit log.";
          setErrorBanner(msg);
          showToast({ title: "Audit Filter Error", message: msg, type: "warning" });
        }
      } finally {
        setLoadingAudit(false);
      }
    },
    [auditOffset, actionFilter, outcomeFilter, roleFilter, resourceFilter]
  );

  const loadApprovals = useCallback(
    async (overrides?: { status?: string; role?: string; search?: string }) => {
      setLoadingApprovals(true);
      const nextStatus = overrides?.status ?? approvalStatusFilter;
      const nextRole = overrides?.role ?? approvalRoleFilter;
      const nextSearch = (overrides?.search ?? approvalSearch).trim();
      try {
        const resp = await AdminService.listApprovals({
          status: nextStatus,
          role: nextRole,
          search: nextSearch || undefined,
          limit: 50,
          offset: 0,
        });
        setApprovals(resp.items || []);
        setApprovalTotal(resp.total || 0);
        setApprovalCounts(resp.counts || { pending: 0, approved: 0, rejected: 0, total: 0 });
      } catch {
        // handled by admin guard
      } finally {
        setLoadingApprovals(false);
      }
    },
    [approvalStatusFilter, approvalRoleFilter, approvalSearch]
  );

  const loadActivityLogs = useCallback(
    async (
      offsetVal = activityOffset,
      overrides?: { search?: string; admin_email?: string; action?: string; date?: string }
    ) => {
      setLoadingActivity(true);
      const nextSearch = (overrides?.search ?? activitySearch).trim();
      const nextAdmin = (overrides?.admin_email ?? activityAdminFilter).trim();
      const nextAction = (overrides?.action ?? activityActionFilter).trim();
      const nextDate = (overrides?.date ?? activityDateFilter).trim();
      try {
        const resp = await AdminService.listAdminActivityLogs({
          limit: 20,
          offset: offsetVal,
          search: nextSearch || undefined,
          admin_email: nextAdmin || undefined,
          action: nextAction || undefined,
          date: nextDate || undefined,
        });
        setActivityItems(resp.items || []);
        setActivityTotal(resp.total || 0);
        setActivityAdmins(resp.admins || []);
      } catch {
        // handled by admin guard
      } finally {
        setLoadingActivity(false);
      }
    },
    [activityOffset, activitySearch, activityAdminFilter, activityActionFilter, activityDateFilter]
  );

  const loadUsers = useCallback(async () => {
    setLoadingUsers(true);
    try {
      const resp = await AdminService.listUsers({ limit: 50, offset: 0 });
      setUsers(resp.users || []);
      const drafts: Record<number, string> = {};
      resp.users.forEach((u) => {
        drafts[u.id] = u.patientId || "";
      });
      setPatientIdDrafts(drafts);
      const firstStaff = resp.users.find(
        (u) => (u.role === "CLINICIAN" || u.role === "LAB_TECH") && u.isActive
      );
      if (firstStaff && selectedClinicianId === "") {
        setSelectedClinicianId(firstStaff.id);
      }
    } catch (err: unknown) {
      const e = err as { response?: { status?: number } };
      if (e?.response?.status === 403) {
        setAuthState("forbidden");
      } else if (e?.response?.status === 401) {
        setAuthState("unauthenticated");
      }
    } finally {
      setLoadingUsers(false);
    }
  }, [selectedClinicianId]);

  const loadAssignments = useCallback(async () => {
    try {
      const [rows, registry] = await Promise.all([
        AdminService.listAssignments(50, 0),
        AdminService.listPatientRegistry(100),
      ]);
      setAssignments(rows || []);
      setPatientRegistry(registry || []);
    } catch {
      // handled cleanly by admin guard
    }
  }, []);

  const loadGovernanceTelemetry = useCallback(async () => {
    try {
      const [sec, cfg, perf] = await Promise.all([
        AdminService.getSecurityEvents(50),
        AdminService.getSystemSettings(),
        AdminService.getPerformanceMetrics(),
      ]);
      setSecurityEvents(sec);
      setSystemSettings(cfg);
      const drafts: Record<string, string> = {};
      cfg.forEach((item) => {
        drafts[item.key] = item.value;
      });
      setSettingDrafts(drafts);
      setPerfMetrics(perf);
    } catch {
      // handled cleanly by admin guard
    }
  }, []);

  const initializeAdminPortal = useCallback(async () => {
    setAuthState("checking");
    try {
      const user = await AuthService.bootstrapSession();
      if (!user) {
        setCurrentUser(null);
        setAuthState("unauthenticated");
        return;
      }
      setCurrentUser(user);
      if (normalizeUserRole(user.role) !== "ADMIN") {
        setAuthState("forbidden");
        setErrorBanner(
          `Access denied: your account role is '${normalizeUserRole(user.role)}'. Only ADMIN accounts may open /admin.`
        );
        return;
      }
      setAuthState("authorized");
      await Promise.all([
        loadAuditLogs(0),
        loadUsers(),
        loadApprovals(),
        loadAssignments(),
        loadGovernanceTelemetry(),
        loadActivityLogs(0),
      ]);
    } catch {
      setCurrentUser(null);
      setAuthState("unauthenticated");
    }
  }, [loadAuditLogs, loadUsers, loadApprovals, loadAssignments, loadGovernanceTelemetry, loadActivityLogs]);

  useEffect(() => {
    void initializeAdminPortal();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAdminSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError("");
    if (!loginEmail.trim() || !loginPassword) {
      setLoginError("Please enter your administrator email and password.");
      return;
    }
    setLoggingIn(true);
    try {
      let response;
      if (isFirebaseConfigured()) {
        try {
          response = await AuthService.firebaseLogin({
            email: loginEmail.trim(),
            password: loginPassword,
            expectedRole: "ADMIN",
          });
        } catch (firebaseErr) {
          const fbMsg = firebaseErr instanceof Error ? firebaseErr.message : "";
          const isRoleOrPolicyRejection =
            fbMsg.startsWith("Access denied") || fbMsg.toLowerCase().includes("disabled");
          if (isRoleOrPolicyRejection) {
            throw firebaseErr;
          }
          response = await AuthService.login({
            email: loginEmail.trim(),
            password: loginPassword,
            expectedRole: "ADMIN",
          });
        }
      } else {
        response = await AuthService.login({
          email: loginEmail.trim(),
          password: loginPassword,
          expectedRole: "ADMIN",
        });
      }
      setCurrentUser(response.user);
      setLoginPassword("");
      setAuthState("authorized");
      await Promise.all([
        loadAuditLogs(0),
        loadUsers(),
        loadApprovals(),
        loadAssignments(),
        loadGovernanceTelemetry(),
        loadActivityLogs(0),
      ]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Administrator authentication failed.";
      setLoginError(msg);
    } finally {
      setLoggingIn(false);
    }
  };

  const handleAdminGoogleSignIn = async () => {
    setLoginError("");
    if (!isFirebaseConfigured()) {
      setLoginError("Firebase Authentication is not configured in environment variables.");
      return;
    }
    setLoggingIn(true);
    try {
      const res = await AuthService.firebaseGoogleLogin("ADMIN");
      if (res.redirecting || !res.authResponse) return;
      setCurrentUser(res.authResponse.user);
      setAuthState("authorized");
      await Promise.all([
        loadAuditLogs(0),
        loadUsers(),
        loadApprovals(),
        loadAssignments(),
        loadGovernanceTelemetry(),
        loadActivityLogs(0),
      ]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Google administrator sign-in failed.";
      setLoginError(msg);
    } finally {
      setLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await AuthService.logout();
    setCurrentUser(null);
    setAuthState("unauthenticated");
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!createEmail.trim() || !createFullName.trim() || !createPassword) return;
    setCreatingUser(true);
    try {
      const created = await AdminService.createUser({
        email: createEmail.trim(),
        fullName: createFullName.trim(),
        password: createPassword,
        role: createRole,
        patientId: createRole === "PATIENT" ? createPatientId.trim() || undefined : undefined,
      });
      setUsers((prev) => [...prev, created]);
      setCreateEmail("");
      setCreateFullName("");
      setCreatePassword("");
      setCreatePatientId("");
      showToast({
        title: "Account Created",
        message: `Created ${created.roleName || created.role} account for ${created.email}.`,
        type: "success",
      });
      await Promise.all([loadAssignments(), loadAuditLogs(0), loadActivityLogs(0)]);
    } catch (err: unknown) {
      const ex = err as { response?: { data?: { detail?: string } } };
      showToast({
        title: "Creation Failed",
        message: ex?.response?.data?.detail || "Could not create user account.",
        type: "warning",
      });
    } finally {
      setCreatingUser(false);
    }
  };

  const handleRoleUpdate = async (userId: number, newRole: UserRole, patientIdOverride?: string | null) => {
    setUpdatingUserId(userId);
    try {
      const updated = await AdminService.updateUserRole(userId, newRole, {
        patientId: patientIdOverride !== undefined ? patientIdOverride : undefined,
      });
      setUsers((prev) => prev.map((u) => (u.id === userId ? updated : u)));
      setPatientIdDrafts((prev) => ({ ...prev, [userId]: updated.patientId || "" }));
      showToast({
        title: "Role Updated",
        message: `User #${userId} role set to ${updated.role}${updated.patientId ? ` (Patient ID: ${updated.patientId})` : ""} and recorded in AuditLog.`,
        type: "success",
      });
      await Promise.all([loadAssignments(), loadAuditLogs(0), loadActivityLogs(0)]);
    } catch (err: unknown) {
      const e = err as { response?: { status?: number; data?: { detail?: string } } };
      const detail = e?.response?.data?.detail || "Role update rejected by server.";
      showToast({
        title: `HTTP ${e?.response?.status || 403} Rejected`,
        message: detail,
        type: "warning",
      });
      await Promise.all([loadAuditLogs(0), loadActivityLogs(0)]);
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleToggleUserStatus = async (userId: number, nextActive: boolean) => {
    setUpdatingUserId(userId);
    try {
      const updated = await AdminService.updateUserStatus(userId, nextActive);
      setUsers((prev) => prev.map((u) => (u.id === userId ? updated : u)));
      showToast({
        title: nextActive ? "Account Activated" : "Account Deactivated",
        message: `User #${userId} is now ${nextActive ? "active" : "deactivated"}.`,
        type: "success",
      });
      await Promise.all([loadAuditLogs(0), loadApprovals(), loadActivityLogs(0)]);
    } catch (err: unknown) {
      const ex = err as { response?: { data?: { detail?: string } } };
      showToast({
        title: "Status Update Denied",
        message: ex?.response?.data?.detail || "Could not update user status.",
        type: "warning",
      });
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleDeleteUser = async (u: AdminUserSummary) => {
    if (typeof window !== "undefined") {
      const confirmed = window.confirm(`Delete user ${u.email} (#${u.id})? This action is logged in Admin Activity Logs.`);
      if (!confirmed) return;
    }
    setUpdatingUserId(u.id);
    try {
      await AdminService.deleteUser(u.id);
      setUsers((prev) => prev.filter((item) => item.id !== u.id));
      showToast({
        title: "Account Deleted",
        message: `Deleted ${u.email} and recorded the action in Audit & Admin Activity logs.`,
        type: "info",
      });
      await Promise.all([loadAuditLogs(0), loadApprovals(), loadActivityLogs(0)]);
    } catch (err: unknown) {
      const ex = err as { response?: { data?: { detail?: string } } };
      showToast({
        title: "Deletion Failed",
        message: ex?.response?.data?.detail || "Could not delete user account.",
        type: "warning",
      });
    } finally {
      setUpdatingUserId(null);
    }
  };

  const handleApproveAccount = async (userId: number, notes?: string) => {
    setDecidingUserId(userId);
    try {
      const updated = await AdminService.approveAccount(userId, notes);
      showToast({
        title: "Account Approved",
        message: `${updated.email} is now active as ${updated.requestedRoleName} (${updated.requestedRole}).`,
        type: "success",
      });
      setReviewingAccount(null);
      setDecisionNotes("");
      await Promise.all([loadApprovals(), loadUsers(), loadAuditLogs(0), loadActivityLogs(0)]);
    } catch (err: unknown) {
      const ex = err as { response?: { data?: { detail?: string } } };
      showToast({
        title: "Approval Failed",
        message: ex?.response?.data?.detail || "Could not approve account.",
        type: "warning",
      });
    } finally {
      setDecidingUserId(null);
    }
  };

  const handleRejectAccount = async (userId: number, notes?: string) => {
    setDecidingUserId(userId);
    try {
      const updated = await AdminService.rejectAccount(userId, notes);
      showToast({
        title: "Account Rejected",
        message: `${updated.email} remains inactive and is marked REJECTED.`,
        type: "info",
      });
      setReviewingAccount(null);
      setDecisionNotes("");
      await Promise.all([loadApprovals(), loadUsers(), loadAuditLogs(0), loadActivityLogs(0)]);
    } catch (err: unknown) {
      const ex = err as { response?: { data?: { detail?: string } } };
      showToast({
        title: "Rejection Failed",
        message: ex?.response?.data?.detail || "Could not reject account.",
        type: "warning",
      });
    } finally {
      setDecidingUserId(null);
    }
  };

  const handleCreateAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPatientId.trim() || selectedClinicianId === "") return;
    try {
      await AdminService.createAssignment(newPatientId.trim(), Number(selectedClinicianId));
      setNewPatientId("");
      showToast({
        title: "Patient Assigned",
        message: "Clinician patient assignment persisted and audited.",
        type: "success",
      });
      await Promise.all([loadAssignments(), loadAuditLogs(0), loadActivityLogs(0)]);
    } catch (err: unknown) {
      const ex = err as { response?: { data?: { detail?: string } } };
      showToast({
        title: "Assignment Rejected",
        message: ex?.response?.data?.detail || "Could not create patient assignment.",
        type: "warning",
      });
    }
  };

  const handleDeleteAssignment = async (id: number) => {
    try {
      await AdminService.deleteAssignment(id);
      setAssignments((prev) => prev.filter((a) => a.id !== id));
      showToast({
        title: "Assignment Removed",
        message: "Assignment revoked and audited.",
        type: "info",
      });
      await Promise.all([loadAssignments(), loadAuditLogs(0), loadActivityLogs(0)]);
    } catch (err: unknown) {
      const ex = err as { response?: { data?: { detail?: string } } };
      showToast({
        title: "Removal Failed",
        message: ex?.response?.data?.detail || "Could not revoke assignment.",
        type: "warning",
      });
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const updated = await AdminService.updateSystemSettings(settingDrafts);
      setSystemSettings(updated);
      showToast({ title: "Settings Saved", message: "System settings updated and audited.", type: "success" });
      await Promise.all([loadAuditLogs(0), loadActivityLogs(0)]);
    } catch {
      showToast({ title: "Save Failed", message: "Could not save system settings.", type: "warning" });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleVerifyAdminIsolation = async () => {
    const res = await AdminService.testRawPatientAccessGuard();
    setRawAccessTestResult(res);
    await loadAuditLogs(0);
  };

  const handleRunRateLimitDemo = async () => {
    const attempts: Array<{ attempt: number; status: number; retryAfter?: string; detail?: string; remaining?: number }> = [];
    for (let i = 1; i <= 4; i++) {
      const res = await AdminService.probeRateLimitDemo();
      attempts.push({ attempt: i, ...res });
    }
    setRateLimitResults(attempts);
    await loadAuditLogs(0);
  };

  const currentUserId = currentUser?.id ?? null;
  const clinicianUsers = users.filter((u) => (u.role === "CLINICIAN" || u.role === "LAB_TECH") && u.isActive);

  return (
    <div className="min-h-screen w-full bg-[#F2F7F6] text-[#082827] font-sans flex flex-col">
      <ToastContainer />

      {/* Dedicated Admin-Only Header */}
      <header className="sticky top-0 z-40 h-14 bg-white/90 backdrop-blur-md border-b border-[#DFEBE8] px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <BrandLogo href="/" />
          <div className="h-4 w-[1px] bg-[#DFEBE8]" />
          <span className="text-xs font-mono font-bold uppercase text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-full truncate">
            Admin Portal
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {currentUser && (
            <span className="hidden sm:inline text-xs font-mono text-[#5A7470]">
              {currentUser.email} ({normalizeUserRole(currentUser.role)})
            </span>
          )}
          {authState === "authorized" && (
            <button
              type="button"
              onClick={handleLogout}
              className="px-3 py-1.5 rounded-xl border border-[#DFEBE8] bg-white hover:bg-red-50 hover:text-red-700 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut size={13} />
              Sign Out
            </button>
          )}
        </div>
      </header>

      <main id="main-content" className="flex-1 w-full px-4 sm:px-6 lg:px-8 py-6">
        {authState === "checking" && (
          <div className="max-w-md mx-auto mt-16 bg-white rounded-3xl border border-[#DFEBE8] p-8 text-center space-y-3 shadow-2xs">
            <Loader2 className="mx-auto animate-spin text-[#006766]" size={28} />
            <h1 className="text-lg font-bold text-[#082827]">Verifying Administrator Session</h1>
            <p className="text-xs text-[#5A7470]">Checking server-enforced ADMIN credentials...</p>
          </div>
        )}

        {authState === "unauthenticated" && (
          <div className="max-w-md mx-auto mt-10 bg-white rounded-3xl border border-[#DFEBE8] p-6 sm:p-8 space-y-5 shadow-sm">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-800 shrink-0">
                <ShieldCheck size={22} />
              </div>
              <div>
                <h1 className="text-xl font-bold text-[#082827]">Administrator Sign-In</h1>
                <p className="text-xs text-[#5A7470]">Restricted to server-verified ADMIN accounts only</p>
              </div>
            </div>

            {loginError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 font-medium">
                {loginError}
              </div>
            )}

            <form onSubmit={handleAdminSignIn} className="space-y-3.5">
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-[#082827]">Admin Email</label>
                <input
                  type="email"
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="admin@quresight.org"
                  className="w-full h-10 px-3 rounded-xl border border-[#DFEBE8] text-xs focus:outline-none focus:border-[#006766]"
                  required
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-semibold text-[#082827]">Password</label>
                <div className="relative">
                  <input
                    type={showPassword ? "text" : "password"}
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Enter administrator password"
                    className="w-full h-10 px-3 pr-10 rounded-xl border border-[#DFEBE8] text-xs focus:outline-none focus:border-[#006766]"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((p) => !p)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-[#5A7470] hover:text-[#082827] cursor-pointer"
                    aria-label="Toggle password visibility"
                  >
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loggingIn}
                className="w-full h-10 rounded-xl bg-[#006766] hover:bg-[#084E4D] text-white text-xs font-semibold cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {loggingIn && <Loader2 size={14} className="animate-spin" />}
                {loggingIn ? "Verifying Admin Role..." : "Open Admin Dashboard"}
              </button>
            </form>

            {isFirebaseConfigured() && (
              <button
                type="button"
                disabled={loggingIn}
                onClick={handleAdminGoogleSignIn}
                className="w-full h-10 rounded-xl border border-[#DFEBE8] bg-[#F7FAF9] hover:bg-[#E6F7F4] text-xs font-semibold text-[#082827] cursor-pointer"
              >
                Sign in with Firebase Google (Admin Verified)
              </button>
            )}

            <div className="pt-2 border-t border-[#DFEBE8] text-[11px] text-[#5A7470] flex items-center justify-between">
              <span>Not an administrator?</span>
              <Link href="/login" className="font-semibold text-[#006766] hover:underline">
                Go to Staff / Patient Login →
              </Link>
            </div>
          </div>
        )}

        {authState === "forbidden" && (
          <div className="max-w-2xl mx-auto mt-10 p-6 sm:p-8 bg-white rounded-3xl border border-red-200 shadow-sm space-y-4">
            <div className="flex items-center gap-3 text-red-700">
              <div className="w-11 h-11 rounded-2xl bg-red-50 border border-red-200 flex items-center justify-center shrink-0">
                <ShieldAlert size={22} />
              </div>
              <div>
                <h1 className="text-xl font-bold text-[#082827]">403 Forbidden — Admin-Only Page</h1>
                <p className="text-xs text-[#5A7470] font-mono">
                  Server-Verified Role: {normalizeUserRole(currentUser?.role)}
                </p>
              </div>
            </div>
            <p className="text-sm text-[#5A7470] leading-relaxed">
              {errorBanner ||
                "Your authenticated role does not permit viewing system-wide audit logs, creating accounts, or modifying user roles. This denied access attempt has been recorded in the append-only audit log."}
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <Link
                href={getDashboardPathForRole(currentUser?.role)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#006766] text-white text-xs font-semibold hover:bg-[#084E4D]"
              >
                Go to {ROLE_METADATA[normalizeUserRole(currentUser?.role)].label} Dashboard <ArrowRight size={14} />
              </Link>
              <button
                type="button"
                onClick={handleLogout}
                className="px-4 py-2.5 rounded-xl border border-[#DFEBE8] bg-[#F7FAF9] hover:bg-amber-50 text-xs font-semibold text-[#082827] cursor-pointer"
              >
                Sign Out &amp; Sign In as Admin
              </button>
            </div>
          </div>
        )}

        {authState === "authorized" && (
          <div className="max-w-7xl mx-auto space-y-6 pb-10">
            {/* Header */}
            <div className="bg-white rounded-3xl border border-[#DFEBE8] p-6 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3.5">
                <div className="w-11 h-11 rounded-2xl bg-[#E6F7F4] border border-[#00B489]/30 flex items-center justify-center text-[#006766] shrink-0">
                  <ShieldCheck size={22} />
                </div>
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h1 className="text-xl font-bold text-[#082827]">Admin Governance &amp; Audit Dashboard</h1>
                    <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-full bg-[#006766] text-white font-bold">
                      ADMIN ONLY
                    </span>
                  </div>
                  <p className="text-xs text-[#5A7470] mt-0.5">
                    Manage Doctor, Lab Technician, Patient &amp; Admin accounts, roles, security events, system settings, and performance. Raw patient lab &amp; ECG values remain strictly isolated.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  void loadAuditLogs(auditOffset);
                  void loadUsers();
                  void loadApprovals();
                  void loadAssignments();
                  void loadGovernanceTelemetry();
                  void loadActivityLogs(activityOffset);
                }}
                className="px-4 py-2 rounded-xl border border-[#DFEBE8] bg-[#F7FAF9] hover:bg-[#E6F7F4] text-xs font-semibold text-[#006766] flex items-center gap-2 cursor-pointer self-start sm:self-center"
              >
                <RefreshCw size={14} className={loadingAudit || loadingUsers || loadingApprovals || loadingActivity ? "animate-spin" : ""} />
                Refresh Telemetry
              </button>
            </div>

            {errorBanner && (
              <div className="p-3.5 rounded-2xl bg-red-50 border border-red-200 text-xs text-red-800 flex items-center justify-between gap-3">
                <span>{errorBanner}</span>
                <button
                  type="button"
                  onClick={() => setErrorBanner(null)}
                  className="text-red-700 hover:text-red-900 cursor-pointer"
                  aria-label="Dismiss error"
                >
                  <X size={14} />
                </button>
              </div>
            )}

            {/* Tab Navigation (Account Approval in nav; Admin Activity Logs strictly last) */}
            <div className="flex flex-wrap gap-2 bg-white p-1.5 rounded-2xl border border-[#DFEBE8] max-w-full">
              {[
                { id: "audit", label: `Audit Trail (${auditTotal})`, icon: FileSearch },
                { id: "users", label: `Accounts & Roles (${users.length})`, icon: Users },
                { id: "approvals", label: `Account Approval (${approvalCounts.pending})`, icon: UserPlus },
                { id: "assignments", label: `Patient Assignments (${assignments.length})`, icon: UserCheck },
                { id: "security", label: "Security Events", icon: ShieldAlert },
                { id: "settings", label: "System Settings", icon: Lock },
                { id: "performance", label: "App Performance", icon: Activity },
                { id: "demo", label: "R4 Security Guard & 429 Demo", icon: ShieldCheck },
                { id: "activity", label: `Admin Activity Logs (${activityTotal})`, icon: ClipboardList },
              ].map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id as typeof activeTab)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-2 cursor-pointer transition-all ${
                      active
                        ? "bg-gradient-to-r from-[#006766] to-[#0A4F46] text-white shadow-xs"
                        : "text-[#5A7470] hover:text-[#082827] hover:bg-[#F2F7F6]"
                    }`}
                  >
                    <Icon size={14} />
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* TAB 1: APPEND-ONLY AUDIT LOGS */}
            {activeTab === "audit" && (
              <div className="bg-white rounded-3xl border border-[#DFEBE8] p-5 space-y-4 shadow-2xs">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setAuditOffset(0);
                    void loadAuditLogs(0);
                  }}
                  className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3"
                >
                  <input
                    type="text"
                    value={actionFilter}
                    onChange={(e) => setActionFilter(e.target.value)}
                    placeholder="Filter action (e.g. LOGIN or ROLE_CHANGE)"
                    className="h-9 px-3 rounded-xl border border-[#DFEBE8] text-xs text-[#082827] focus:outline-none focus:border-[#006766]"
                  />
                  <select
                    aria-label="Filter audit logs by outcome"
                    value={outcomeFilter}
                    onChange={(e) => {
                      const next = e.target.value;
                      setOutcomeFilter(next);
                      setAuditOffset(0);
                      void loadAuditLogs(0, { outcome: next });
                    }}
                    className="h-9 px-3 rounded-xl border border-[#DFEBE8] text-xs text-[#082827] bg-white focus:outline-none focus:border-[#006766]"
                  >
                    <option value="">All Outcomes</option>
                    <option value="SUCCESS">SUCCESS</option>
                    <option value="DENIED">DENIED</option>
                    <option value="FAILED">FAILED</option>
                  </select>
                  <select
                    aria-label="Filter audit logs by actor role"
                    value={roleFilter}
                    onChange={(e) => {
                      const next = e.target.value;
                      setRoleFilter(next);
                      setAuditOffset(0);
                      void loadAuditLogs(0, { actor_role: next });
                    }}
                    className="h-9 px-3 rounded-xl border border-[#DFEBE8] text-xs text-[#082827] bg-white focus:outline-none focus:border-[#006766]"
                  >
                    <option value="">All Actor Roles</option>
                    <option value="CLINICIAN">CLINICIAN (doctor)</option>
                    <option value="LAB_TECH">LAB_TECH (lab_technician)</option>
                    <option value="PATIENT">PATIENT</option>
                    <option value="ADMIN">ADMIN</option>
                    <option value="ANONYMOUS">ANONYMOUS</option>
                    <option value="SYSTEM">SYSTEM</option>
                  </select>
                  <input
                    type="text"
                    value={resourceFilter}
                    onChange={(e) => setResourceFilter(e.target.value)}
                    placeholder="Resource type (e.g. auth or user)"
                    className="h-9 px-3 rounded-xl border border-[#DFEBE8] text-xs text-[#082827] focus:outline-none focus:border-[#006766]"
                  />
                  <button
                    type="submit"
                    className="h-9 px-4 rounded-xl bg-[#006766] hover:bg-[#084E4D] text-white text-xs font-semibold cursor-pointer"
                  >
                    Apply Filters
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActionFilter("");
                      setOutcomeFilter("");
                      setRoleFilter("");
                      setResourceFilter("");
                      setAuditOffset(0);
                      void loadAuditLogs(0, {
                        action: "",
                        outcome: "",
                        actor_role: "",
                        resource_type: "",
                      });
                    }}
                    className="h-9 px-4 rounded-xl border border-[#DFEBE8] bg-[#F7FAF9] hover:bg-[#E6F7F4] text-xs font-semibold text-[#5A7470] cursor-pointer"
                  >
                    Clear Filters
                  </button>
                </form>

                <div tabIndex={0} role="region" aria-label="Append-only audit trail table" className="overflow-x-auto border border-[#DFEBE8] rounded-2xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#F7FAF9] text-[#5A7470] font-mono uppercase text-[10px] border-b border-[#DFEBE8]">
                      <tr>
                        <th className="py-2.5 px-3">UTC Timestamp</th>
                        <th className="py-2.5 px-3">Action</th>
                        <th className="py-2.5 px-3">Outcome</th>
                        <th className="py-2.5 px-3">Actor / Role</th>
                        <th className="py-2.5 px-3">Resource</th>
                        <th className="py-2.5 px-3">Detail Code</th>
                        <th className="py-2.5 px-3">Request ID</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DFEBE8]">
                      {auditItems.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-[#5A7470]">
                            No audit events matched the selected filters.
                          </td>
                        </tr>
                      ) : (
                        auditItems.map((item) => (
                          <tr key={item.id} className="hover:bg-[#F7FAF9]">
                            <td className="py-2.5 px-3 font-mono text-[11px] text-[#5A7470] whitespace-nowrap">
                              {new Date(item.createdAt).toISOString().replace("T", " ").slice(0, 19)}Z
                            </td>
                            <td className="py-2.5 px-3 font-mono font-semibold text-[#082827]">{item.action}</td>
                            <td className="py-2.5 px-3">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                                  item.outcome === "SUCCESS"
                                    ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                    : item.outcome === "DENIED"
                                    ? "bg-amber-50 text-amber-800 border border-amber-200"
                                    : "bg-red-50 text-red-700 border border-red-200"
                                }`}
                              >
                                {item.outcome} ({item.httpStatus})
                              </span>
                            </td>
                            <td className="py-2.5 px-3 font-mono">
                              {item.actorUserId ? `#${item.actorUserId}` : "anon"} · {item.actorRole}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[11px]">
                              {item.resourceType}
                              {item.resourceId ? ` (${item.resourceId})` : ""}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[11px] text-[#5A7470]">
                              {item.detailCode || "—"}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[10px] text-[#5A7470]">
                              {item.requestId.slice(0, 14)}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="flex items-center justify-between text-xs text-[#5A7470]">
                  <span>
                    Showing {auditItems.length} of {auditTotal} append-only audit events
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={auditOffset === 0}
                      onClick={() => {
                        const next = Math.max(0, auditOffset - 20);
                        setAuditOffset(next);
                        void loadAuditLogs(next);
                      }}
                      className="px-3 py-1.5 rounded-lg border border-[#DFEBE8] disabled:opacity-40 cursor-pointer"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={auditOffset + 20 >= auditTotal}
                      onClick={() => {
                        const next = auditOffset + 20;
                        setAuditOffset(next);
                        void loadAuditLogs(next);
                      }}
                      className="px-3 py-1.5 rounded-lg border border-[#DFEBE8] disabled:opacity-40 cursor-pointer"
                    >
                      Next
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: ROLE MANAGEMENT & ACCOUNT CREATION */}
            {activeTab === "users" && (
              <div className="bg-white rounded-3xl border border-[#DFEBE8] p-5 space-y-5 shadow-2xs">
                <form onSubmit={handleCreateUser} className="p-4 rounded-2xl bg-[#F7FAF9] border border-[#DFEBE8] space-y-3">
                  <div className="text-xs font-bold text-[#082827]">
                    Create User Account (Doctor / Lab Technician / Patient / Admin)
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                    <input
                      type="text"
                      value={createFullName}
                      onChange={(e) => setCreateFullName(e.target.value)}
                      placeholder="Full Name"
                      className="h-9 px-3 rounded-xl border border-[#DFEBE8] bg-white text-xs"
                      required
                    />
                    <input
                      type="email"
                      value={createEmail}
                      onChange={(e) => setCreateEmail(e.target.value)}
                      placeholder="Email"
                      className="h-9 px-3 rounded-xl border border-[#DFEBE8] bg-white text-xs"
                      required
                    />
                    <input
                      type="password"
                      value={createPassword}
                      onChange={(e) => setCreatePassword(e.target.value)}
                      placeholder="Initial Password (8+ chars)"
                      className="h-9 px-3 rounded-xl border border-[#DFEBE8] bg-white text-xs"
                      minLength={8}
                      required
                    />
                    <select
                      aria-label="Select initial role for new account"
                      value={createRole}
                      onChange={(e) => setCreateRole(e.target.value as UserRole)}
                      className="h-9 px-3 rounded-xl border border-[#DFEBE8] bg-white text-xs font-mono"
                    >
                      <option value="CLINICIAN">doctor (CLINICIAN)</option>
                      <option value="LAB_TECH">lab_technician (LAB_TECH)</option>
                      <option value="PATIENT">patient (PATIENT)</option>
                      <option value="ADMIN">admin (ADMIN)</option>
                    </select>
                    <button
                      type="submit"
                      disabled={creatingUser}
                      className="h-9 px-4 rounded-xl bg-[#006766] hover:bg-[#084E4D] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {creatingUser ? "Creating..." : "Create Account"}
                    </button>
                  </div>
                  {createRole === "PATIENT" && (
                    <input
                      type="text"
                      value={createPatientId}
                      onChange={(e) => setCreatePatientId(e.target.value)}
                      placeholder="Linked Patient ID (optional, e.g. PT-101)"
                      className="h-9 w-full sm:w-64 px-3 rounded-xl border border-[#DFEBE8] bg-white text-xs font-mono"
                    />
                  )}
                </form>

                <div className="p-3.5 rounded-2xl bg-[#F7FAF9] border border-[#DFEBE8] text-xs text-[#5A7470] flex items-center gap-2">
                  <Lock size={14} className="text-[#006766]" />
                  <span>
                    Self-role modification and self-deactivation are blocked on the backend (`403 Forbidden`). All role and status transitions are recorded in the append-only audit trail.
                  </span>
                </div>

                <div tabIndex={0} role="region" aria-label="Accounts and roles table" className="overflow-x-auto border border-[#DFEBE8] rounded-2xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#F7FAF9] text-[#5A7470] font-mono uppercase text-[10px] border-b border-[#DFEBE8]">
                      <tr>
                        <th className="py-2.5 px-3">ID</th>
                        <th className="py-2.5 px-3">Account</th>
                        <th className="py-2.5 px-3">Provider</th>
                        <th className="py-2.5 px-3">Current Role</th>
                        <th className="py-2.5 px-3">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DFEBE8]">
                      {users.map((u) => {
                        const isSelf = currentUserId !== null && u.id === currentUserId;
                        const roleKey = normalizeUserRole(u.role);
                        const draftPatientId = (patientIdDrafts[u.id] ?? "").trim();
                        return (
                          <tr key={u.id} className="hover:bg-[#F7FAF9]">
                            <td className="py-2.5 px-3 font-mono">#{u.id}</td>
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-[#082827]">{u.fullName || u.username || "User"}</div>
                              <div className="text-[11px] text-[#5A7470]">{u.email}</div>
                              {u.patientId && (
                                <div className="text-[10px] font-mono text-violet-700">Patient ID: {u.patientId}</div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 font-mono">{u.authProvider}</td>
                            <td className="py-2.5 px-3">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${ROLE_METADATA[roleKey].badgeClass}`}>
                                {ROLE_METADATA[roleKey].externalRole} ({roleKey})
                              </span>
                            </td>
                            <td className="py-2.5 px-3">
                              {isSelf ? (
                                <button
                                  type="button"
                                  disabled={updatingUserId === u.id}
                                  onClick={() => void handleRoleUpdate(u.id, "CLINICIAN")}
                                  className="px-3 py-1.5 rounded-xl text-[11px] font-semibold border cursor-pointer transition-colors bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                                  title="Test server 403 block on self-role modification"
                                >
                                  Test Self-Change Block (403)
                                </button>
                              ) : (
                                <div className="flex flex-wrap items-center gap-2">
                                  <select
                                    aria-label={`Change role for ${u.email}`}
                                    value={roleKey}
                                    disabled={updatingUserId === u.id}
                                    onChange={(e) => {
                                      const nextRole = e.target.value as UserRole;
                                      void handleRoleUpdate(
                                        u.id,
                                        nextRole,
                                        nextRole === "PATIENT" ? draftPatientId || null : null
                                      );
                                    }}
                                    className="h-8 px-2 rounded-lg border border-[#DFEBE8] bg-white text-[11px] font-mono"
                                  >
                                    {ROLE_ORDER.map((r) => (
                                      <option key={r} value={r}>
                                        {ROLE_METADATA[r].externalRole} ({r})
                                      </option>
                                    ))}
                                  </select>
                                  {roleKey === "PATIENT" && (
                                    <div className="flex items-center gap-1">
                                      <input
                                        type="text"
                                        value={patientIdDrafts[u.id] ?? ""}
                                        onChange={(e) =>
                                          setPatientIdDrafts((prev) => ({ ...prev, [u.id]: e.target.value }))
                                        }
                                        placeholder="PT-ID"
                                        className="h-8 w-28 px-2 rounded-lg border border-[#DFEBE8] text-[11px] font-mono"
                                      />
                                      <button
                                        type="button"
                                        disabled={updatingUserId === u.id || !draftPatientId}
                                        onClick={() => void handleRoleUpdate(u.id, "PATIENT", draftPatientId)}
                                        className="h-8 px-2.5 rounded-lg bg-violet-700 text-white text-[10px] font-semibold cursor-pointer disabled:opacity-40"
                                      >
                                        Link
                                      </button>
                                    </div>
                                  )}
                                  <button
                                    type="button"
                                    disabled={updatingUserId === u.id}
                                    onClick={() => void handleToggleUserStatus(u.id, !u.isActive)}
                                    className={`h-8 px-2.5 rounded-lg text-[10px] font-semibold border cursor-pointer ${
                                      u.isActive
                                        ? "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
                                        : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                                    }`}
                                  >
                                    {u.isActive ? "Deactivate" : "Activate"}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={updatingUserId === u.id}
                                    onClick={() => void handleDeleteUser(u)}
                                    className="h-8 px-2 rounded-lg text-[10px] font-semibold border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 cursor-pointer flex items-center gap-1"
                                    title="Delete account"
                                  >
                                    <Trash2 size={12} /> Delete
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* TAB 3: ACCOUNT APPROVAL (DOCTOR & LAB TECHNICIAN) */}
            {activeTab === "approvals" && (
              <div className="bg-white rounded-3xl border border-[#DFEBE8] p-5 space-y-5 shadow-2xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-[#082827]">
                      Staff Account Approval Queue (Doctor &amp; Lab Technician)
                    </h2>
                    <p className="text-xs text-[#5A7470]">
                      Review newly registered Doctor and Lab Technician applications before activating module access. Every approval or rejection is logged in Audit Trail and Admin Activity Logs.
                    </p>
                  </div>
                </div>

                {/* Separate Counts for Pending, Approved, and Rejected */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setApprovalStatusFilter("PENDING");
                      void loadApprovals({ status: "PENDING" });
                    }}
                    className={`p-3.5 rounded-2xl border text-left cursor-pointer transition-all ${
                      approvalStatusFilter === "PENDING"
                        ? "border-amber-400 bg-amber-50/70"
                        : "border-[#DFEBE8] bg-[#F7FAF9] hover:bg-amber-50/40"
                    }`}
                  >
                    <div className="flex items-center justify-between text-[10px] font-mono uppercase text-amber-800">
                      <span>Pending</span>
                      <Clock size={13} />
                    </div>
                    <div className="text-2xl font-bold text-[#082827] mt-1">{approvalCounts.pending}</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setApprovalStatusFilter("APPROVED");
                      void loadApprovals({ status: "APPROVED" });
                    }}
                    className={`p-3.5 rounded-2xl border text-left cursor-pointer transition-all ${
                      approvalStatusFilter === "APPROVED"
                        ? "border-emerald-400 bg-emerald-50/70"
                        : "border-[#DFEBE8] bg-[#F7FAF9] hover:bg-emerald-50/40"
                    }`}
                  >
                    <div className="flex items-center justify-between text-[10px] font-mono uppercase text-emerald-700">
                      <span>Approved</span>
                      <CheckCircle2 size={13} />
                    </div>
                    <div className="text-2xl font-bold text-[#082827] mt-1">{approvalCounts.approved}</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setApprovalStatusFilter("REJECTED");
                      void loadApprovals({ status: "REJECTED" });
                    }}
                    className={`p-3.5 rounded-2xl border text-left cursor-pointer transition-all ${
                      approvalStatusFilter === "REJECTED"
                        ? "border-red-400 bg-red-50/70"
                        : "border-[#DFEBE8] bg-[#F7FAF9] hover:bg-red-50/40"
                    }`}
                  >
                    <div className="flex items-center justify-between text-[10px] font-mono uppercase text-red-700">
                      <span>Rejected</span>
                      <XCircle size={13} />
                    </div>
                    <div className="text-2xl font-bold text-[#082827] mt-1">{approvalCounts.rejected}</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setApprovalStatusFilter("ALL");
                      void loadApprovals({ status: "ALL" });
                    }}
                    className={`p-3.5 rounded-2xl border text-left cursor-pointer transition-all ${
                      approvalStatusFilter === "ALL"
                        ? "border-[#006766] bg-[#E6F7F4]"
                        : "border-[#DFEBE8] bg-[#F7FAF9] hover:bg-[#E6F7F4]/60"
                    }`}
                  >
                    <div className="text-[10px] font-mono uppercase text-[#5A7470]">Total Staff Apps</div>
                    <div className="text-2xl font-bold text-[#082827] mt-1">{approvalCounts.total}</div>
                  </button>
                </div>

                {/* Search & Filters */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void loadApprovals();
                  }}
                  className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3"
                >
                  <div className="relative lg:col-span-2">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#5A7470]" />
                    <input
                      type="text"
                      value={approvalSearch}
                      onChange={(e) => setApprovalSearch(e.target.value)}
                      placeholder="Search name, email, license, department..."
                      className="w-full h-9 pl-8 pr-3 rounded-xl border border-[#DFEBE8] text-xs text-[#082827] focus:outline-none focus:border-[#006766]"
                    />
                  </div>
                  <select
                    aria-label="Filter applications by requested role"
                    value={approvalRoleFilter}
                    onChange={(e) => {
                      const next = e.target.value as "ALL" | "CLINICIAN" | "LAB_TECH";
                      setApprovalRoleFilter(next);
                      void loadApprovals({ role: next });
                    }}
                    className="h-9 px-3 rounded-xl border border-[#DFEBE8] text-xs text-[#082827] bg-white focus:outline-none focus:border-[#006766]"
                  >
                    <option value="ALL">All Requested Roles</option>
                    <option value="CLINICIAN">Doctor (CLINICIAN)</option>
                    <option value="LAB_TECH">Lab Technician (LAB_TECH)</option>
                  </select>
                  <select
                    aria-label="Filter applications by approval status"
                    value={approvalStatusFilter}
                    onChange={(e) => {
                      const next = e.target.value as "PENDING" | "APPROVED" | "REJECTED" | "ALL";
                      setApprovalStatusFilter(next);
                      void loadApprovals({ status: next });
                    }}
                    className="h-9 px-3 rounded-xl border border-[#DFEBE8] text-xs text-[#082827] bg-white focus:outline-none focus:border-[#006766]"
                  >
                    <option value="PENDING">Pending Approval</option>
                    <option value="APPROVED">Approved</option>
                    <option value="REJECTED">Rejected</option>
                    <option value="ALL">All Statuses</option>
                  </select>
                  <button
                    type="submit"
                    className="h-9 px-4 rounded-xl bg-[#006766] hover:bg-[#084E4D] text-white text-xs font-semibold cursor-pointer"
                  >
                    Search / Filter
                  </button>
                </form>

                {/* Approval Queue Table */}
                <div tabIndex={0} role="region" aria-label="Staff account approval queue" className="overflow-x-auto border border-[#DFEBE8] rounded-2xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#F7FAF9] text-[#5A7470] font-mono uppercase text-[10px] border-b border-[#DFEBE8]">
                      <tr>
                        <th className="py-2.5 px-3">Applicant</th>
                        <th className="py-2.5 px-3">Requested Role</th>
                        <th className="py-2.5 px-3">Credentials</th>
                        <th className="py-2.5 px-3">Registered (UTC)</th>
                        <th className="py-2.5 px-3">Account Status</th>
                        <th className="py-2.5 px-3">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DFEBE8]">
                      {approvals.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-[#5A7470]">
                            No {approvalStatusFilter === "ALL" ? "" : approvalStatusFilter.toLowerCase()} Doctor or Lab Technician registrations matched your filter.
                          </td>
                        </tr>
                      ) : (
                        approvals.map((appItem) => {
                          const reqRoleKey = normalizeUserRole(appItem.requestedRole || appItem.role);
                          return (
                            <tr key={appItem.id} className="hover:bg-[#F7FAF9]">
                              <td className="py-2.5 px-3">
                                <div className="font-semibold text-[#082827]">{appItem.fullName || appItem.username || "Applicant"}</div>
                                <div className="text-[11px] text-[#5A7470]">{appItem.email}</div>
                              </td>
                              <td className="py-2.5 px-3">
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${ROLE_METADATA[reqRoleKey].badgeClass}`}>
                                  {ROLE_METADATA[reqRoleKey].label} ({reqRoleKey})
                                </span>
                              </td>
                              <td className="py-2.5 px-3 font-mono text-[11px] text-[#5A7470]">
                                <div>{appItem.professionalLicense || "—"}</div>
                                {appItem.department && <div className="text-[10px]">{appItem.department}</div>}
                              </td>
                              <td className="py-2.5 px-3 font-mono text-[11px] text-[#5A7470] whitespace-nowrap">
                                {new Date(appItem.createdAt).toISOString().replace("T", " ").slice(0, 19)}Z
                              </td>
                              <td className="py-2.5 px-3">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold border ${
                                      appItem.approvalStatus === "APPROVED"
                                        ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                                        : appItem.approvalStatus === "REJECTED"
                                        ? "bg-red-50 text-red-700 border-red-200"
                                        : "bg-amber-50 text-amber-800 border-amber-200"
                                    }`}
                                  >
                                    {appItem.approvalStatus}
                                  </span>
                                  <span className="text-[10px] font-mono text-[#5A7470]">
                                    {appItem.isActive ? "Active" : "Inactive"}
                                  </span>
                                </div>
                              </td>
                              <td className="py-2.5 px-3">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setReviewingAccount(appItem);
                                      setDecisionNotes(appItem.approvalNotes || "");
                                    }}
                                    className="px-2.5 py-1.5 rounded-lg border border-[#DFEBE8] bg-white hover:bg-[#F2F7F6] text-[11px] font-semibold text-[#082827] cursor-pointer"
                                  >
                                    Review
                                  </button>
                                  {appItem.approvalStatus !== "APPROVED" && (
                                    <button
                                      type="button"
                                      disabled={decidingUserId === appItem.id}
                                      onClick={() => void handleApproveAccount(appItem.id)}
                                      className="px-2.5 py-1.5 rounded-lg bg-[#006766] hover:bg-[#084E4D] text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                                    >
                                      Approve
                                    </button>
                                  )}
                                  {appItem.approvalStatus !== "REJECTED" && (
                                    <button
                                      type="button"
                                      disabled={decidingUserId === appItem.id}
                                      onClick={() => void handleRejectAccount(appItem.id)}
                                      className="px-2.5 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                                    >
                                      Reject
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Review Account Details Modal */}
                {reviewingAccount && (
                  <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
                    <div className="w-full max-w-lg bg-white rounded-3xl border border-[#DFEBE8] p-6 shadow-xl space-y-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <h3 className="text-base font-bold text-[#082827]">Review Account Application</h3>
                          <p className="text-xs text-[#5A7470]">Verify applicant details before approving or rejecting access.</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setReviewingAccount(null)}
                          className="p-1.5 rounded-lg text-[#5A7470] hover:bg-[#F2F7F6] cursor-pointer"
                          aria-label="Close review modal"
                        >
                          <X size={16} />
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-2xl bg-[#F7FAF9] border border-[#DFEBE8] text-xs">
                        <div>
                          <div className="text-[10px] font-mono uppercase text-[#5A7470]">Full Name</div>
                          <div className="font-semibold text-[#082827]">{reviewingAccount.fullName || reviewingAccount.username || "—"}</div>
                        </div>
                        <div>
                          <div className="text-[10px] font-mono uppercase text-[#5A7470]">Email</div>
                          <div className="font-mono text-[#082827] break-all">{reviewingAccount.email}</div>
                        </div>
                        <div>
                          <div className="text-[10px] font-mono uppercase text-[#5A7470]">Requested Role</div>
                          <div className="font-semibold text-[#006766]">
                            {reviewingAccount.requestedRoleName} ({reviewingAccount.requestedRole || reviewingAccount.role})
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] font-mono uppercase text-[#5A7470]">Approval / Active State</div>
                          <div className="font-mono text-[#082827]">
                            {reviewingAccount.approvalStatus} · {reviewingAccount.isActive ? "Active" : "Inactive"}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] font-mono uppercase text-[#5A7470]">License / Credential ID</div>
                          <div className="font-mono text-[#082827]">{reviewingAccount.professionalLicense || "Not provided"}</div>
                        </div>
                        <div>
                          <div className="text-[10px] font-mono uppercase text-[#5A7470]">Department / Lab</div>
                          <div className="text-[#082827]">{reviewingAccount.department || "Not provided"}</div>
                        </div>
                        <div>
                          <div className="text-[10px] font-mono uppercase text-[#5A7470]">Auth Provider</div>
                          <div className="font-mono text-[#082827]">{reviewingAccount.authProvider}</div>
                        </div>
                        <div>
                          <div className="text-[10px] font-mono uppercase text-[#5A7470]">Registered At</div>
                          <div className="font-mono text-[#082827]">
                            {new Date(reviewingAccount.createdAt).toISOString().replace("T", " ").slice(0, 19)}Z
                          </div>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="block text-xs font-semibold text-[#082827]">
                          Admin Review Notes / Rejection Reason (optional)
                        </label>
                        <textarea
                          rows={2}
                          value={decisionNotes}
                          onChange={(e) => setDecisionNotes(e.target.value)}
                          placeholder="e.g. Verified medical license or reason for rejection..."
                          className="w-full p-3 rounded-xl border border-[#DFEBE8] text-xs focus:outline-none focus:border-[#006766]"
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                        <button
                          type="button"
                          onClick={() => setReviewingAccount(null)}
                          className="px-3.5 py-2 rounded-xl border border-[#DFEBE8] text-xs font-semibold text-[#5A7470] cursor-pointer"
                        >
                          Cancel
                        </button>
                        {reviewingAccount.approvalStatus !== "REJECTED" && (
                          <button
                            type="button"
                            disabled={decidingUserId === reviewingAccount.id}
                            onClick={() => void handleRejectAccount(reviewingAccount.id, decisionNotes)}
                            className="px-4 py-2 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            Reject Account
                          </button>
                        )}
                        {reviewingAccount.approvalStatus !== "APPROVED" && (
                          <button
                            type="button"
                            disabled={decidingUserId === reviewingAccount.id}
                            onClick={() => void handleApproveAccount(reviewingAccount.id, decisionNotes)}
                            className="px-4 py-2 rounded-xl bg-[#006766] hover:bg-[#084E4D] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                          >
                            Approve &amp; Activate
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                <div className="text-xs text-[#5A7470]">
                  Showing {approvals.length} of {approvalTotal} matching staff applications
                </div>
              </div>
            )}

            {/* TAB 3: PATIENT ASSIGNMENTS */}
            {activeTab === "assignments" && (
              <div className="bg-white rounded-3xl border border-[#DFEBE8] p-5 space-y-5 shadow-2xs">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-[#082827]">Live Patient-to-Staff Assignments (Zero-PHI)</h2>
                    <p className="text-xs text-[#5A7470]">
                      Select an existing Patient ID from live aggregate database records (counts only — no names, lab values, or ECG readings are exposed to Admin).
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-[#E6F7F4] border border-[#00B489]/30 text-[10px] font-mono font-bold text-[#006766] self-start sm:self-center">
                    {patientRegistry.length} Live IDs
                  </span>
                </div>

                <form onSubmit={handleCreateAssignment} className="flex flex-col sm:flex-row gap-3">
                  <div className="flex-1">
                    <label htmlFor="admin-patient-id-input" className="sr-only">
                      Patient ID
                    </label>
                    <input
                      id="admin-patient-id-input"
                      type="text"
                      list="admin-live-patient-ids"
                      value={newPatientId}
                      onChange={(e) => setNewPatientId(e.target.value)}
                      placeholder="Select or type Patient ID (e.g. PT-ASSIGNED-101)"
                      className="w-full h-9.5 px-3 rounded-xl border border-[#DFEBE8] text-xs"
                    />
                    <datalist id="admin-live-patient-ids">
                      {patientRegistry.map((item) => (
                        <option key={item.patientId} value={item.patientId}>
                          {item.patientId} ({item.screeningsCount} screenings · {item.labReportsCount} labs · {item.ecgReportsCount} ECG)
                        </option>
                      ))}
                    </datalist>
                  </div>
                  <label htmlFor="admin-staff-select" className="sr-only">
                    Target clinician or lab technician
                  </label>
                  <select
                    id="admin-staff-select"
                    value={selectedClinicianId}
                    onChange={(e) => setSelectedClinicianId(Number(e.target.value))}
                    className="h-9.5 px-3 rounded-xl border border-[#DFEBE8] text-xs bg-white"
                  >
                    {clinicianUsers.map((c) => (
                      <option key={c.id} value={c.id}>
                        #{c.id} ({c.role}) — {c.fullName || c.email}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    className="h-9.5 px-4 rounded-xl bg-[#006766] hover:bg-[#084E4D] text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Plus size={14} aria-hidden={true} /> Assign Patient
                  </button>
                </form>

                <div
                  className="overflow-x-auto border border-[#DFEBE8] rounded-2xl"
                  tabIndex={0}
                  role="region"
                  aria-label="Active patient-to-staff assignments"
                >
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#F7FAF9] text-[#5A7470] font-mono uppercase text-[10px] border-b border-[#DFEBE8]">
                      <tr>
                        <th className="py-2.5 px-3">Assignment ID</th>
                        <th className="py-2.5 px-3">Patient ID</th>
                        <th className="py-2.5 px-3">Assigned Staff</th>
                        <th className="py-2.5 px-3">Assigned By</th>
                        <th className="py-2.5 px-3">Revoke</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DFEBE8]">
                      {assignments.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-6 text-center text-[#5A7470]">
                            No explicit cross-clinician patient assignments configured yet.
                          </td>
                        </tr>
                      ) : (
                        assignments.map((a) => (
                          <tr key={a.id} className="hover:bg-[#F7FAF9]">
                            <td className="py-2.5 px-3 font-mono">#{a.id}</td>
                            <td className="py-2.5 px-3 font-mono font-semibold">{a.patientId}</td>
                            <td className="py-2.5 px-3">
                              <span className="font-semibold text-[#082827]">
                                {a.clinicianName || `Staff #${a.clinicianUserId}`}
                              </span>
                              <span className="block text-[10px] font-mono text-[#5A7470]">
                                #{a.clinicianUserId}{a.clinicianRole ? ` · ${a.clinicianRole}` : ""}
                              </span>
                            </td>
                            <td className="py-2.5 px-3">
                              <span className="text-[#082827]">
                                {a.assignedByName || (a.assignedByUserId ? `Admin #${a.assignedByUserId}` : "—")}
                              </span>
                            </td>
                            <td className="py-2.5 px-3">
                              <button
                                type="button"
                                onClick={() => void handleDeleteAssignment(a.id)}
                                className="p-1.5 rounded-lg text-red-700 hover:bg-red-50 cursor-pointer"
                                title="Revoke assignment"
                                aria-label={`Revoke assignment ${a.id} for ${a.patientId}`}
                              >
                                <Trash2 size={14} aria-hidden={true} />
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {/* Live Zero-PHI Patient ID Directory */}
                <div className="space-y-2 pt-2">
                  <h3 className="text-xs font-bold text-[#082827] uppercase tracking-wider font-mono">
                    Live Patient ID Registry (Metadata Counts Only — Zero PHI)
                  </h3>
                  <div
                    className="overflow-x-auto border border-[#DFEBE8] rounded-2xl"
                    tabIndex={0}
                    role="region"
                    aria-label="Live zero-PHI patient registry"
                  >
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#F7FAF9] text-[#5A7470] font-mono uppercase text-[10px] border-b border-[#DFEBE8]">
                        <tr>
                          <th className="py-2.5 px-3">Patient ID</th>
                          <th className="py-2.5 px-3">Screenings</th>
                          <th className="py-2.5 px-3">Labs</th>
                          <th className="py-2.5 px-3">ECGs</th>
                          <th className="py-2.5 px-3">CSV</th>
                          <th className="py-2.5 px-3">Portal Linked</th>
                          <th className="py-2.5 px-3">Staff</th>
                          <th className="py-2.5 px-3">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#DFEBE8]">
                        {patientRegistry.length === 0 ? (
                          <tr>
                            <td colSpan={8} className="py-5 text-center text-[#5A7470]">
                              No live patient IDs recorded yet. Create a screening, lab intake, or linked patient account to populate this registry.
                            </td>
                          </tr>
                        ) : (
                          patientRegistry.map((item) => (
                            <tr key={item.patientId} className="hover:bg-[#F7FAF9]">
                              <td className="py-2.5 px-3 font-mono font-semibold text-[#082827]">{item.patientId}</td>
                              <td className="py-2.5 px-3 font-mono">{item.screeningsCount}</td>
                              <td className="py-2.5 px-3 font-mono">{item.labReportsCount}</td>
                              <td className="py-2.5 px-3 font-mono">{item.ecgReportsCount}</td>
                              <td className="py-2.5 px-3 font-mono">{item.datasetsCount}</td>
                              <td className="py-2.5 px-3">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                                    item.linkedPatientAccount
                                      ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                                      : "bg-slate-100 text-slate-700"
                                  }`}
                                >
                                  {item.linkedPatientAccount ? "Linked" : "No"}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 font-mono">{item.assignedStaffCount}</td>
                              <td className="py-2.5 px-3">
                                <button
                                  type="button"
                                  onClick={() => setNewPatientId(item.patientId)}
                                  className="px-2.5 py-1 rounded-lg border border-[#006766]/30 bg-[#E6F7F4] hover:bg-[#006766] hover:text-white text-[#006766] text-[11px] font-semibold cursor-pointer transition-colors"
                                >
                                  Select
                                </button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 4: SECURITY EVENTS */}
            {activeTab === "security" && (
              <div className="bg-white rounded-3xl border border-[#DFEBE8] p-5 space-y-4 shadow-2xs">
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  {[
                    { label: "Total Events", value: securityEvents?.summary.totalEvents ?? 0 },
                    { label: "Access Denied (403)", value: securityEvents?.summary.deniedAccess ?? 0 },
                    { label: "Failed Logins", value: securityEvents?.summary.failedLogins ?? 0 },
                    { label: "Escalation Attempts", value: securityEvents?.summary.escalationAttempts ?? 0 },
                    { label: "Rate Limit (429)", value: securityEvents?.summary.rateLimitHits ?? 0 },
                  ].map((card) => (
                    <div key={card.label} className="p-3.5 rounded-2xl border border-[#DFEBE8] bg-[#F7FAF9]">
                      <div className="text-[10px] font-mono uppercase text-[#5A7470]">{card.label}</div>
                      <div className="text-xl font-bold text-[#082827] mt-1">{card.value}</div>
                    </div>
                  ))}
                </div>
                <div tabIndex={0} role="region" aria-label="Security events table" className="overflow-x-auto border border-[#DFEBE8] rounded-2xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#F7FAF9] text-[#5A7470] font-mono uppercase text-[10px] border-b border-[#DFEBE8]">
                      <tr>
                        <th className="py-2 px-3">Timestamp</th>
                        <th className="py-2 px-3">Action</th>
                        <th className="py-2 px-3">Actor</th>
                        <th className="py-2 px-3">Outcome</th>
                        <th className="py-2 px-3">Detail</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DFEBE8]">
                      {(securityEvents?.items || []).slice(0, 20).map((ev) => (
                        <tr key={ev.id}>
                          <td className="py-2 px-3 font-mono text-[11px] text-[#5A7470]">{ev.createdAt.slice(0, 19)}Z</td>
                          <td className="py-2 px-3 font-mono font-semibold text-[#082827]">{ev.action}</td>
                          <td className="py-2 px-3 font-mono">{ev.actorUserId ? `#${ev.actorUserId}` : "anon"} · {ev.actorRole}</td>
                          <td className="py-2 px-3 font-mono">{ev.outcome} ({ev.httpStatus})</td>
                          <td className="py-2 px-3 font-mono text-[#5A7470]">{ev.detailCode || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* TAB 5: SYSTEM SETTINGS */}
            {activeTab === "settings" && (
              <form onSubmit={handleSaveSettings} className="bg-white rounded-3xl border border-[#DFEBE8] p-5 space-y-4 shadow-2xs">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-bold text-[#082827]">System Configuration Settings</h2>
                  <button
                    type="submit"
                    disabled={savingSettings}
                    className="px-4 py-2 rounded-xl bg-[#006766] hover:bg-[#084E4D] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {savingSettings ? "Saving..." : "Save Settings"}
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {systemSettings.map((s) => (
                    <div key={s.key} className="p-3.5 rounded-2xl border border-[#DFEBE8] bg-[#F7FAF9] space-y-1.5">
                      <label className="block text-xs font-mono font-bold text-[#082827]">{s.key}</label>
                      {s.description && <p className="text-[11px] text-[#5A7470]">{s.description}</p>}
                      <input
                        type="text"
                        value={settingDrafts[s.key] ?? s.value}
                        onChange={(e) => setSettingDrafts((prev) => ({ ...prev, [s.key]: e.target.value }))}
                        className="w-full h-9 px-3 rounded-xl border border-[#DFEBE8] bg-white text-xs font-mono"
                      />
                    </div>
                  ))}
                </div>
              </form>
            )}

            {/* TAB 6: APPLICATION PERFORMANCE */}
            {activeTab === "performance" && (
              <div className="bg-white rounded-3xl border border-[#DFEBE8] p-5 space-y-4 shadow-2xs">
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  <div className="p-3.5 rounded-2xl border border-[#DFEBE8] bg-[#F7FAF9]">
                    <div className="text-[10px] font-mono uppercase text-[#5A7470]">Total Requests</div>
                    <div className="text-xl font-bold text-[#082827] mt-1">{perfMetrics?.totalRequests ?? 0}</div>
                  </div>
                  <div className="p-3.5 rounded-2xl border border-[#DFEBE8] bg-[#F7FAF9]">
                    <div className="text-[10px] font-mono uppercase text-[#5A7470]">Avg Latency</div>
                    <div className="text-xl font-bold text-[#006766] mt-1">{perfMetrics?.avgLatencyMs ?? 0} ms</div>
                  </div>
                  <div className="p-3.5 rounded-2xl border border-[#DFEBE8] bg-[#F7FAF9]">
                    <div className="text-[10px] font-mono uppercase text-[#5A7470]">P95 Latency</div>
                    <div className="text-xl font-bold text-[#082827] mt-1">{perfMetrics?.p95LatencyMs ?? 0} ms</div>
                  </div>
                  <div className="p-3.5 rounded-2xl border border-[#DFEBE8] bg-[#F7FAF9]">
                    <div className="text-[10px] font-mono uppercase text-[#5A7470]">DB Ping</div>
                    <div className="text-xl font-bold text-emerald-700 mt-1">{perfMetrics?.dbPingMs ?? 0} ms</div>
                  </div>
                  <div className="p-3.5 rounded-2xl border border-[#DFEBE8] bg-[#F7FAF9]">
                    <div className="text-[10px] font-mono uppercase text-[#5A7470]">5xx Errors</div>
                    <div className="text-xl font-bold text-red-700 mt-1">{perfMetrics?.status5xx ?? 0}</div>
                  </div>
                </div>
                <div tabIndex={0} role="region" aria-label="Application performance metrics table" className="overflow-x-auto border border-[#DFEBE8] rounded-2xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#F7FAF9] text-[#5A7470] font-mono uppercase text-[10px] border-b border-[#DFEBE8]">
                      <tr>
                        <th className="py-2 px-3">Route</th>
                        <th className="py-2 px-3">Count</th>
                        <th className="py-2 px-3">Avg (ms)</th>
                        <th className="py-2 px-3">Max (ms)</th>
                        <th className="py-2 px-3">5xx</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DFEBE8]">
                      {(perfMetrics?.topRoutes || []).map((r) => (
                        <tr key={r.route}>
                          <td className="py-2 px-3 font-mono text-[#082827]">{r.route}</td>
                          <td className="py-2 px-3 font-mono">{r.count}</td>
                          <td className="py-2 px-3 font-mono">{r.avgMs}</td>
                          <td className="py-2 px-3 font-mono">{r.maxMs}</td>
                          <td className="py-2 px-3 font-mono">{r.errors}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* TAB 7: LIVE R4 SECURITY DEMO */}
            {activeTab === "demo" && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                <div className="bg-white rounded-3xl border border-[#DFEBE8] p-5 space-y-4 shadow-2xs">
                  <div className="flex items-center gap-2.5">
                    <ShieldAlert size={18} className="text-amber-600" />
                    <h2 className="text-sm font-bold text-[#082827]">
                      1. Verify Admin Denied Raw Patient Lab/ECG Access (403)
                    </h2>
                  </div>
                  <p className="text-xs text-[#5A7470] leading-relaxed">
                    Calls <code>GET /screenings</code> directly using your current Administrator session. Server RBAC denies raw patient records by default with HTTP 403 and records an <code>ACCESS_DENIED</code> entry in the audit log.
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleVerifyAdminIsolation()}
                    className="px-4 py-2 rounded-xl bg-[#006766] hover:bg-[#084E4D] text-white text-xs font-semibold cursor-pointer"
                  >
                    Test Raw Patient Endpoint as Admin
                  </button>
                  {rawAccessTestResult && (
                    <div className="p-3 rounded-2xl bg-[#F7FAF9] border border-[#DFEBE8] text-xs space-y-1">
                      <div className="font-mono font-bold text-[#082827]">
                        HTTP Status: {rawAccessTestResult.status}
                      </div>
                      <div className="text-[#5A7470]">{rawAccessTestResult.detail}</div>
                    </div>
                  )}
                </div>

                <div className="bg-white rounded-3xl border border-[#DFEBE8] p-5 space-y-4 shadow-2xs">
                  <div className="flex items-center gap-2.5">
                    <Activity size={18} className="text-[#006766]" />
                    <h2 className="text-sm font-bold text-[#082827]">
                      2. Non-Mutating Rate Limit Burst Probe (429 + Retry-After)
                    </h2>
                  </div>
                  <p className="text-xs text-[#5A7470] leading-relaxed">
                    Executes 4 rapid requests against <code>GET /security/demo-rate-limit-probe</code> (dev/demo limit: 3/min) without altering production limits or patient data, then shows the resulting <code>RATE_LIMIT_EXCEEDED</code> audit row.
                  </p>
                  <button
                    type="button"
                    onClick={() => void handleRunRateLimitDemo()}
                    className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    Run 4-Request Non-Mutating Burst
                  </button>
                  {rateLimitResults.length > 0 && (
                    <div className="space-y-1.5">
                      {rateLimitResults.map((r) => (
                        <div
                          key={r.attempt}
                          className={`px-3 py-2 rounded-xl border text-[11px] font-mono flex items-center justify-between ${
                            r.status === 429
                              ? "bg-amber-50 border-amber-300 text-amber-900"
                              : "bg-emerald-50 border-emerald-200 text-emerald-800"
                          }`}
                        >
                          <span>
                            Attempt #{r.attempt}: HTTP {r.status}
                          </span>
                          <span>{r.retryAfter ? `Retry-After: ${r.retryAfter}s` : `Remaining: ${r.remaining ?? 0}`}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* LAST TAB: READ-ONLY ADMIN ACTIVITY LOGS */}
            {activeTab === "activity" && (
              <div className="bg-white rounded-3xl border border-[#DFEBE8] p-5 space-y-4 shadow-2xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-sm font-bold text-[#082827]">Admin Activity Logs</h2>
                      <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-full bg-[#F2F7F6] border border-[#DFEBE8] text-[#5A7470] font-semibold">
                        Read-Only · Persistent DB
                      </span>
                    </div>
                    <p className="text-xs text-[#5A7470]">
                      Immutable record of all administrator governance actions (approvals, rejections, user creation/deletion, role &amp; permission changes, suspension/activation, and settings updates).
                    </p>
                  </div>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setActivityOffset(0);
                    void loadActivityLogs(0);
                  }}
                  className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3"
                >
                  <div className="relative">
                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#5A7470]" />
                    <input
                      type="text"
                      value={activitySearch}
                      onChange={(e) => setActivitySearch(e.target.value)}
                      placeholder="Search account, details..."
                      className="w-full h-9 pl-8 pr-3 rounded-xl border border-[#DFEBE8] text-xs text-[#082827] focus:outline-none focus:border-[#006766]"
                    />
                  </div>
                  <select
                    aria-label="Filter activity logs by admin email"
                    value={activityAdminFilter}
                    onChange={(e) => {
                      const next = e.target.value;
                      setActivityAdminFilter(next);
                      setActivityOffset(0);
                      void loadActivityLogs(0, { admin_email: next });
                    }}
                    className="h-9 px-3 rounded-xl border border-[#DFEBE8] text-xs text-[#082827] bg-white focus:outline-none focus:border-[#006766]"
                  >
                    <option value="">All Admins</option>
                    {activityAdmins.map((email) => (
                      <option key={email} value={email}>
                        {email}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Filter activity logs by action type"
                    value={activityActionFilter}
                    onChange={(e) => {
                      const next = e.target.value;
                      setActivityActionFilter(next);
                      setActivityOffset(0);
                      void loadActivityLogs(0, { action: next });
                    }}
                    className="h-9 px-3 rounded-xl border border-[#DFEBE8] text-xs text-[#082827] bg-white focus:outline-none focus:border-[#006766]"
                  >
                    <option value="">All Action Types</option>
                    <option value="ACCOUNT_APPROVE">Account Approval</option>
                    <option value="ACCOUNT_REJECT">Account Rejection</option>
                    <option value="USER_CREATE">User Creation</option>
                    <option value="USER_DELETE">User Deletion</option>
                    <option value="ROLE_CHANGE">Role Change</option>
                    <option value="PERMISSION_CHANGE">Permission Change</option>
                    <option value="ACCOUNT_SUSPEND">Account Suspension</option>
                    <option value="ACCOUNT_ACTIVATE">Account Activation</option>
                    <option value="SYSTEM_SETTINGS_CHANGE">System Settings Change</option>
                  </select>
                  <input
                    type="date"
                    value={activityDateFilter}
                    onChange={(e) => {
                      const next = e.target.value;
                      setActivityDateFilter(next);
                      setActivityOffset(0);
                      void loadActivityLogs(0, { date: next });
                    }}
                    aria-label="Filter by UTC date"
                    className="h-9 px-3 rounded-xl border border-[#DFEBE8] text-xs text-[#082827] bg-white focus:outline-none focus:border-[#006766]"
                  />
                  <button
                    type="submit"
                    className="h-9 px-4 rounded-xl bg-[#006766] hover:bg-[#084E4D] text-white text-xs font-semibold cursor-pointer"
                  >
                    Apply Filters
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActivitySearch("");
                      setActivityAdminFilter("");
                      setActivityActionFilter("");
                      setActivityDateFilter("");
                      setActivityOffset(0);
                      void loadActivityLogs(0, { search: "", admin_email: "", action: "", date: "" });
                    }}
                    className="h-9 px-4 rounded-xl border border-[#DFEBE8] bg-[#F7FAF9] hover:bg-[#E6F7F4] text-xs font-semibold text-[#5A7470] cursor-pointer"
                  >
                    Clear Filters
                  </button>
                </form>

                <div tabIndex={0} role="region" aria-label="Read-only admin activity logs table" className="overflow-x-auto border border-[#DFEBE8] rounded-2xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#F7FAF9] text-[#5A7470] font-mono uppercase text-[10px] border-b border-[#DFEBE8]">
                      <tr>
                        <th className="py-2.5 px-3">UTC Timestamp</th>
                        <th className="py-2.5 px-3">Admin Email</th>
                        <th className="py-2.5 px-3">Action Performed</th>
                        <th className="py-2.5 px-3">Affected Account</th>
                        <th className="py-2.5 px-3">Outcome</th>
                        <th className="py-2.5 px-3">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#DFEBE8]">
                      {activityItems.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-[#5A7470]">
                            No administrator activity records matched your filters.
                          </td>
                        </tr>
                      ) : (
                        activityItems.map((entry) => (
                          <tr key={entry.id} className="hover:bg-[#F7FAF9]">
                            <td className="py-2.5 px-3 font-mono text-[11px] text-[#5A7470] whitespace-nowrap">
                              {new Date(entry.createdAt).toISOString().replace("T", " ").slice(0, 19)}Z
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[#082827]">{entry.adminEmail}</td>
                            <td className="py-2.5 px-3 font-mono font-semibold text-[#082827]">{entry.action}</td>
                            <td className="py-2.5 px-3 font-mono text-[11px] text-[#082827]">
                              {entry.affectedAccount || "—"}
                            </td>
                            <td className="py-2.5 px-3">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                                  entry.outcome === "SUCCESS"
                                    ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                    : entry.outcome === "DENIED"
                                    ? "bg-amber-50 text-amber-800 border border-amber-200"
                                    : "bg-red-50 text-red-700 border border-red-200"
                                }`}
                              >
                                {entry.outcome}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-[11px] text-[#5A7470]">{entry.details || "—"}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                <div className="flex items-center justify-between text-xs text-[#5A7470]">
                  <span>
                    Showing {activityItems.length} of {activityTotal} read-only admin activity records
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={activityOffset === 0}
                      onClick={() => {
                        const next = Math.max(0, activityOffset - 20);
                        setActivityOffset(next);
                        void loadActivityLogs(next);
                      }}
                      className="px-3 py-1.5 rounded-lg border border-[#DFEBE8] disabled:opacity-40 cursor-pointer"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={activityOffset + 20 >= activityTotal}
                      onClick={() => {
                        const next = activityOffset + 20;
                        setActivityOffset(next);
                        void loadActivityLogs(next);
                      }}
                      className="px-3 py-1.5 rounded-lg border border-[#DFEBE8] disabled:opacity-40 cursor-pointer"
                    >
                      Next
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
