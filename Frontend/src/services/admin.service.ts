import { apiClient } from "@/lib/api";
import type { UserRole } from "@/lib/roleRouting";

export interface AdminUserSummary {
  id: number;
  username: string | null;
  email: string;
  fullName: string | null;
  role: UserRole | string;
  roleName?: string;
  patientId?: string | null;
  authProvider: string;
  isActive: boolean;
  emailVerified: boolean;
  approvalStatus?: string;
  requestedRole?: string | null;
  createdAt: string;
}

export interface AdminUserListResponse {
  users: AdminUserSummary[];
  total: number;
  limit: number;
  offset: number;
}

export interface PatientAssignmentItem {
  id: number;
  patientId: string;
  clinicianUserId: number;
  clinicianName?: string | null;
  clinicianRole?: string | null;
  assignedByUserId: number | null;
  assignedByName?: string | null;
  createdAt: string;
}

export interface AdminPatientDirectoryItem {
  patientId: string;
  screeningsCount: number;
  labReportsCount: number;
  ecgReportsCount: number;
  datasetsCount: number;
  linkedPatientAccount: boolean;
  assignedStaffCount: number;
}

export interface AuditLogItem {
  id: string;
  createdAt: string;
  requestId: string;
  actorUserId: number | null;
  actorRole: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  outcome: "SUCCESS" | "DENIED" | "FAILED" | string;
  httpStatus: number;
  detailCode: string | null;
}

export interface AuditLogListResponse {
  items: AuditLogItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface AuditLogFilters {
  limit?: number;
  offset?: number;
  action?: string;
  outcome?: string;
  actor_role?: string;
  resource_type?: string;
  actor_user_id?: number;
  date_from?: string;
  date_to?: string;
}

export interface AccountApprovalItem {
  id: number;
  username: string | null;
  email: string;
  fullName: string | null;
  role: string;
  requestedRole: string | null;
  requestedRoleName: string;
  approvalStatus: "PENDING" | "APPROVED" | "REJECTED" | string;
  isActive: boolean;
  emailVerified: boolean;
  authProvider: string;
  professionalLicense: string | null;
  department: string | null;
  approvalNotes: string | null;
  reviewedByUserId: number | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface AccountApprovalListResponse {
  items: AccountApprovalItem[];
  total: number;
  counts: {
    pending: number;
    approved: number;
    rejected: number;
    total: number;
  };
  limit: number;
  offset: number;
}

export interface AdminActivityLogItem {
  id: string;
  createdAt: string;
  adminUserId: number | null;
  adminEmail: string;
  action: string;
  targetUserId: number | null;
  affectedAccount: string | null;
  outcome: string;
  details: string | null;
  requestId: string;
}

export interface AdminActivityLogListResponse {
  items: AdminActivityLogItem[];
  total: number;
  admins: string[];
  limit: number;
  offset: number;
}

export interface SecurityEventsResponse {
  items: AuditLogItem[];
  total: number;
  summary: {
    totalEvents: number;
    deniedAccess: number;
    failedLogins: number;
    escalationAttempts: number;
    rateLimitHits: number;
    roleChanges: number;
  };
}

export interface SystemSettingItem {
  key: string;
  value: string;
  description?: string | null;
  updatedAt?: string | null;
}

export interface PerformanceMetricsSnapshot {
  startedAt: string;
  uptimeSeconds: number;
  totalRequests: number;
  status2xx3xx: number;
  status4xx: number;
  status5xx: number;
  windowSamples: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  maxLatencyMs: number;
  dbPingMs: number;
  topRoutes: Array<{ route: string; count: number; avgMs: number; maxMs: number; errors: number }>;
  warmupSummary?: Record<string, unknown> | null;
}

export class AdminService {
  static async listUsers(params: { limit?: number; offset?: number; role?: string } = {}): Promise<AdminUserListResponse> {
    const res = await apiClient.get<AdminUserListResponse>("/admin/users", { params });
    return res.data;
  }

  static async createUser(payload: {
    email: string;
    fullName: string;
    password: string;
    role: UserRole | "doctor" | "lab_technician" | "patient" | "admin";
    patientId?: string;
    isActive?: boolean;
  }): Promise<AdminUserSummary> {
    const res = await apiClient.post<AdminUserSummary>("/admin/users", {
      email: payload.email,
      full_name: payload.fullName,
      password: payload.password,
      role: payload.role,
      patient_id: payload.patientId || undefined,
      is_active: payload.isActive ?? true,
    });
    return res.data;
  }

  static async updateUserStatus(userId: number, isActive: boolean): Promise<AdminUserSummary> {
    const res = await apiClient.patch<AdminUserSummary>(`/admin/users/${userId}/status`, {
      is_active: isActive,
    });
    return res.data;
  }

  static async deleteUser(userId: number): Promise<void> {
    await apiClient.delete(`/admin/users/${userId}`);
  }

  static async listApprovals(params: {
    status?: string;
    role?: string;
    search?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<AccountApprovalListResponse> {
    const cleanParams: Record<string, unknown> = {};
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "") {
        cleanParams[k] = v;
      }
    });
    const res = await apiClient.get<AccountApprovalListResponse>("/admin/approvals", {
      params: cleanParams,
    });
    return res.data;
  }

  static async getApprovalDetail(userId: number): Promise<AccountApprovalItem> {
    const res = await apiClient.get<AccountApprovalItem>(`/admin/approvals/${userId}`);
    return res.data;
  }

  static async approveAccount(userId: number, notes?: string): Promise<AccountApprovalItem> {
    const res = await apiClient.post<AccountApprovalItem>(`/admin/approvals/${userId}/approve`, {
      notes: notes || undefined,
    });
    return res.data;
  }

  static async rejectAccount(userId: number, notes?: string): Promise<AccountApprovalItem> {
    const res = await apiClient.post<AccountApprovalItem>(`/admin/approvals/${userId}/reject`, {
      notes: notes || undefined,
    });
    return res.data;
  }

  static async listAdminActivityLogs(params: {
    limit?: number;
    offset?: number;
    admin_email?: string;
    action?: string;
    outcome?: string;
    search?: string;
    date?: string;
    date_from?: string;
    date_to?: string;
  } = {}): Promise<AdminActivityLogListResponse> {
    const cleanParams: Record<string, unknown> = {};
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "") {
        cleanParams[k] = v;
      }
    });
    const res = await apiClient.get<AdminActivityLogListResponse>("/admin/activity-logs", {
      params: cleanParams,
    });
    return res.data;
  }

  static async updateUserRole(
    userId: number,
    role: UserRole,
    options: { isActive?: boolean; patientId?: string | null } = {}
  ): Promise<AdminUserSummary> {
    const body: Record<string, unknown> = { role };
    if (typeof options.isActive === "boolean") {
      body.is_active = options.isActive;
    }
    if (options.patientId !== undefined) {
      body.patient_id = options.patientId;
    }
    const res = await apiClient.patch<AdminUserSummary>(`/admin/users/${userId}/role`, body);
    return res.data;
  }

  static async listAssignments(limit = 50, offset = 0): Promise<PatientAssignmentItem[]> {
    const res = await apiClient.get<PatientAssignmentItem[]>("/admin/assignments", {
      params: { limit, offset },
    });
    return res.data;
  }

  static async listPatientRegistry(limit = 100): Promise<AdminPatientDirectoryItem[]> {
    const res = await apiClient.get<AdminPatientDirectoryItem[]>("/admin/patient-registry", {
      params: { limit },
    });
    return res.data;
  }

  static async createAssignment(patientId: string, clinicianUserId: number): Promise<PatientAssignmentItem> {
    const res = await apiClient.post<PatientAssignmentItem>("/admin/assignments", {
      patient_id: patientId,
      clinician_user_id: clinicianUserId,
    });
    return res.data;
  }

  static async deleteAssignment(assignmentId: number): Promise<void> {
    await apiClient.delete(`/admin/assignments/${assignmentId}`);
  }

  static async listAuditLogs(filters: AuditLogFilters = {}): Promise<AuditLogListResponse> {
    const cleanParams: Record<string, unknown> = {};
    Object.entries(filters).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "") {
        cleanParams[k] = v;
      }
    });
    const res = await apiClient.get<AuditLogListResponse>("/admin/audit-logs", {
      params: cleanParams,
    });
    return res.data;
  }

  static async getSecurityEvents(limit = 50): Promise<SecurityEventsResponse> {
    const res = await apiClient.get<SecurityEventsResponse>("/admin/security-events", { params: { limit } });
    return res.data;
  }

  static async getSystemSettings(): Promise<SystemSettingItem[]> {
    const res = await apiClient.get<SystemSettingItem[]>("/admin/settings");
    return res.data;
  }

  static async updateSystemSettings(settings: Record<string, string | number | boolean>): Promise<SystemSettingItem[]> {
    const res = await apiClient.patch<SystemSettingItem[]>("/admin/settings", { settings });
    return res.data;
  }

  static async getPerformanceMetrics(): Promise<PerformanceMetricsSnapshot> {
    const res = await apiClient.get<PerformanceMetricsSnapshot>("/admin/performance");
    return res.data;
  }

  static async probeRateLimitDemo(): Promise<{
    status: number;
    retryAfter?: string;
    detail?: string;
    remaining?: number;
  }> {
    try {
      const res = await apiClient.get("/security/demo-rate-limit-probe");
      return {
        status: res.status,
        remaining: res.data?.remaining,
        detail: res.data?.message,
      };
    } catch (err: unknown) {
      const e = err as { response?: { status?: number; headers?: Record<string, string>; data?: { detail?: string; message?: string } } };
      const status = e?.response?.status ?? 500;
      const retryAfter = e?.response?.headers?.["retry-after"];
      const detail = e?.response?.data?.detail || e?.response?.data?.message || "Rate limit probe rejected.";
      return { status, retryAfter, detail };
    }
  }

  static async testRawPatientAccessGuard(): Promise<{ status: number; detail: string }> {
    try {
      await apiClient.get("/screenings");
      return { status: 200, detail: "Unexpectedly permitted." };
    } catch (err: unknown) {
      const e = err as { response?: { status?: number; data?: { detail?: string } } };
      return {
        status: e?.response?.status ?? 500,
        detail: e?.response?.data?.detail || "Access denied.",
      };
    }
  }
}
