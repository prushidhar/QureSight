"""
Role-Based Access Control (RBAC) Matrix and Authorization Policy for QureSight.

Exactly four access levels are enforced across backend APIs and portals:
  1. doctor          (canonical DB key: CLINICIAN)
  2. lab_technician  (canonical DB key: LAB_TECH)
  3. patient         (canonical DB key: PATIENT)
  4. admin           (canonical DB key: ADMIN)
"""

from __future__ import annotations

from enum import Enum
from typing import FrozenSet, Iterable

from app.core.security import (
    ROLE_ADMIN,
    ROLE_CLINICIAN,
    ROLE_LAB_TECH,
    ROLE_PATIENT,
    normalize_role as _normalize_role_str,
)


class Role(str, Enum):
    ADMIN = ROLE_ADMIN
    CLINICIAN = ROLE_CLINICIAN
    LAB_TECH = ROLE_LAB_TECH
    PATIENT = ROLE_PATIENT


class Permission:
    # Doctor / Clinical Screening, Prediction & Approval
    SCREENING_READ_ASSIGNED = "screening:read_assigned"
    SCREENING_READ_OWN_APPROVED = "screening:read_own_approved"
    SCREENING_CREATE = "screening:create"
    SCREENING_UPDATE_CLINICAL = "screening:update_clinical"
    SCREENING_APPROVE = "screening:approve"
    SCREENING_DELETE_OWN = "screening:delete_own"
    SCREENING_EXPORT_ASSIGNED = "screening:export_assigned"
    SCREENING_EXPORT_OWN_APPROVED = "screening:export_own_approved"
    INFERENCE_RUN = "inference:run"
    CLINICAL_HISTORY_READ = "clinical:history:read"

    # Laboratory Requests, Results & CSV Datasets
    LAB_REQUEST_CREATE = "lab:request:create"
    LAB_REQUEST_READ_ASSIGNED = "lab:request:read_assigned"
    LAB_RESULT_WRITE = "lab:result:write"
    LAB_DATA_VALIDATE = "lab:data:validate"
    LAB_REPORT_SUBMIT = "lab:report:submit"
    LAB_REPORT_REVIEW = "lab:report:review"
    LAB_REPORT_READ_OWN_APPROVED = "lab:report:read_own_approved"
    DATASET_READ_ASSIGNED = "dataset:read_assigned"
    DATASET_UPLOAD = "dataset:upload"
    DATASET_UPDATE_OWN = "dataset:update_own"
    DATASET_EXPORT_ASSIGNED = "dataset:export_assigned"
    DATASET_DELETE_OWN = "dataset:delete_own"

    # ECG Reports & Intake
    ECG_READ_ASSIGNED = "ecg:read_assigned"
    ECG_ANALYZE = "ecg:analyze"
    ECG_APPROVE = "ecg:approve"
    ECG_EXPORT_ASSIGNED = "ecg:export_assigned"
    ECG_READ_OWN_APPROVED = "ecg:read_own_approved"
    ECG_EXPORT_OWN_APPROVED = "ecg:export_own_approved"

    # Patient Self-Service Profile
    PROFILE_READ_OWN = "profile:read_own"
    PROFILE_UPDATE_OWN = "profile:update_own"

    # Admin Governance, Security & Performance Monitoring
    ADMIN_USERS_READ = "admin:users:read"
    ADMIN_USERS_CREATE = "admin:users:create"
    ADMIN_USERS_MANAGE = "admin:users:manage"
    ADMIN_ASSIGNMENTS_MANAGE = "admin:assignments:manage"
    ADMIN_AUDIT_READ = "admin:audit:read"
    ADMIN_SECURITY_EVENTS_READ = "admin:security_events:read"
    ADMIN_SETTINGS_MANAGE = "admin:settings:manage"
    ADMIN_PERFORMANCE_READ = "admin:performance:read"


ROLE_PERMISSIONS: dict[Role, FrozenSet[str]] = {
    Role.CLINICIAN: frozenset(
        {
            Permission.SCREENING_READ_ASSIGNED,
            Permission.SCREENING_CREATE,
            Permission.SCREENING_UPDATE_CLINICAL,
            Permission.SCREENING_APPROVE,
            Permission.SCREENING_DELETE_OWN,
            Permission.SCREENING_EXPORT_ASSIGNED,
            Permission.INFERENCE_RUN,
            Permission.CLINICAL_HISTORY_READ,
            Permission.LAB_REQUEST_CREATE,
            Permission.LAB_REQUEST_READ_ASSIGNED,
            Permission.LAB_REPORT_REVIEW,
            Permission.DATASET_READ_ASSIGNED,
            Permission.DATASET_UPLOAD,
            Permission.DATASET_UPDATE_OWN,
            Permission.DATASET_EXPORT_ASSIGNED,
            Permission.DATASET_DELETE_OWN,
            Permission.ECG_READ_ASSIGNED,
            Permission.ECG_ANALYZE,
            Permission.ECG_APPROVE,
            Permission.ECG_EXPORT_ASSIGNED,
            Permission.PROFILE_READ_OWN,
            Permission.PROFILE_UPDATE_OWN,
        }
    ),
    Role.LAB_TECH: frozenset(
        {
            Permission.SCREENING_READ_ASSIGNED,
            Permission.SCREENING_CREATE,
            Permission.LAB_REQUEST_READ_ASSIGNED,
            Permission.LAB_RESULT_WRITE,
            Permission.LAB_DATA_VALIDATE,
            Permission.LAB_REPORT_SUBMIT,
            Permission.DATASET_READ_ASSIGNED,
            Permission.DATASET_UPLOAD,
            Permission.DATASET_UPDATE_OWN,
            Permission.ECG_READ_ASSIGNED,
            Permission.ECG_ANALYZE,
            Permission.PROFILE_READ_OWN,
            Permission.PROFILE_UPDATE_OWN,
        }
    ),
    Role.PATIENT: frozenset(
        {
            Permission.PROFILE_READ_OWN,
            Permission.PROFILE_UPDATE_OWN,
            Permission.SCREENING_READ_OWN_APPROVED,
            Permission.SCREENING_EXPORT_OWN_APPROVED,
            Permission.LAB_REPORT_READ_OWN_APPROVED,
            Permission.ECG_READ_OWN_APPROVED,
            Permission.ECG_EXPORT_OWN_APPROVED,
        }
    ),
    Role.ADMIN: frozenset(
        {
            Permission.PROFILE_READ_OWN,
            Permission.PROFILE_UPDATE_OWN,
            Permission.LAB_REQUEST_CREATE,
            Permission.ADMIN_USERS_READ,
            Permission.ADMIN_USERS_CREATE,
            Permission.ADMIN_USERS_MANAGE,
            Permission.ADMIN_ASSIGNMENTS_MANAGE,
            Permission.ADMIN_AUDIT_READ,
            Permission.ADMIN_SECURITY_EVENTS_READ,
            Permission.ADMIN_SETTINGS_MANAGE,
            Permission.ADMIN_PERFORMANCE_READ,
        }
    ),
}


def normalize_role(raw_role: str | Role | None) -> Role:
    """Normalizes persisted/alias role strings onto the canonical 4-role Enum."""
    if isinstance(raw_role, Role):
        return raw_role
    return Role(_normalize_role_str(raw_role))


def get_permissions_for_role(raw_role: str | Role | None) -> list[str]:
    role = normalize_role(raw_role)
    return sorted(ROLE_PERMISSIONS.get(role, frozenset()))


def has_permissions(raw_role: str | Role | None, required: Iterable[str]) -> bool:
    role = normalize_role(raw_role)
    granted = ROLE_PERMISSIONS.get(role, frozenset())
    return all(perm in granted for perm in required)
