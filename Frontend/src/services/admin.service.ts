import { apiClient } from "@/lib/api";
import type { UserRole } from "@/lib/roleRouting";

export interface AdminUserSummary {
  id: number;
  username: string | null;
  email: string;
  fullName: string | null;
  role: UserRole | string;
  patientId?: string | null;
  authProvider: string;
  isActive: boolean;
  emailVerified: boolean;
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
  assignedByUserId: number | null;
  createdAt: string;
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
}

export class AdminService {
  static async listUsers(params: { limit?: number; offset?: number; role?: string } = {}): Promise<AdminUserListResponse> {
    const res = await apiClient.get<AdminUserListResponse>("/admin/users", { params });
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
