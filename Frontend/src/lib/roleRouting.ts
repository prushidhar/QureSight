export type UserRole = "CLINICIAN" | "LAB_TECH" | "PATIENT" | "ADMIN";

export interface RolePortalMeta {
  role: UserRole;
  externalRole: "doctor" | "lab_technician" | "patient" | "admin";
  label: string;
  shortLabel: string;
  dashboardPath: string;
  tagline: string;
  allowedSummary: string;
  restrictedSummary: string;
  badgeClass: string;
  activeCardClass: string;
}

export const ROLE_ORDER: UserRole[] = ["CLINICIAN", "LAB_TECH", "PATIENT", "ADMIN"];

export const ROLE_METADATA: Record<UserRole, RolePortalMeta> = {
  CLINICIAN: {
    role: "CLINICIAN",
    externalRole: "doctor",
    label: "Doctor / Clinician",
    shortLabel: "doctor",
    dashboardPath: "/doctor",
    tagline: "Full clinical diagnostics, assigned patients & reports",
    allowedSummary: "All 8 disease suites, assigned patients, clinical notes, lab/ECG review & report approval",
    restrictedSummary: "No Admin role management or global audit logs (403)",
    badgeClass: "bg-[#E6F7F4] text-[#006766] border border-[#00B489]/30",
    activeCardClass: "border-[#006766] bg-[#E6F7F4]/70 text-[#082827] ring-1 ring-[#006766]/20",
  },
  LAB_TECH: {
    role: "LAB_TECH",
    externalRole: "lab_technician",
    label: "Lab Technician",
    shortLabel: "lab_technician",
    dashboardPath: "/lab",
    tagline: "Assigned lab requests, results entry, validation & ECG intake",
    allowedSummary: "Assigned lab requests, CSV & lab report uploads, data validation & submission to doctors",
    restrictedSummary: "No diagnostic note edits, record deletions, exports, or Admin console (403)",
    badgeClass: "bg-sky-50 text-sky-800 border border-sky-200",
    activeCardClass: "border-sky-600 bg-sky-50/80 text-sky-950 ring-1 ring-sky-500/20",
  },
  PATIENT: {
    role: "PATIENT",
    externalRole: "patient",
    label: "Patient",
    shortLabel: "patient",
    dashboardPath: "/patient",
    tagline: "Read-only access to your doctor-approved results & reports",
    allowedSummary: "Own profile, doctor-approved predictions, lab & ECG reports, medical history & downloads",
    restrictedSummary: "No inference tools, uploads, other patients' records, or Admin console (403)",
    badgeClass: "bg-violet-50 text-violet-800 border border-violet-200",
    activeCardClass: "border-violet-600 bg-violet-50/80 text-violet-950 ring-1 ring-violet-500/20",
  },
  ADMIN: {
    role: "ADMIN",
    externalRole: "admin",
    label: "Admin",
    shortLabel: "admin",
    dashboardPath: "/admin",
    tagline: "User accounts, roles, security events, settings & performance",
    allowedSummary: "Create/manage doctor & lab accounts, roles, assignments, audit logs, settings & telemetry",
    restrictedSummary: "No raw patient lab, ECG, screening, or inference data by default (403)",
    badgeClass: "bg-amber-50 text-amber-800 border border-amber-200",
    activeCardClass: "border-amber-600 bg-amber-50/80 text-amber-950 ring-1 ring-amber-500/20",
  },
};

export function normalizeUserRole(rawRole?: string | null): UserRole {
  const upper = String(rawRole || "").trim().toUpperCase();
  if (upper === "ADMIN") return "ADMIN";
  if (upper === "LAB_TECH" || upper === "LAB_TECHNICIAN" || upper === "TECHNICIAN" || upper === "LAB") {
    return "LAB_TECH";
  }
  if (upper === "PATIENT") return "PATIENT";
  if (upper === "CLINICIAN" || upper === "DOCTOR" || upper === "USER") return "CLINICIAN";
  return "PATIENT";
}

export function getDashboardPathForRole(rawRole?: string | null): string {
  return ROLE_METADATA[normalizeUserRole(rawRole)].dashboardPath;
}
