"use client";

import React, { useCallback, useEffect, useState } from "react";
import { RefreshCw, ShieldAlert, ShieldCheck, Users } from "lucide-react";
import {
  AdminService,
  type AdminUserItem,
  type AuditLogItem,
} from "@/services/admin.service";
import { showToast } from "@/components/common/ToastNotification";

function getErrorDetail(err: unknown, fallback: string): string {
  const maybeAxios = err as { response?: { data?: { detail?: string } }; message?: string };
  return maybeAxios?.response?.data?.detail || maybeAxios?.message || fallback;
}

export default function AdminRbacPanel() {
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [updatingId, setUpdatingId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadAdminData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [userRows, logRows] = await Promise.all([
        AdminService.listUsers(),
        AdminService.listAuditLogs(40),
      ]);
      setUsers(userRows);
      setAuditLogs(logRows);
    } catch (err: unknown) {
      setErrorMsg(getErrorDetail(err, "Unable to load administrator RBAC & audit telemetry."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([AdminService.listUsers(), AdminService.listAuditLogs(40)])
      .then(([userRows, logRows]) => {
        if (!active) return;
        setUsers(userRows);
        setAuditLogs(logRows);
        setErrorMsg(null);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setErrorMsg(getErrorDetail(err, "Unable to load administrator RBAC & audit telemetry."));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleRoleUpdate = async (
    targetUser: AdminUserItem,
    nextRole: "ADMIN" | "CLINICIAN" | "RESEARCHER",
    nextActive: boolean
  ) => {
    setUpdatingId(targetUser.id);
    try {
      const updated = await AdminService.updateUserRole(targetUser.id, {
        role: nextRole,
        isActive: nextActive,
      });
      setUsers((prev) =>
        prev.map((u) => (u.id === targetUser.id ? updated : u))
      );
      showToast({
        title: "Role Updated",
        message: `${updated.email} -> ${updated.role} (${updated.isActive ? "Active" : "Disabled"}).`,
        type: "success",
      });
      const latestLogs = await AdminService.listAuditLogs(40).catch(() => null);
      if (latestLogs) setAuditLogs(latestLogs);
    } catch (err: unknown) {
      showToast({
        title: "Update Rejected",
        message: getErrorDetail(err, "Unable to update user role."),
        type: "warning",
      });
    } finally {
      setUpdatingId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* User Role Management */}
      <div className="p-5 sm:p-6 rounded-2xl bg-white border border-[#DFEBE8] shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <h3 className="font-bold text-sm text-[#082827] flex items-center gap-2">
              <Users size={16} className="text-[#006766]" />
              Organization RBAC &amp; Account Administration
            </h3>
            <p className="text-xs text-[#5A7470]">
              Server-enforced role assignments (`ADMIN`, `CLINICIAN`, `RESEARCHER`). Password hashes and JWTs are never exposed.
            </p>
          </div>
          <button
            type="button"
            onClick={loadAdminData}
            disabled={loading}
            className="px-3 py-1.5 rounded-xl bg-[#F0F7F5] hover:bg-[#E1EFEA] text-[#006766] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw size={12} className={loading ? "animate-spin" : ""} />
            <span>Refresh</span>
          </button>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800">
            {errorMsg}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#E2ECE9] text-[10px] font-mono uppercase text-[#5A7470]">
                <th className="py-2 pr-3">ID</th>
                <th className="py-2 pr-3">User / Email</th>
                <th className="py-2 pr-3">Org</th>
                <th className="py-2 pr-3">Role</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 text-right">Manage</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F6F5]">
              {users.map((u) => (
                <tr key={u.id}>
                  <td className="py-2 pr-3 font-mono text-[#5A7470]">#{u.id}</td>
                  <td className="py-2 pr-3">
                    <div className="font-semibold text-[#082827]">
                      {u.fullName || u.username || "User"}
                    </div>
                    <div className="text-[11px] font-mono text-[#5A7470]">{u.email}</div>
                  </td>
                  <td className="py-2 pr-3 font-mono text-[#5A7470]">
                    {u.organizationId || "org-default"}
                  </td>
                  <td className="py-2 pr-3">
                    <select
                      disabled={updatingId === u.id}
                      value={u.role}
                      onChange={(e) =>
                        handleRoleUpdate(
                          u,
                          e.target.value as "ADMIN" | "CLINICIAN" | "RESEARCHER",
                          u.isActive
                        )
                      }
                      className="px-2 py-1 rounded-lg border border-[#CBDCD8] bg-[#F8FBFA] font-mono text-[11px] font-bold text-[#082827]"
                    >
                      <option value="CLINICIAN">CLINICIAN</option>
                      <option value="RESEARCHER">RESEARCHER</option>
                      <option value="ADMIN">ADMIN</option>
                    </select>
                  </td>
                  <td className="py-2 pr-3">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                        u.isActive
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-red-100 text-red-800"
                      }`}
                    >
                      {u.isActive ? "ACTIVE" : "DISABLED"}
                    </span>
                  </td>
                  <td className="py-2 text-right">
                    <button
                      type="button"
                      disabled={updatingId === u.id}
                      onClick={() =>
                        handleRoleUpdate(
                          u,
                          u.role as "ADMIN" | "CLINICIAN" | "RESEARCHER",
                          !u.isActive
                        )
                      }
                      className="px-2.5 py-1 rounded-lg border border-[#DFEBE8] hover:bg-[#F7FAF9] text-[11px] font-semibold text-[#082827] cursor-pointer"
                    >
                      {u.isActive ? "Revoke Access" : "Re-Enable"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Privacy-Conscious Audit Log */}
      <div className="p-5 sm:p-6 rounded-2xl bg-white border border-[#DFEBE8] shadow-xs space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-bold text-sm text-[#082827] flex items-center gap-2">
            <ShieldCheck size={16} className="text-[#006766]" />
            Privacy-Conscious Security Audit Log
          </h3>
          <span className="text-[11px] font-mono text-[#5A7470]">
            Latest {auditLogs.length} metadata events (zero PHI / waveforms / tokens stored)
          </span>
        </div>

        <div className="overflow-x-auto max-h-72 overflow-y-auto">
          <table className="w-full text-left text-[11px]">
            <thead className="sticky top-0 bg-white">
              <tr className="border-b border-[#E2ECE9] font-mono uppercase text-[#5A7470]">
                <th className="py-2 pr-3">Event</th>
                <th className="py-2 pr-3">Actor / Role</th>
                <th className="py-2 pr-3">Resource</th>
                <th className="py-2 pr-3">Outcome</th>
                <th className="py-2 pr-3">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F6F5] font-mono">
              {auditLogs.map((log) => (
                <tr key={log.id}>
                  <td className="py-1.5 pr-3 text-[#082827] font-semibold">
                    {log.eventType}
                  </td>
                  <td className="py-1.5 pr-3 text-[#5A7470]">
                    #{log.actorUserId ?? "-"} ({log.actorRole})
                  </td>
                  <td className="py-1.5 pr-3 text-[#5A7470]">
                    {log.resourceType}
                    {log.resourceId ? `:${log.resourceId}` : ""}
                  </td>
                  <td className="py-1.5 pr-3">
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                        log.outcome === "denied"
                          ? "bg-red-100 text-red-800"
                          : "bg-emerald-100 text-emerald-800"
                      }`}
                    >
                      {log.outcome === "denied" && <ShieldAlert size={10} />}
                      {log.outcome.toUpperCase()} ({log.statusCode})
                    </span>
                  </td>
                  <td className="py-1.5 pr-3 text-[#5A7470]">
                    {log.detailSummary || "-"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
