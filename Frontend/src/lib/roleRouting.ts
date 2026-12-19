export type UserRole = "CLINICIAN" | "LAB_TECH" | "PATIENT" | "ADMIN";

export interface RolePortalMeta {
  role: UserRole;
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
    label: "Doctor / Clinician",
    shortLabel: "CLINICIAN",
    dashboardPath: "/doctor",
    tagline: "Full clinical diagnostics, assigned patients & reports",
    allowedSummary: "All 8 disease suites, owned/assigned patient records, notes, exports & CSV datasets",
    restrictedSummary: "No Admin role management or global audit logs (403)",
    badgeClass: "bg-[#E6F7F4] text-[#006766] border border-[#00B489]/30",
    activeCardClass: "border-[#006766] bg-[#E6F7F4]/70 text-[#082827] ring-1 ring-[#006766]/20",
  },
  LAB_TECH: {
    role: "LAB_TECH",
    label: "Lab Technician",
    shortLabel: "LAB_TECH",
    dashboardPath: "/lab",
    tagline: "Lab CSV uploads, ECG signal intake & QC validation",
    allowedSummary: "CSV uploads, ECG waveform/image intake, sample screening intake creation",
    restrictedSummary: "No diagnostic note edits, record deletions, exports, or Admin console (403)",
    badgeClass: "bg-sky-50 text-sky-800 border border-sky-200",
    activeCardClass: "border-sky-600 bg-sky-50/80 text-sky-950 ring-1 ring-sky-500/20",
  },
  PATIENT: {
    role: "PATIENT",
    label: "Patient",
    shortLabel: "PATIENT",
    dashboardPath: "/patient",
    tagline: "Read-only access to your own screening results & reports",
    allowedSummary: "View & download only screening records linked to your patient ID",
    restrictedSummary: "No inference tools, uploads, other patients' records, or Admin console (403)",
    badgeClass: "bg-violet-50 text-violet-800 border border-violet-200",
    activeCardClass: "border-violet-600 bg-violet-50/80 text-violet-950 ring-1 ring-violet-500/20",
  },
  ADMIN: {
    role: "ADMIN",
    label: "Admin",
    shortLabel: "ADMIN",
    dashboardPath: "/admin",
    tagline: "Roles, assignments, 429 guard probe & audit logs",
    allowedSummary: "User roles, clinician/lab assignments, patient ID linking & append-only audit trail",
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
