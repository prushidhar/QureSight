"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, RefreshCw, ShieldAlert, ShieldCheck, Users } from "lucide-react";
import {
  AdminService,
  type AdminUserSummary,
  type AuditLogItem,
} from "@/services/admin.service";
import type { UserRole } from "@/lib/roleRouting";
import { showToast } from "@/components/common/ToastNotification";

function getErrorDetail(err: unknown, fallback: string): string {
  const maybeAxios = err as { response?: { data?: { detail?: string } }; message?: string };
  return maybeAxios?.response?.data?.detail || maybeAxios?.message || fallback;
}

export default function AdminRbacPanel() {
  const [users, setUsers] = useState<AdminUserSummary[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [updatingId, setUpdatingId] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadAdminData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [userRes, logRes] = await Promise.all([
        AdminService.listUsers(),
        AdminService.listAuditLogs({ limit: 40 }),
      ]);
      setUsers(userRes.users);
      setAuditLogs(logRes.items);
    } catch (err: unknown) {
      setErrorMsg(getErrorDetail(err, "Unable to load administrator RBAC & audit telemetry."));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([AdminService.listUsers(), AdminService.listAuditLogs({ limit: 40 })])
      .then(([userRes, logRes]) => {
        if (!active) return;
        setUsers(userRes.users);
        setAuditLogs(logRes.items);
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
    targetUser: AdminUserSummary,
    nextRole: UserRole,
    nextActive: boolean
  ) => {
    setUpdatingId(targetUser.id);
    try {
      const updated = await AdminService.updateUserRole(targetUser.id, nextRole, {
        patientId: targetUser.patientId,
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
      const latestLogs = await AdminService.listAuditLogs({ limit: 40 }).catch(() => null);
      if (latestLogs) setAuditLogs(latestLogs.items);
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
    <div className="rounded-3xl border border-[#DFEBE8] bg-white p-6 space-y-5 shadow-2xs">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-2 text-xs font-mono font-bold text-[#006766]">
            <ShieldCheck size={14} />
            <span>R4 Administration &amp; Append-Only Audit Console</span>
          </div>
          <h2 className="text-base font-bold text-[#082827]">
            4-Role Access Control (CLINICIAN / LAB_TECH / PATIENT / ADMIN)
          </h2>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/admin"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#006766] text-white text-xs font-semibold hover:bg-[#0D4F46] transition-colors"
          >
            <span>Open Full Admin Console</span>
            <ArrowRight size={13} />
          </Link>
          <button
            type="button"
            onClick={loadAdminData}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#DFEBE8] bg-[#F7FAF9] text-xs font-semibold text-[#082827] hover:bg-[#EDF5F3] transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={13} className={loading ? "animate-spin" : ""} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-xs text-amber-900 flex items-center gap-2">
          <ShieldAlert size={14} className="shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#082827]">
          <Users size={14} className="text-[#006766]" />
          <span>User Accounts ({users.length})</span>
        </div>
        <div className="overflow-x-auto rounded-2xl border border-[#DFEBE8]">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F7FAF9] text-[#5A7470] font-mono text-[10px] uppercase">
              <tr>
                <th className="px-3 py-2">Email</th>
                <th className="px-3 py-2">Role</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DFEBE8]">
              {users.map((u) => (
                <tr key={u.id} className="hover:bg-[#F7FAF9]/50">
                  <td className="px-3 py-2 font-mono text-[11px] text-[#082827]">{u.email}</td>
                  <td className="px-3 py-2">
                    <select
                      aria-label={`Role for ${u.email}`}
                      value={u.role}
                      disabled={updatingId === u.id}
                      onChange={(e) => handleRoleUpdate(u, e.target.value as UserRole, u.isActive)}
                      className="px-2 py-1 rounded-lg border border-[#DFEBE8] bg-white text-[11px] font-mono font-semibold text-[#082827]"
                    >
                      <option value="CLINICIAN">CLINICIAN</option>
                      <option value="LAB_TECH">LAB_TECH</option>
                      <option value="PATIENT">PATIENT</option>
                      <option value="ADMIN">ADMIN</option>
                    </select>
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                        u.isActive ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"
                      }`}
                    >
                      {u.isActive ? "Active" : "Disabled"}
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <button
                      type="button"
                      disabled={updatingId === u.id}
                      onClick={() => handleRoleUpdate(u, u.role as UserRole, !u.isActive)}
                      className="px-2.5 py-1 rounded-lg border border-[#DFEBE8] bg-white text-[11px] font-semibold text-[#082827] hover:bg-[#F2F7F6] cursor-pointer disabled:opacity-50"
                    >
                      {u.isActive ? "Disable" : "Enable"}
                    </button>
                  </td>
                </tr>
              ))}
              {!loading && users.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-3 py-4 text-center text-[#5A7470]">
                    No users returned.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="space-y-2">
        <div className="text-xs font-semibold text-[#082827]">
          Recent Audit Events ({auditLogs.length})
        </div>
        <div className="overflow-x-auto rounded-2xl border border-[#DFEBE8] max-h-64">
          <table className="w-full text-left text-[11px] font-mono">
            <thead className="bg-[#F7FAF9] text-[#5A7470] text-[10px] uppercase sticky top-0">
              <tr>
                <th className="px-3 py-2">Action</th>
                <th className="px-3 py-2">Role</th>
                <th className="px-3 py-2">Outcome</th>
                <th className="px-3 py-2">HTTP</th>
                <th className="px-3 py-2">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DFEBE8]">
              {auditLogs.map((log) => (
                <tr key={log.id} className="hover:bg-[#F7FAF9]/50">
                  <td className="px-3 py-1.5 text-[#082827] font-semibold">{log.action}</td>
                  <td className="px-3 py-1.5 text-[#5A7470]">{log.actorRole}</td>
                  <td className="px-3 py-1.5">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                        log.outcome === "DENIED"
                          ? "bg-red-50 text-red-700"
                          : log.outcome === "FAILED"
                          ? "bg-amber-50 text-amber-800"
                          : "bg-emerald-50 text-emerald-700"
                      }`}
                    >
                      {log.outcome}
                    </span>
                  </td>
                  <td className="px-3 py-1.5 text-[#5A7470]">{log.httpStatus}</td>
                  <td className="px-3 py-1.5 text-[#5A7470] truncate max-w-[180px]">
                    {log.detailCode || "—"}
                  </td>
                </tr>
              ))}
              {!loading && auditLogs.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-3 py-4 text-center text-[#5A7470]">
                    No audit events found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
