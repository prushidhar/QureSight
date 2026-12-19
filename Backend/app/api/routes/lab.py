import math
import re
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response, status
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    assert_no_privilege_escalation,
    enforce_user_rate_limit,
    get_assigned_patient_ids,
    require_clinical_staff,
    require_clinician,
    require_clinician_or_admin,
    require_lab_tech,
    require_patient,
)
from app.core.config import settings
from app.core.database import get_db
from app.core.request_context import get_request_id
from app.core.security import ROLE_ADMIN, ROLE_CLINICIAN, ROLE_LAB_TECH, normalize_role
from app.models.ecg_analysis import EcgAnalysisRecord
from app.models.lab_request import LabRequest
from app.models.notification import Notification
from app.models.screening import Screening
from app.models.user import User
from app.schemas.lab import (
    AssignedPatientSummary,
    LabRequestCreate,
    LabRequestResponse,
    LabResultsUpdate,
    LabReviewRequest,
    LabSubmitRequest,
    LabValidateRequest,
)
from app.schemas.screening import ScreeningResponse
from app.services.audit_service import AuditService

router = APIRouter(
    prefix="/lab",
    tags=["Laboratory Requests & Reports"],
)

clinical_router = APIRouter(
    prefix="/clinical",
    tags=["Doctor Clinical History & Assigned Patients"],
)

SAFE_REQ_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
SAFE_PAT_ID_RE = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")


def _validate_req_id(req_id: str) -> str:
    cleaned = (req_id or "").strip()
    if not SAFE_REQ_ID_RE.match(cleaned):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Invalid lab request identifier format.",
        )
    return cleaned


def _validate_patient_id_param(patient_id: str) -> str:
    cleaned = (patient_id or "").strip()
    if not SAFE_PAT_ID_RE.match(cleaned):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Invalid patient identifier format.",
        )
    return cleaned


def _apply_headers(response: Response, headers: dict[str, str]) -> None:
    for k, v in headers.items():
        response.headers[k] = v


def _can_lab_tech_access(rec: LabRequest, user_id: int, assigned_patient_ids: set[str]) -> bool:
    return rec.assigned_lab_tech_id == user_id or (rec.patient_id in assigned_patient_ids)


def _can_doctor_access(rec: LabRequest, user_id: int, assigned_patient_ids: set[str]) -> bool:
    return rec.ordering_doctor_id == user_id or (rec.patient_id in assigned_patient_ids)


@router.post("/requests", response_model=LabRequestResponse, status_code=status.HTTP_201_CREATED)
async def create_lab_request(
    payload: LabRequestCreate,
    request: Request,
    response: Response,
    current_user: User = Depends(require_clinician_or_admin),
    db: AsyncSession = Depends(get_db),
):
    """Creates and assigns a laboratory request to a lab technician for a patient."""
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="lab_requests_write", limit=settings.RATE_LIMIT_PATIENT_RW_PER_MIN
    )
    _apply_headers(response, rl_headers)
    actor_role = normalize_role(current_user.role)

    if payload.assignedLabTechId is not None:
        tech = (await db.execute(select(User).where(User.id == payload.assignedLabTechId))).scalar_one_or_none()
        if tech is None or not tech.is_active or normalize_role(tech.role) != ROLE_LAB_TECH:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="assignedLabTechId must reference an active lab_technician (LAB_TECH) user.",
            )

    ordering_doc_id = payload.orderingDoctorId
    if actor_role == ROLE_CLINICIAN:
        ordering_doc_id = current_user.id
    elif ordering_doc_id is not None:
        doc = (await db.execute(select(User).where(User.id == ordering_doc_id))).scalar_one_or_none()
        if doc is None or not doc.is_active or normalize_role(doc.role) != ROLE_CLINICIAN:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="orderingDoctorId must reference an active doctor (CLINICIAN) user.",
            )

    req_id = f"LAB-{uuid.uuid4().hex[:8].upper()}"
    row = LabRequest(
        id=req_id,
        organization_id=getattr(current_user, "organization_id", None) or "org-default",
        patient_id=payload.patientId.strip(),
        patient_name=(payload.patientName or payload.patientId).strip(),
        test_type=payload.testType.strip(),
        status="assigned",
        assigned_lab_tech_id=payload.assignedLabTechId,
        ordering_doctor_id=ordering_doc_id,
        assigned_by_user_id=current_user.id,
        technician_notes=payload.technicianNotes.strip() if payload.technicianNotes else None,
        validation_status="pending",
        doctor_approved=False,
    )
    db.add(row)
    AuditService.record_in_transaction(
        db,
        action="LAB_REQUEST_CREATE",
        resource_type="lab_request",
        resource_id=req_id,
        outcome="SUCCESS",
        http_status=status.HTTP_201_CREATED,
        actor_user_id=current_user.id,
        actor_role=actor_role,
        request_id=get_request_id(),
    )
    await db.commit()
    await db.refresh(row)
    return row


@router.get("/requests", response_model=List[LabRequestResponse])
async def list_lab_requests(
    request: Request,
    response: Response,
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=5000),
    status_filter: Optional[str] = Query(default=None, alias="status", max_length=32),
    current_user: User = Depends(require_clinical_staff),
    db: AsyncSession = Depends(get_db),
):
    """Lists assigned lab requests for Lab Technicians or ordered/assigned lab reports for Doctors."""
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="lab_requests_read", limit=settings.RATE_LIMIT_PATIENT_RW_PER_MIN
    )
    _apply_headers(response, rl_headers)

    role = normalize_role(current_user.role)
    assigned_ids = await get_assigned_patient_ids(db, current_user.id)

    if role == ROLE_LAB_TECH:
        owner_clause = (
            or_(LabRequest.assigned_lab_tech_id == current_user.id, LabRequest.patient_id.in_(assigned_ids))
            if assigned_ids
            else (LabRequest.assigned_lab_tech_id == current_user.id)
        )
    else:
        owner_clause = (
            or_(LabRequest.ordering_doctor_id == current_user.id, LabRequest.patient_id.in_(assigned_ids))
            if assigned_ids
            else (LabRequest.ordering_doctor_id == current_user.id)
        )

    stmt = select(LabRequest).where(owner_clause)
    if status_filter:
        stmt = stmt.where(LabRequest.status == status_filter.strip())
    stmt = stmt.order_by(LabRequest.created_at.desc()).offset(offset).limit(limit)
    rows = list((await db.execute(stmt)).scalars().all())

    await AuditService.record_standalone(
        action="LAB_REQUEST_LIST",
        resource_type="lab_request",
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=role,
        request_id=get_request_id(),
        detail_code=f"count_{len(rows)}",
    )
    return rows


@router.get("/my-reports", response_model=List[LabRequestResponse])
async def list_patient_lab_reports(
    request: Request,
    response: Response,
    current_user: User = Depends(require_patient),
    db: AsyncSession = Depends(get_db),
):
    """Patients may view only their own doctor-approved laboratory reports."""
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="lab_patient_read", limit=settings.RATE_LIMIT_PATIENT_RW_PER_MIN
    )
    _apply_headers(response, rl_headers)

    linked_patient_id = (current_user.patient_id or "").strip()
    if not linked_patient_id:
        return []

    rows = list(
        (
            await db.execute(
                select(LabRequest)
                .where(
                    LabRequest.patient_id == linked_patient_id,
                    LabRequest.doctor_approved.is_(True),
                )
                .order_by(LabRequest.created_at.desc())
                .limit(100)
            )
        )
        .scalars()
        .all()
    )
    await AuditService.record_standalone(
        action="LAB_PATIENT_LIST",
        resource_type="lab_request",
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=normalize_role(current_user.role),
        request_id=get_request_id(),
        detail_code=f"count_{len(rows)}",
    )
    return rows


@router.get("/my-reports/{request_id}", response_model=LabRequestResponse)
async def get_patient_lab_report(
    request_id: str,
    request: Request,
    current_user: User = Depends(require_patient),
    db: AsyncSession = Depends(get_db),
):
    clean_id = _validate_req_id(request_id)
    row = (await db.execute(select(LabRequest).where(LabRequest.id == clean_id))).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Laboratory report not found.")
    linked_patient_id = (current_user.patient_id or "").strip()
    if not (linked_patient_id and row.patient_id == linked_patient_id and row.doctor_approved):
        await AuditService.record_standalone(
            action="LAB_PATIENT_READ",
            resource_type="lab_request",
            resource_id=clean_id,
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=current_user.id,
            actor_role=normalize_role(current_user.role),
            request_id=get_request_id(),
            detail_code="not_owner_or_not_approved",
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: laboratory report is not linked to your account or pending doctor approval.",
        )
    return row


@router.get("/requests/{request_id}", response_model=LabRequestResponse)
async def get_lab_request(
    request_id: str,
    request: Request,
    current_user: User = Depends(require_clinical_staff),
    db: AsyncSession = Depends(get_db),
):
    clean_id = _validate_req_id(request_id)
    row = (await db.execute(select(LabRequest).where(LabRequest.id == clean_id))).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Laboratory request not found.")

    role = normalize_role(current_user.role)
    assigned_ids = await get_assigned_patient_ids(db, current_user.id)
    allowed = (
        _can_lab_tech_access(row, current_user.id, assigned_ids)
        if role == ROLE_LAB_TECH
        else _can_doctor_access(row, current_user.id, assigned_ids)
    )
    if not allowed:
        await AuditService.record_standalone(
            action="LAB_REQUEST_READ",
            resource_type="lab_request",
            resource_id=clean_id,
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=current_user.id,
            actor_role=role,
            request_id=get_request_id(),
            detail_code="assignment_denied",
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: you are not assigned to this laboratory request.",
        )
    return row


@router.patch("/requests/{request_id}/results", response_model=LabRequestResponse)
async def update_lab_results(
    request_id: str,
    payload: LabResultsUpdate,
    request: Request,
    response: Response,
    current_user: User = Depends(require_lab_tech),
    db: AsyncSession = Depends(get_db),
):
    """Assigned Lab Technician enters or updates permitted laboratory results."""
    clean_id = _validate_req_id(request_id)
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="lab_requests_write", limit=settings.RATE_LIMIT_PATIENT_RW_PER_MIN
    )
    _apply_headers(response, rl_headers)
    role = normalize_role(current_user.role)

    try:
        assert_no_privilege_escalation(payload.model_extra)
        if payload.model_extra and (
            "doctorApproved" in payload.model_extra
            or "doctor_approved" in payload.model_extra
            or "orderingDoctorId" in payload.model_extra
            or "ordering_doctor_id" in payload.model_extra
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Lab Technicians cannot modify doctor approval or ordering doctor fields.",
            )
    except HTTPException:
        await AuditService.record_standalone(
            action="ROLE_ESCALATION_ATTEMPT",
            resource_type="lab_request",
            resource_id=clean_id,
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=current_user.id,
            actor_role=role,
            request_id=get_request_id(),
            detail_code="lab_result_forbidden_field",
        )
        raise

    row = (await db.execute(select(LabRequest).where(LabRequest.id == clean_id))).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Laboratory request not found.")

    assigned_ids = await get_assigned_patient_ids(db, current_user.id)
    if not _can_lab_tech_access(row, current_user.id, assigned_ids):
        await AuditService.record_standalone(
            action="LAB_RESULTS_UPDATE",
            resource_type="lab_request",
            resource_id=clean_id,
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=current_user.id,
            actor_role=role,
            request_id=get_request_id(),
            detail_code="assignment_denied",
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: you are not assigned to this laboratory request.",
        )

    if row.status == "reviewed" or row.doctor_approved:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Locked: doctor-reviewed laboratory records cannot be modified by Lab Technicians.",
        )

    row.lab_results_json = dict(payload.labResults or {})
    if payload.technicianNotes is not None:
        row.technician_notes = payload.technicianNotes.strip() or None
    if payload.datasetId is not None:
        row.dataset_id = payload.datasetId
    if payload.ecgAnalysisId is not None:
        row.ecg_analysis_id = payload.ecgAnalysisId.strip() or None
    row.status = "in_progress"
    row.validation_status = "pending"

    db.add(row)
    AuditService.record_in_transaction(
        db,
        action="LAB_RESULTS_UPDATE",
        resource_type="lab_request",
        resource_id=clean_id,
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=role,
        request_id=get_request_id(),
    )
    await db.commit()
    await db.refresh(row)
    return row


@router.post("/requests/{request_id}/validate", response_model=LabRequestResponse)
async def validate_lab_data(
    request_id: str,
    payload: LabValidateRequest,
    request: Request,
    response: Response,
    current_user: User = Depends(require_lab_tech),
    db: AsyncSession = Depends(get_db),
):
    """Validates entered laboratory metrics (completeness, finite numeric bounds) prior to doctor submission."""
    clean_id = _validate_req_id(request_id)
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="lab_requests_write", limit=settings.RATE_LIMIT_PATIENT_RW_PER_MIN
    )
    _apply_headers(response, rl_headers)
    role = normalize_role(current_user.role)

    row = (await db.execute(select(LabRequest).where(LabRequest.id == clean_id))).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Laboratory request not found.")

    assigned_ids = await get_assigned_patient_ids(db, current_user.id)
    if not _can_lab_tech_access(row, current_user.id, assigned_ids):
        await AuditService.record_standalone(
            action="LAB_DATA_VALIDATE",
            resource_type="lab_request",
            resource_id=clean_id,
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=current_user.id,
            actor_role=role,
            request_id=get_request_id(),
            detail_code="assignment_denied",
        )
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not assigned to this laboratory request.")

    results = row.lab_results_json or {}
    issues: list[str] = []
    if not results:
        issues.append("No laboratory result measurements entered.")
    for k, v in results.items():
        if v is None or v == "":
            issues.append(f"Empty value for '{k}'.")
        elif isinstance(v, (int, float)) and not isinstance(v, bool):
            if not math.isfinite(float(v)) or float(v) < 0:
                issues.append(f"Out-of-range or non-finite value for '{k}'.")

    if issues:
        row.validation_status = "flagged"
        row.validation_notes = "; ".join(issues)
    else:
        row.validation_status = "valid"
        row.validation_notes = (payload.validationNotes or "All laboratory parameters validated.").strip()
        if row.status in ("assigned", "in_progress"):
            row.status = "validated"

    db.add(row)
    AuditService.record_in_transaction(
        db,
        action="LAB_DATA_VALIDATE",
        resource_type="lab_request",
        resource_id=clean_id,
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=role,
        request_id=get_request_id(),
        detail_code=f"validation_{row.validation_status}",
    )
    await db.commit()
    await db.refresh(row)
    return row


@router.post("/requests/{request_id}/submit", response_model=LabRequestResponse)
async def submit_lab_report_to_doctor(
    request_id: str,
    payload: LabSubmitRequest,
    request: Request,
    response: Response,
    current_user: User = Depends(require_lab_tech),
    db: AsyncSession = Depends(get_db),
):
    """Submits a validated laboratory report to the assigned/ordering doctor."""
    clean_id = _validate_req_id(request_id)
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="lab_requests_write", limit=settings.RATE_LIMIT_PATIENT_RW_PER_MIN
    )
    _apply_headers(response, rl_headers)
    role = normalize_role(current_user.role)

    row = (await db.execute(select(LabRequest).where(LabRequest.id == clean_id))).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Laboratory request not found.")

    assigned_ids = await get_assigned_patient_ids(db, current_user.id)
    if not _can_lab_tech_access(row, current_user.id, assigned_ids):
        await AuditService.record_standalone(
            action="LAB_REPORT_SUBMIT",
            resource_type="lab_request",
            resource_id=clean_id,
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=current_user.id,
            actor_role=role,
            request_id=get_request_id(),
            detail_code="assignment_denied",
        )
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not assigned to this laboratory request.")

    if row.validation_status != "valid" or not row.lab_results_json:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Laboratory data must be entered and validated before submitting to a doctor.",
        )

    if payload.orderingDoctorId is not None:
        doc = (await db.execute(select(User).where(User.id == payload.orderingDoctorId))).scalar_one_or_none()
        if doc is None or not doc.is_active or normalize_role(doc.role) != ROLE_CLINICIAN:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Target doctor must be an active doctor (CLINICIAN) account.",
            )
        row.ordering_doctor_id = payload.orderingDoctorId

    if payload.technicianNotes is not None:
        row.technician_notes = payload.technicianNotes.strip() or None
    row.status = "submitted_to_doctor"
    row.submitted_at = datetime.now(timezone.utc)
    db.add(row)

    if row.ordering_doctor_id is not None:
        db.add(
            Notification(
                id=f"notif-{uuid.uuid4().hex[:8]}",
                user_id=row.ordering_doctor_id,
                title=f"Lab Report Submitted: {row.patient_id}",
                category="lab_report",
                message=f"Validated {row.test_type} results ({row.id}) are ready for clinical review.",
                action_url="/doctor",
            )
        )

    AuditService.record_in_transaction(
        db,
        action="LAB_REPORT_SUBMIT",
        resource_type="lab_request",
        resource_id=clean_id,
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=role,
        request_id=get_request_id(),
    )
    await db.commit()
    await db.refresh(row)
    return row


@router.post("/requests/{request_id}/review", response_model=LabRequestResponse)
async def review_submitted_lab_report(
    request_id: str,
    payload: LabReviewRequest,
    request: Request,
    response: Response,
    current_user: User = Depends(require_clinician),
    db: AsyncSession = Depends(get_db),
):
    """Doctor reviews and optionally approves a submitted laboratory report for patient visibility."""
    clean_id = _validate_req_id(request_id)
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="lab_requests_write", limit=settings.RATE_LIMIT_PATIENT_RW_PER_MIN
    )
    _apply_headers(response, rl_headers)
    role = normalize_role(current_user.role)

    row = (await db.execute(select(LabRequest).where(LabRequest.id == clean_id))).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Laboratory request not found.")

    assigned_ids = await get_assigned_patient_ids(db, current_user.id)
    if not _can_doctor_access(row, current_user.id, assigned_ids):
        await AuditService.record_standalone(
            action="LAB_REPORT_REVIEW",
            resource_type="lab_request",
            resource_id=clean_id,
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=current_user.id,
            actor_role=role,
            request_id=get_request_id(),
            detail_code="assignment_denied",
        )
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized to review this lab report.")

    row.status = "reviewed"
    row.doctor_approved = bool(payload.doctorApproved)
    row.approved_by_user_id = current_user.id if row.doctor_approved else None
    row.reviewed_at = datetime.now(timezone.utc)
    if payload.doctorReviewNotes is not None:
        row.doctor_review_notes = payload.doctorReviewNotes.strip() or None

    db.add(row)
    AuditService.record_in_transaction(
        db,
        action="LAB_REPORT_REVIEW",
        resource_type="lab_request",
        resource_id=clean_id,
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=role,
        request_id=get_request_id(),
        detail_code=f"approved_{row.doctor_approved}",
    )
    await db.commit()
    await db.refresh(row)
    return row


@clinical_router.get("/patients", response_model=List[AssignedPatientSummary])
async def list_doctor_assigned_patients(
    request: Request,
    response: Response,
    current_user: User = Depends(require_clinician),
    db: AsyncSession = Depends(get_db),
):
    """Returns patients owned by or explicitly assigned to the authenticated doctor."""
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="clinical_patients_read", limit=settings.RATE_LIMIT_PATIENT_RW_PER_MIN
    )
    _apply_headers(response, rl_headers)

    assigned_ids = await get_assigned_patient_ids(db, current_user.id)
    scr_clause = (
        or_(Screening.user_id == current_user.id, Screening.patient_id.in_(assigned_ids))
        if assigned_ids
        else (Screening.user_id == current_user.id)
    )
    screenings = list(
        (await db.execute(select(Screening).where(scr_clause).order_by(Screening.created_at.desc()))).scalars().all()
    )

    lab_clause = (
        or_(LabRequest.ordering_doctor_id == current_user.id, LabRequest.patient_id.in_(assigned_ids))
        if assigned_ids
        else (LabRequest.ordering_doctor_id == current_user.id)
    )
    lab_rows = list((await db.execute(select(LabRequest).where(lab_clause))).scalars().all())

    ecg_clause = (
        or_(EcgAnalysisRecord.user_id == current_user.id, EcgAnalysisRecord.patient_id.in_(assigned_ids))
        if assigned_ids
        else (EcgAnalysisRecord.user_id == current_user.id)
    )
    ecg_rows = list((await db.execute(select(EcgAnalysisRecord).where(ecg_clause))).scalars().all())

    by_patient: Dict[str, AssignedPatientSummary] = {}
    for pid in sorted(assigned_ids):
        by_patient[pid] = AssignedPatientSummary(patientId=pid, assignmentSource="admin_assigned")

    for s in screenings:
        pid = s.patient_id
        entry = by_patient.get(pid) or AssignedPatientSummary(patientId=pid, assignmentSource="clinician_owned")
        if not entry.patientName and s.patient_name:
            entry.patientName = s.patient_name
        if not entry.latestRiskLevel:
            entry.latestRiskLevel = s.risk_level
        entry.screeningsCount += 1
        by_patient[pid] = entry

    for lr in lab_rows:
        pid = lr.patient_id
        entry = by_patient.get(pid) or AssignedPatientSummary(patientId=pid, assignmentSource="ordered_lab")
        if not entry.patientName and lr.patient_name:
            entry.patientName = lr.patient_name
        entry.labReportsCount += 1
        by_patient[pid] = entry

    for er in ecg_rows:
        if not er.patient_id:
            continue
        pid = er.patient_id
        entry = by_patient.get(pid) or AssignedPatientSummary(patientId=pid, assignmentSource="ecg_owned")
        entry.ecgReportsCount += 1
        by_patient[pid] = entry

    return list(by_patient.values())


@clinical_router.get("/patients/{patient_id}/history")
async def get_patient_medical_history(
    patient_id: str,
    request: Request,
    response: Response,
    current_user: User = Depends(require_clinician),
    db: AsyncSession = Depends(get_db),
):
    """Returns full medical history (screenings, lab reports, ECG analyses) for an assigned/owned patient."""
    clean_pid = _validate_patient_id_param(patient_id)
    rl_headers = await enforce_user_rate_limit(
        request, current_user, bucket_name="clinical_history_read", limit=settings.RATE_LIMIT_PATIENT_RW_PER_MIN
    )
    _apply_headers(response, rl_headers)
    role = normalize_role(current_user.role)

    assigned_ids = await get_assigned_patient_ids(db, current_user.id)
    is_assigned = clean_pid in assigned_ids

    scr_conds = [Screening.patient_id == clean_pid]
    if not is_assigned:
        scr_conds.append(Screening.user_id == current_user.id)
    scr_rows = list(
        (await db.execute(select(Screening).where(*scr_conds).order_by(Screening.created_at.desc()))).scalars().all()
    )

    lab_conds = [LabRequest.patient_id == clean_pid]
    if not is_assigned:
        lab_conds.append(LabRequest.ordering_doctor_id == current_user.id)
    lab_rows = list(
        (await db.execute(select(LabRequest).where(*lab_conds).order_by(LabRequest.created_at.desc()))).scalars().all()
    )

    ecg_conds = [EcgAnalysisRecord.patient_id == clean_pid]
    if not is_assigned:
        ecg_conds.append(EcgAnalysisRecord.user_id == current_user.id)
    ecg_rows = list(
        (await db.execute(select(EcgAnalysisRecord).where(*ecg_conds).order_by(EcgAnalysisRecord.created_at.desc()))).scalars().all()
    )

    if not is_assigned and not scr_rows and not lab_rows and not ecg_rows:
        await AuditService.record_standalone(
            action="CLINICAL_HISTORY_READ",
            resource_type="patient_history",
            resource_id=clean_pid,
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=current_user.id,
            actor_role=role,
            request_id=get_request_id(),
            detail_code="not_assigned_patient",
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: this patient is not assigned to your care.",
        )

    await AuditService.record_standalone(
        action="CLINICAL_HISTORY_READ",
        resource_type="patient_history",
        resource_id=clean_pid,
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=role,
        request_id=get_request_id(),
    )
    return {
        "patientId": clean_pid,
        "screenings": [ScreeningResponse.model_validate(s).model_dump(by_alias=True, mode="json") for s in scr_rows],
        "labReports": [LabRequestResponse.model_validate(r).model_dump(by_alias=True, mode="json") for r in lab_rows],
        "ecgReports": [
            {
                "id": e.id,
                "recordId": e.record_id,
                "predictedRhythm": e.predicted_rhythm,
                "isAbnormal": e.is_abnormal,
                "riskScore": float(e.risk_score),
                "confidencePct": float(e.confidence_pct),
                "heartRateBpm": e.heart_rate_bpm,
                "doctorApproved": e.doctor_approved,
                "createdAt": e.created_at.isoformat() if e.created_at else None,
            }
            for e in ecg_rows
        ],
    }
