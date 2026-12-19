import { apiClient } from "@/lib/api";

export interface AdminUserItem {
  id: number;
  username?: string | null;
  fullName?: string | null;
  email: string;
  role: "ADMIN" | "CLINICIAN" | "RESEARCHER" | string;
  organizationId?: string | null;
  isActive: boolean;
  authProvider: string;
  createdAt: string;
}

export interface AuditLogItem {
  id: number;
  eventType: string;
  actorUserId?: number | null;
  actorRole: string;
  organizationId?: string | null;
  resourceType: string;
  resourceId?: string | null;
  outcome: string;
  statusCode: number;
  detailSummary?: string | null;
  createdAt: string;
}

export const AdminService = {
  async listUsers(): Promise<AdminUserItem[]> {
    const res = await apiClient.get<AdminUserItem[]>("/admin/users");
    return res.data;
  },

  async updateUserRole(
    userId: number,
    payload: {
      role: "ADMIN" | "CLINICIAN" | "RESEARCHER";
      organizationId?: string;
      isActive?: boolean;
    }
  ): Promise<AdminUserItem> {
    const res = await apiClient.patch<AdminUserItem>(
      `/admin/users/${userId}/role`,
      payload
    );
    return res.data;
  },

  async listAuditLogs(limit = 50): Promise<AuditLogItem[]> {
    const res = await apiClient.get<AuditLogItem[]>("/admin/audit-logs", {
      params: { limit },
    });
    return res.data;
  },
};
