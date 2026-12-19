import csv
import io
import uuid
from datetime import datetime, timezone
from typing import List, Literal, Optional
from fastapi import APIRouter, Depends, HTTPException, Path, Query, Request, Response, status
from fastapi.responses import StreamingResponse
from sqlalchemy import and_, delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    assert_no_privilege_escalation,
    enforce_user_rate_limit,
    get_assigned_patient_ids,
    require_clinical_staff,
    require_clinician,
    require_screening_reader,
)
from app.core.config import settings
from app.core.database import get_db
from app.core.request_context import get_request_id
from app.core.security import ROLE_CLINICIAN, ROLE_LAB_TECH, ROLE_PATIENT, normalize_role
from app.models.screening import Screening
from app.models.user import User
from app.schemas.screening import (
    SAFE_RECORD_ID_RE,
    ScreeningApproveRequest,
    ScreeningCreate,
    ScreeningResponse,
    ScreeningUpdate,
)
from app.services.audit_service import AuditService

router = APIRouter(
    prefix="/screenings",
    tags=["Screenings"],
)


def _apply_headers(target: Response, headers: dict[str, str]) -> None:
    for k, v in headers.items():
        target.headers[k] = v


def _build_ownership_filter(user_id: int, assigned_patient_ids: set[str]):
    if assigned_patient_ids:
        return or_(
            Screening.user_id == user_id,
            Screening.patient_id.in_(assigned_patient_ids),
        )
    return Screening.user_id == user_id


def _validate_screening_id_param(screening_id: str) -> str:
    cleaned = (screening_id or "").strip()
    if not SAFE_RECORD_ID_RE.match(cleaned):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Invalid screening identifier format.",
        )
    return cleaned


def _build_filter_conditions(
    *,
    user_id: int,
    assigned_ids: set[str],
    disease_type: Optional[str],
    risk_level: Optional[str],
    patient_id: Optional[str],
    date_from: Optional[datetime],
    date_to: Optional[datetime],
):
    if date_from and date_to and date_from > date_to:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Filter 'date_from' cannot be later than 'date_to'.",
        )
    conditions = [_build_ownership_filter(user_id, assigned_ids)]
    if disease_type:
        conditions.append(Screening.disease_type.ilike(f"%{disease_type.strip()}%"))
    if risk_level:
        conditions.append(Screening.risk_level == risk_level)
    if patient_id:
        conditions.append(Screening.patient_id == patient_id.strip())
    if date_from is not None:
        conditions.append(Screening.created_at >= date_from)
    if date_to is not None:
        conditions.append(Screening.created_at <= date_to)
    return and_(*conditions)


def _records_to_csv_bytes(records: List[Screening]) -> bytes:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "id",
            "patient_id",
            "patient_name",
            "patient_age",
            "patient_gender",
            "disease_type",
            "model_family",
            "quantum_prediction",
            "quantum_confidence",
            "classical_prediction",
            "classical_confidence",
            "risk_level",
            "risk_score",
            "top_driver",
            "created_at",
        ]
    )
    for rec in records:
        writer.writerow(
            [
                rec.id,
                rec.patient_id,
                rec.patient_name,
                rec.patient_age if rec.patient_age is not None else "",
                rec.patient_gender or "",
                rec.disease_type,
                rec.model_family or "",
                rec.quantum_prediction,
                rec.quantum_confidence,
                rec.classical_prediction,
                rec.classical_confidence,
                rec.risk_level,
                rec.risk_score if rec.risk_score is not None else "",
                rec.top_driver or "",
                rec.created_at.isoformat() if rec.created_at else "",
            ]
        )
    return buf.getvalue().encode("utf-8")


@router.get("", response_model=List[ScreeningResponse])
async def get_user_screenings(
    request: Request,
    response: Response,
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=10000),
    disease_type: Optional[str] = Query(default=None, max_length=100),
    risk_level: Optional[Literal["High", "Low", "Borderline"]] = Query(default=None),
    patient_id: Optional[str] = Query(default=None, pattern=r"^[A-Za-z0-9_.-]{1,64}$"),
    date_from: Optional[datetime] = Query(default=None),
    date_to: Optional[datetime] = Query(default=None),
    current_user: User = Depends(require_screening_reader),
    db: AsyncSession = Depends(get_db),
):
    rl_headers = await enforce_user_rate_limit(
        request,
        current_user,
        bucket_name="screenings_list",
        limit=settings.RATE_LIMIT_PATIENT_RW_PER_MIN,
    )
    _apply_headers(response, rl_headers)

    actor_role = normalize_role(current_user.role)
    if actor_role == ROLE_PATIENT:
        linked_patient_id = (current_user.patient_id or "").strip()
        if not linked_patient_id:
            await AuditService.record_standalone(
                action="SCREENING_LIST",
                resource_type="screening",
                outcome="SUCCESS",
                http_status=status.HTTP_200_OK,
                actor_user_id=current_user.id,
                actor_role=actor_role,
                request_id=get_request_id(),
                detail_code="patient_unlinked_empty",
            )
            return []
        if date_from and date_to and date_from > date_to:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Filter 'date_from' cannot be later than 'date_to'.",
            )
        conditions = [
            Screening.patient_id == linked_patient_id,
            Screening.doctor_approved.is_(True),
        ]
        if disease_type:
            conditions.append(Screening.disease_type.ilike(f"%{disease_type.strip()}%"))
        if risk_level:
            conditions.append(Screening.risk_level == risk_level)
        if date_from is not None:
            conditions.append(Screening.created_at >= date_from)
        if date_to is not None:
            conditions.append(Screening.created_at <= date_to)
        where_clause = and_(*conditions)
    else:
        assigned_ids = await get_assigned_patient_ids(db, current_user.id)
        where_clause = _build_filter_conditions(
            user_id=current_user.id,
            assigned_ids=assigned_ids,
            disease_type=disease_type,
            risk_level=risk_level,
            patient_id=patient_id,
            date_from=date_from,
            date_to=date_to,
        )
    query = (
        select(Screening)
        .where(where_clause)
        .order_by(Screening.created_at.desc())
        .offset(offset)
        .limit(limit)
    )
    result = await db.execute(query)
    records = list(result.scalars().all())

    await AuditService.record_standalone(
        action="SCREENING_LIST",
        resource_type="screening",
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=normalize_role(current_user.role),
        request_id=get_request_id(),
        detail_code=f"count_{len(records)}",
    )
    return records


@router.get("/export")
async def export_screenings(
    request: Request,
    export_format: Literal["csv", "json"] = Query(default="csv", alias="format"),
    limit: int = Query(default=100, ge=1, le=100),
    disease_type: Optional[str] = Query(default=None, max_length=100),
    risk_level: Optional[Literal["High", "Low", "Borderline"]] = Query(default=None),
    patient_id: Optional[str] = Query(default=None, pattern=r"^[A-Za-z0-9_.-]{1,64}$"),
    date_from: Optional[datetime] = Query(default=None),
    date_to: Optional[datetime] = Query(default=None),
    current_user: User = Depends(require_clinician),
    db: AsyncSession = Depends(get_db),
):
    rl_headers = await enforce_user_rate_limit(
        request,
        current_user,
        bucket_name="screenings_export",
        limit=settings.RATE_LIMIT_EXPORT_PER_MIN,
    )

    assigned_ids = await get_assigned_patient_ids(db, current_user.id)
    where_clause = _build_filter_conditions(
        user_id=current_user.id,
        assigned_ids=assigned_ids,
        disease_type=disease_type,
        risk_level=risk_level,
        patient_id=patient_id,
        date_from=date_from,
        date_to=date_to,
    )
    query = (
        select(Screening)
        .where(where_clause)
        .order_by(Screening.created_at.desc())
        .limit(limit)
    )
    records = list((await db.execute(query)).scalars().all())

    await AuditService.record_standalone(
        action="SCREENING_EXPORT",
        resource_type="screening_export",
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=normalize_role(current_user.role),
        request_id=get_request_id(),
        detail_code=f"format_{export_format}_count_{len(records)}",
    )

    if export_format == "json":
        payload = [ScreeningResponse.model_validate(r).model_dump(mode="json", by_alias=True) for r in records]
        from fastapi.responses import JSONResponse

        resp = JSONResponse(content={"records": payload, "count": len(payload)}, headers=rl_headers)
        resp.headers["Content-Disposition"] = 'attachment; filename="quresight_screenings_export.json"'
        return resp

    csv_bytes = _records_to_csv_bytes(records)
    headers = {
        **rl_headers,
        "Content-Disposition": 'attachment; filename="quresight_screenings_export.csv"',
    }
    return StreamingResponse(io.BytesIO(csv_bytes), media_type="text/csv; charset=utf-8", headers=headers)


@router.get("/{screening_id}", response_model=ScreeningResponse)
async def get_screening_by_id(
    screening_id: str,
    request: Request,
    response: Response,
    current_user: User = Depends(require_screening_reader),
    db: AsyncSession = Depends(get_db),
):
    clean_id = _validate_screening_id_param(screening_id)
    rl_headers = await enforce_user_rate_limit(
        request,
        current_user,
        bucket_name="screenings_read",
        limit=settings.RATE_LIMIT_PATIENT_RW_PER_MIN,
    )
    _apply_headers(response, rl_headers)

    result = await db.execute(select(Screening).where(Screening.id == clean_id))
    record = result.scalar_one_or_none()
    if record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Screening record not found.")

    actor_role = normalize_role(current_user.role)
    denial_code = "ownership_denied"
    if actor_role == ROLE_PATIENT:
        linked_patient_id = (current_user.patient_id or "").strip()
        if linked_patient_id and record.patient_id == linked_patient_id and not record.doctor_approved:
            is_authorized = False
            denial_code = "not_doctor_approved"
        else:
            is_authorized = bool(linked_patient_id and record.patient_id == linked_patient_id and record.doctor_approved)
    else:
        assigned_ids = await get_assigned_patient_ids(db, current_user.id)
        is_authorized = record.user_id == current_user.id or record.patient_id in assigned_ids

    if not is_authorized:
        await AuditService.record_standalone(
            action="SCREENING_READ",
            resource_type="screening",
            resource_id=clean_id,
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=current_user.id,
            actor_role=normalize_role(current_user.role),
            request_id=get_request_id(),
            detail_code=denial_code,
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "Access denied: prediction result is pending doctor review and approval."
                if denial_code == "not_doctor_approved"
                else "Access denied: you are not authorized to view this patient screening record."
            ),
        )

    await AuditService.record_standalone(
        action="SCREENING_READ",
        resource_type="screening",
        resource_id=clean_id,
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=normalize_role(current_user.role),
        request_id=get_request_id(),
    )
    return record


@router.get("/{screening_id}/export")
async def export_single_screening(
    screening_id: str,
    request: Request,
    export_format: Literal["csv", "json"] = Query(default="csv", alias="format"),
    current_user: User = Depends(require_screening_reader),
    db: AsyncSession = Depends(get_db),
):
    clean_id = _validate_screening_id_param(screening_id)
    actor_role = normalize_role(current_user.role)
    if actor_role == ROLE_LAB_TECH:
        await AuditService.record_standalone(
            action="ACCESS_DENIED",
            resource_type="screening_export",
            resource_id=clean_id,
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=current_user.id,
            actor_role=actor_role,
            request_id=get_request_id(),
            detail_code="lab_tech_export_forbidden",
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: Lab Technicians cannot export clinical reports.",
        )

    rl_headers = await enforce_user_rate_limit(
        request,
        current_user,
        bucket_name="screenings_export",
        limit=settings.RATE_LIMIT_EXPORT_PER_MIN,
    )

    result = await db.execute(select(Screening).where(Screening.id == clean_id))
    record = result.scalar_one_or_none()
    if record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Screening record not found.")

    denial_code = "ownership_denied"
    if actor_role == ROLE_PATIENT:
        linked_patient_id = (current_user.patient_id or "").strip()
        if linked_patient_id and record.patient_id == linked_patient_id and not record.doctor_approved:
            is_authorized = False
            denial_code = "not_doctor_approved"
        else:
            is_authorized = bool(linked_patient_id and record.patient_id == linked_patient_id and record.doctor_approved)
    else:
        assigned_ids = await get_assigned_patient_ids(db, current_user.id)
        is_authorized = record.user_id == current_user.id or record.patient_id in assigned_ids

    if not is_authorized:
        await AuditService.record_standalone(
            action="SCREENING_EXPORT",
            resource_type="screening",
            resource_id=clean_id,
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=current_user.id,
            actor_role=normalize_role(current_user.role),
            request_id=get_request_id(),
            detail_code=denial_code,
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "Access denied: prediction result is pending doctor review and approval."
                if denial_code == "not_doctor_approved"
                else "Access denied: you are not authorized to export this patient screening record."
            ),
        )

    await AuditService.record_standalone(
        action="SCREENING_EXPORT",
        resource_type="screening",
        resource_id=clean_id,
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=normalize_role(current_user.role),
        request_id=get_request_id(),
        detail_code=f"format_{export_format}",
    )

    if export_format == "json":
        from fastapi.responses import JSONResponse

        payload = ScreeningResponse.model_validate(record).model_dump(mode="json", by_alias=True)
        resp = JSONResponse(content=payload, headers=rl_headers)
        resp.headers["Content-Disposition"] = f'attachment; filename="{clean_id}.json"'
        return resp

    csv_bytes = _records_to_csv_bytes([record])
    return StreamingResponse(
        io.BytesIO(csv_bytes),
        media_type="text/csv; charset=utf-8",
        headers={**rl_headers, "Content-Disposition": f'attachment; filename="{clean_id}.csv"'},
    )


@router.get("/{screening_id}/report")
async def get_screening_report_payload(
    screening_id: str,
    request: Request,
    response: Response,
    current_user: User = Depends(require_screening_reader),
    db: AsyncSession = Depends(get_db),
):
    """Returns authorized single-record report context (including ECG fields when present)."""
    clean_id = _validate_screening_id_param(screening_id)
    rl_headers = await enforce_user_rate_limit(
        request,
        current_user,
        bucket_name="screenings_export",
        limit=settings.RATE_LIMIT_EXPORT_PER_MIN,
    )
    _apply_headers(response, rl_headers)

    result = await db.execute(select(Screening).where(Screening.id == clean_id))
    record = result.scalar_one_or_none()
    if record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Screening record not found.")

    actor_role = normalize_role(current_user.role)
    denial_code = "ownership_denied"
    if actor_role == ROLE_PATIENT:
        linked_patient_id = (current_user.patient_id or "").strip()
        if linked_patient_id and record.patient_id == linked_patient_id and not record.doctor_approved:
            is_authorized = False
            denial_code = "not_doctor_approved"
        else:
            is_authorized = bool(linked_patient_id and record.patient_id == linked_patient_id and record.doctor_approved)
    else:
        assigned_ids = await get_assigned_patient_ids(db, current_user.id)
        is_authorized = record.user_id == current_user.id or record.patient_id in assigned_ids

    if not is_authorized:
        await AuditService.record_standalone(
            action="SCREENING_REPORT_READ",
            resource_type="screening_report",
            resource_id=clean_id,
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=current_user.id,
            actor_role=actor_role,
            request_id=get_request_id(),
            detail_code=denial_code,
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "Access denied: prediction result is pending doctor review and approval."
                if denial_code == "not_doctor_approved"
                else "Access denied: you are not authorized to access this report."
            ),
        )

    await AuditService.record_standalone(
        action="SCREENING_REPORT_READ",
        resource_type="screening_report",
        resource_id=clean_id,
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=actor_role,
        request_id=get_request_id(),
    )
    base = ScreeningResponse.model_validate(record).model_dump(by_alias=True, mode="json")
    return {
        "success": True,
        "research_disclaimer": (
            "Decision-support and research/demo output; not a standalone clinical diagnosis."
        ),
        "screening": base,
        "ecg_context": (record.input_features or {}).get("ecg_context") if isinstance(record.input_features, dict) else None,
    }


@router.post("", response_model=ScreeningResponse, status_code=status.HTTP_201_CREATED)
async def create_screening(
    payload: ScreeningCreate,
    request: Request,
    response: Response,
    current_user: User = Depends(require_clinical_staff),
    db: AsyncSession = Depends(get_db),
):
    rl_headers = await enforce_user_rate_limit(
        request,
        current_user,
        bucket_name="screenings_write",
        limit=settings.RATE_LIMIT_PATIENT_RW_PER_MIN,
    )
    _apply_headers(response, rl_headers)

    role = normalize_role(current_user.role)
    try:
        assert_no_privilege_escalation(payload.model_extra)
    except HTTPException:
        await AuditService.record_standalone(
            action="ROLE_ESCALATION_ATTEMPT",
            resource_type="screening",
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=current_user.id,
            actor_role=role,
            request_id=get_request_id(),
            detail_code="screening_owner_override_attempt",
        )
        raise

    record_id = payload.id or f"QS-{uuid.uuid4().hex[:8].upper()}"
    patient_id = payload.patientId or record_id

    existing = (await db.execute(select(Screening).where(Screening.id == record_id))).scalar_one_or_none()
    if existing is not None:
        if existing.user_id != current_user.id:
            await AuditService.record_standalone(
                action="SCREENING_CREATE",
                resource_type="screening",
                resource_id=record_id,
                outcome="DENIED",
                http_status=status.HTTP_403_FORBIDDEN,
                actor_user_id=current_user.id,
                actor_role=role,
                request_id=get_request_id(),
                detail_code="record_id_owned_by_other_user",
            )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied: screening identifier belongs to another clinician.",
            )
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A screening record with this identifier already exists.",
        )

    if role == ROLE_LAB_TECH and payload.doctorApproved is True:
        await AuditService.record_standalone(
            action="ROLE_ESCALATION_ATTEMPT",
            resource_type="screening",
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=current_user.id,
            actor_role=role,
            request_id=get_request_id(),
            detail_code="lab_tech_cannot_approve_screening",
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Lab Technicians cannot doctor-approve screening predictions.",
        )

    is_doctor_approved = (
        False
        if role == ROLE_LAB_TECH
        else (True if payload.doctorApproved is None else bool(payload.doctorApproved))
    )
    approved_by = current_user.id if (role == ROLE_CLINICIAN and is_doctor_approved) else None
    approved_at = datetime.now(timezone.utc) if (role == ROLE_CLINICIAN and is_doctor_approved) else None

    new_screening = Screening(
        id=record_id,
        user_id=current_user.id,
        patient_id=patient_id,
        patient_name=payload.patientName or patient_id,
        patient_age=payload.patientAge,
        patient_gender=payload.patientGender,
        disease_type=payload.diseaseType or "Breast Cytology (Fine Needle Aspirate)",
        model_family=payload.modelFamily or "aegis_classical_v1",
        execution_mode=payload.executionMode or "simulator",
        quantum_prediction=payload.quantumPrediction,
        quantum_confidence=payload.quantumConfidence,
        classical_prediction=payload.classicalPrediction,
        classical_confidence=payload.classicalConfidence,
        risk_level=payload.riskLevel,
        risk_score=payload.riskScore,
        morphometric_index=payload.morphometricIndex,
        top_driver=payload.topDriver,
        quantum_execution_time_ms=payload.quantumExecutionTimeMs,
        classical_execution_time_ms=payload.classicalExecutionTimeMs,
        input_features=payload.inputFeatures,
        gate_attributions=payload.gateAttributions,
        shap_attributions=payload.shapAttributions,
        hardware_receipt=payload.hardwareReceipt,
        ai_synthesis=payload.aiSynthesis,
        clinical_note=payload.clinicalNote,
        doctor_approved=is_doctor_approved,
        approved_by_user_id=approved_by,
        approved_at=approved_at,
    )
    db.add(new_screening)
    AuditService.record_in_transaction(
        db,
        action="SCREENING_CREATE",
        resource_type="screening",
        resource_id=record_id,
        outcome="SUCCESS",
        http_status=status.HTTP_201_CREATED,
        actor_user_id=current_user.id,
        actor_role=role,
        request_id=get_request_id(),
    )
    await db.commit()
    await db.refresh(new_screening)
    return new_screening


@router.patch("/{screening_id}", response_model=ScreeningResponse)
async def update_screening(
    screening_id: str,
    payload: ScreeningUpdate,
    request: Request,
    response: Response,
    current_user: User = Depends(require_clinician),
    db: AsyncSession = Depends(get_db),
):
    clean_id = _validate_screening_id_param(screening_id)
    rl_headers = await enforce_user_rate_limit(
        request,
        current_user,
        bucket_name="screenings_write",
        limit=settings.RATE_LIMIT_PATIENT_RW_PER_MIN,
    )
    _apply_headers(response, rl_headers)

    role = normalize_role(current_user.role)
    assert_no_privilege_escalation(payload.model_extra)

    record = (await db.execute(select(Screening).where(Screening.id == clean_id))).scalar_one_or_none()
    if record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Screening record not found.")

    assigned_ids = await get_assigned_patient_ids(db, current_user.id)
    if record.user_id != current_user.id and record.patient_id not in assigned_ids:
        await AuditService.record_standalone(
            action="SCREENING_UPDATE",
            resource_type="screening",
            resource_id=clean_id,
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=current_user.id,
            actor_role=role,
            request_id=get_request_id(),
            detail_code="ownership_denied",
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: you are not authorized to update this patient screening record.",
        )

    if payload.clinicalNote is not None:
        record.clinical_note = payload.clinicalNote.strip()
    if payload.doctorApproved is not None:
        record.doctor_approved = bool(payload.doctorApproved)
        if record.doctor_approved:
            record.approved_by_user_id = current_user.id
            record.approved_at = datetime.now(timezone.utc)
        else:
            record.approved_by_user_id = None
            record.approved_at = None

    db.add(record)
    AuditService.record_in_transaction(
        db,
        action="SCREENING_UPDATE",
        resource_type="screening",
        resource_id=clean_id,
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=role,
        request_id=get_request_id(),
    )
    await db.commit()
    await db.refresh(record)
    return record


@router.post("/{screening_id}/approve", response_model=ScreeningResponse)
async def approve_screening(
    screening_id: str,
    payload: ScreeningApproveRequest,
    request: Request,
    response: Response,
    current_user: User = Depends(require_clinician),
    db: AsyncSession = Depends(get_db),
):
    """Doctor approval gate controlling when a prediction result is released to the patient."""
    clean_id = _validate_screening_id_param(screening_id)
    rl_headers = await enforce_user_rate_limit(
        request,
        current_user,
        bucket_name="screenings_write",
        limit=settings.RATE_LIMIT_PATIENT_RW_PER_MIN,
    )
    _apply_headers(response, rl_headers)
    role = normalize_role(current_user.role)

    record = (await db.execute(select(Screening).where(Screening.id == clean_id))).scalar_one_or_none()
    if record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Screening record not found.")

    assigned_ids = await get_assigned_patient_ids(db, current_user.id)
    if record.user_id != current_user.id and record.patient_id not in assigned_ids:
        await AuditService.record_standalone(
            action="SCREENING_APPROVE",
            resource_type="screening",
            resource_id=clean_id,
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=current_user.id,
            actor_role=role,
            request_id=get_request_id(),
            detail_code="ownership_denied",
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: you are not authorized to approve this patient screening record.",
        )

    record.doctor_approved = bool(payload.doctorApproved)
    if record.doctor_approved:
        record.approved_by_user_id = current_user.id
        record.approved_at = datetime.now(timezone.utc)
    else:
        record.approved_by_user_id = None
        record.approved_at = None
    if payload.clinicalNote is not None:
        record.clinical_note = payload.clinicalNote.strip()

    db.add(record)
    AuditService.record_in_transaction(
        db,
        action="SCREENING_APPROVE",
        resource_type="screening",
        resource_id=clean_id,
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=role,
        request_id=get_request_id(),
        detail_code=f"approved_{record.doctor_approved}",
    )
    await db.commit()
    await db.refresh(record)
    return record


@router.delete("/{screening_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_screening(
    screening_id: str,
    request: Request,
    current_user: User = Depends(require_clinician),
    db: AsyncSession = Depends(get_db),
):
    clean_id = _validate_screening_id_param(screening_id)
    await enforce_user_rate_limit(
        request,
        current_user,
        bucket_name="screenings_write",
        limit=settings.RATE_LIMIT_PATIENT_RW_PER_MIN,
    )
    role = normalize_role(current_user.role)

    record = (await db.execute(select(Screening).where(Screening.id == clean_id))).scalar_one_or_none()
    if record is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Screening record not found.")

    if record.user_id != current_user.id:
        await AuditService.record_standalone(
            action="SCREENING_DELETE",
            resource_type="screening",
            resource_id=clean_id,
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=current_user.id,
            actor_role=role,
            request_id=get_request_id(),
            detail_code="ownership_denied",
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: you can only delete your own screening records.",
        )

    await db.delete(record)
    AuditService.record_in_transaction(
        db,
        action="SCREENING_DELETE",
        resource_type="screening",
        resource_id=clean_id,
        outcome="SUCCESS",
        http_status=status.HTTP_204_NO_CONTENT,
        actor_user_id=current_user.id,
        actor_role=role,
        request_id=get_request_id(),
    )
    await db.commit()
    return None


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
async def clear_all_screenings(
    request: Request,
    current_user: User = Depends(require_clinician),
    db: AsyncSession = Depends(get_db),
):
    await enforce_user_rate_limit(
        request,
        current_user,
        bucket_name="screenings_write",
        limit=settings.RATE_LIMIT_PATIENT_RW_PER_MIN,
    )
    query = delete(Screening).where(Screening.user_id == current_user.id)
    result = await db.execute(query)
    AuditService.record_in_transaction(
        db,
        action="SCREENING_CLEAR",
        resource_type="screening",
        outcome="SUCCESS",
        http_status=status.HTTP_204_NO_CONTENT,
        actor_user_id=current_user.id,
        actor_role=normalize_role(current_user.role),
        request_id=get_request_id(),
        detail_code=f"deleted_{result.rowcount or 0}",
    )
    await db.commit()
    return None
