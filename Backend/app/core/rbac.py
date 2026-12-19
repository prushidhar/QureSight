"""
Role-Based Access Control (RBAC) Matrix and Authorization Policy for QureSight.

Product Roles:
  - ADMIN: Institutional / platform administrator. Can list users, assign roles/orgs,
    inspect privacy-conscious audit logs, and read/manage organization-scoped screenings,
    ECG uploads, and datasets.
  - CLINICIAN: Clinical practitioner (default registered clinical account). Can run clinical
    patient inference pipelines, inspect MIT-BIH ECG signals, and create/read/update/delete/export
    their own screenings, ECG analyses, datasets, and 1-page clinician reports.
  - RESEARCHER: Biomedical researcher / cohort analyst. Can read/analyze public MIT-BIH ECG
    cohorts, manage their own research datasets and ECG analyses, and view de-identified
    research/benchmark telemetry — explicitly denied clinical patient PHI screenings,
    clinical patient inference mutations, patient PHI exports, and admin routes.
"""

from __future__ import annotations

from enum import Enum
from typing import FrozenSet, Iterable


class Role(str, Enum):
    ADMIN = "ADMIN"
    CLINICIAN = "CLINICIAN"
    RESEARCHER = "RESEARCHER"


class Permission:
    # Clinical Patient Screening PHI & Reports
    SCREENING_READ_OWN = "screening:read_own"
    SCREENING_READ_ORG = "screening:read_org"
    SCREENING_CREATE = "screening:create"
    SCREENING_UPDATE_OWN = "screening:update_own"
    SCREENING_UPDATE_ORG = "screening:update_org"
    SCREENING_DELETE_OWN = "screening:delete_own"
    SCREENING_DELETE_ORG = "screening:delete_org"
    SCREENING_EXPORT_OWN = "screening:export_own"
    SCREENING_EXPORT_ORG = "screening:export_org"

    # Clinical Model Inference
    INFERENCE_RUN = "inference:run"

    # ECG PhysioNet & Signal Analysis Records
    ECG_READ = "ecg:read"
    ECG_ANALYZE = "ecg:analyze"
    ECG_EXPORT_OWN = "ecg:export_own"
    ECG_MANAGE_ORG = "ecg:manage_org"

    # Datasets
    DATASET_READ = "dataset:read"
    DATASET_UPLOAD_OWN = "dataset:upload_own"
    DATASET_DELETE_OWN = "dataset:delete_own"
    DATASET_MANAGE_ORG = "dataset:manage_org"

    # Research & Benchmarks
    RESEARCH_READ = "research:read"
    BENCHMARK_READ = "benchmark:read"

    # Administration & Audit
    ADMIN_USERS_READ = "admin:users:read"
    ADMIN_USERS_MANAGE = "admin:users:manage"
    ADMIN_AUDIT_READ = "admin:audit:read"


ROLE_PERMISSIONS: dict[Role, FrozenSet[str]] = {
    Role.ADMIN: frozenset(
        {
            Permission.SCREENING_READ_OWN,
            Permission.SCREENING_READ_ORG,
            Permission.SCREENING_CREATE,
            Permission.SCREENING_UPDATE_OWN,
            Permission.SCREENING_UPDATE_ORG,
            Permission.SCREENING_DELETE_OWN,
            Permission.SCREENING_DELETE_ORG,
            Permission.SCREENING_EXPORT_OWN,
            Permission.SCREENING_EXPORT_ORG,
            Permission.INFERENCE_RUN,
            Permission.ECG_READ,
            Permission.ECG_ANALYZE,
            Permission.ECG_EXPORT_OWN,
            Permission.ECG_MANAGE_ORG,
            Permission.DATASET_READ,
            Permission.DATASET_UPLOAD_OWN,
            Permission.DATASET_DELETE_OWN,
            Permission.DATASET_MANAGE_ORG,
            Permission.RESEARCH_READ,
            Permission.BENCHMARK_READ,
            Permission.ADMIN_USERS_READ,
            Permission.ADMIN_USERS_MANAGE,
            Permission.ADMIN_AUDIT_READ,
        }
    ),
    Role.CLINICIAN: frozenset(
        {
            Permission.SCREENING_READ_OWN,
            Permission.SCREENING_CREATE,
            Permission.SCREENING_UPDATE_OWN,
            Permission.SCREENING_DELETE_OWN,
            Permission.SCREENING_EXPORT_OWN,
            Permission.INFERENCE_RUN,
            Permission.ECG_READ,
            Permission.ECG_ANALYZE,
            Permission.ECG_EXPORT_OWN,
            Permission.DATASET_READ,
            Permission.DATASET_UPLOAD_OWN,
            Permission.DATASET_DELETE_OWN,
            Permission.RESEARCH_READ,
            Permission.BENCHMARK_READ,
        }
    ),
    Role.RESEARCHER: frozenset(
        {
            Permission.ECG_READ,
            Permission.ECG_ANALYZE,
            Permission.ECG_EXPORT_OWN,
            Permission.DATASET_READ,
            Permission.DATASET_UPLOAD_OWN,
            Permission.DATASET_DELETE_OWN,
            Permission.RESEARCH_READ,
            Permission.BENCHMARK_READ,
        }
    ),
}

_LEGACY_ROLE_MAP: dict[str, Role] = {
    "ADMIN": Role.ADMIN,
    "ADMINISTRATOR": Role.ADMIN,
    "CLINICIAN": Role.CLINICIAN,
    "DOCTOR": Role.CLINICIAN,
    "USER": Role.CLINICIAN,
    "RESEARCHER": Role.RESEARCHER,
}


def normalize_role(raw_role: str | Role | None) -> Role:
    """Normalizes persisted user role strings cleanly without permitting escalation."""
    if isinstance(raw_role, Role):
        return raw_role
    cleaned = str(raw_role or "CLINICIAN").strip().upper()
    return _LEGACY_ROLE_MAP.get(cleaned, Role.CLINICIAN)


def get_permissions_for_role(raw_role: str | Role | None) -> list[str]:
    role = normalize_role(raw_role)
    return sorted(ROLE_PERMISSIONS.get(role, frozenset()))


def has_permissions(raw_role: str | Role | None, required: Iterable[str]) -> bool:
    role = normalize_role(raw_role)
    granted = ROLE_PERMISSIONS.get(role, frozenset())
    return all(perm in granted for perm in required)
