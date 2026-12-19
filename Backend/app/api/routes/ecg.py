"""
Protected PhysioNet MIT-BIH ECG Signal Analysis & Upload API Router (R3 + R4).
"""

from __future__ import annotations

import json
import math
import re
import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import numpy as np
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    get_assigned_patient_ids,
    require_clinical_staff,
    require_clinician,
    require_patient,
)
from app.core.database import get_db
from app.core.request_context import get_request_id
from app.core.security import ROLE_CLINICIAN, normalize_role
from app.models.ecg_analysis import EcgAnalysisRecord
from app.models.user import User
from app.services.audit_service import AuditService, record_audit_event

SAFE_PATIENT_ID_RE = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")
router = APIRouter(
    prefix="/ecg",
    tags=["PhysioNet ECG Signal Studio"],
)


class EcgAnalyzeRequest(BaseModel):
    record_id: Optional[str] = Field(
        default=None,
        description="MIT-BIH record ID from the curated cohort (e.g. '100', '106', '119', '213', '233')",
    )
    start_sec: float = Field(default=0.0, ge=0.0, le=1800.0)
    duration_sec: float = Field(default=12.0, ge=2.0, le=30.0)
    include_reference_annotations: bool = Field(default=True)
    fetch_if_missing: bool = Field(default=True)
    signal_mv: Optional[List[float]] = Field(
        default=None,
        description="Optional uploaded 1D single-lead ECG voltage array in mV",
    )
    sampling_rate_hz: float = Field(default=360.0, ge=100.0, le=1000.0)
    lead_name: str = Field(default="MLII", max_length=32)
    patient_id: Optional[str] = Field(default=None, max_length=64)
    save_record: bool = Field(default=False)

    @field_validator("patient_id")
    @classmethod
    def validate_optional_patient_id(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            return None
        if not SAFE_PATIENT_ID_RE.match(cleaned):
            raise ValueError("patient_id must contain only letters, numbers, '.', '-' or '_' (max 64 chars).")
        return cleaned

    @field_validator("signal_mv")
    @classmethod
    def validate_signal_array(cls, v: Optional[List[float]]) -> Optional[List[float]]:
        if v is None:
            return None
        if len(v) < 200:
            raise ValueError("Uploaded ECG signal must contain at least 200 samples.")
        if len(v) > 25000:
            raise ValueError("Uploaded ECG segment cannot exceed 25,000 samples per request.")
        for sample in v:
            if isinstance(sample, bool) or not math.isfinite(sample) or abs(sample) > 25.0:
                raise ValueError("ECG voltage samples must be finite numbers within [-25.0, +25.0] mV.")
        return v

    @model_validator(mode="after")
    def require_source(self) -> "EcgAnalyzeRequest":
        if not self.record_id and self.signal_mv is None:
            raise ValueError("Provide either `record_id` (PhysioNet MIT-BIH) or `signal_mv` waveform data.")
        return self

    model_config = ConfigDict(extra="forbid")


class EcgAnalysisSummaryOut(BaseModel):
    id: str
    userId: int = Field(..., serialization_alias="userId", validation_alias="user_id")
    organizationId: Optional[str] = Field(None, serialization_alias="organizationId", validation_alias="organization_id")
    patientId: Optional[str] = Field(None, serialization_alias="patientId", validation_alias="patient_id")
    recordId: str = Field(..., serialization_alias="recordId", validation_alias="record_id")
    sourceType: str = Field(..., serialization_alias="sourceType", validation_alias="source_type")
    leadName: str = Field(..., serialization_alias="leadName", validation_alias="lead_name")
    samplingRateHz: float = Field(..., serialization_alias="samplingRateHz", validation_alias="sampling_rate_hz")
    durationSec: float = Field(..., serialization_alias="durationSec", validation_alias="duration_sec")
    predictedRhythm: str = Field(..., serialization_alias="predictedRhythm", validation_alias="predicted_rhythm")
    isAbnormal: bool = Field(..., serialization_alias="isAbnormal", validation_alias="is_abnormal")
    riskScore: float = Field(..., serialization_alias="riskScore", validation_alias="risk_score")
    confidencePct: float = Field(..., serialization_alias="confidencePct", validation_alias="confidence_pct")
    totalBeats: int = Field(..., serialization_alias="totalBeats", validation_alias="total_beats")
    normalBeats: int = Field(..., serialization_alias="normalBeats", validation_alias="normal_beats")
    abnormalBeats: int = Field(..., serialization_alias="abnormalBeats", validation_alias="abnormal_beats")
    heartRateBpm: float = Field(..., serialization_alias="heartRateBpm", validation_alias="heart_rate_bpm")
    modelVersion: str = Field(..., serialization_alias="modelVersion", validation_alias="model_version")
    doctorApproved: bool = Field(default=False, serialization_alias="doctorApproved", validation_alias="doctor_approved")
    approvedAt: Optional[datetime] = Field(None, serialization_alias="approvedAt", validation_alias="approved_at")
    createdAt: datetime = Field(..., serialization_alias="createdAt", validation_alias="created_at")

    model_config = ConfigDict(populate_by_name=True, from_attributes=True)


async def _get_owned_ecg_analysis(
    db: AsyncSession,
    analysis_id: str,
    current_user: User,
    request: Request,
    *,
    allow_assigned_clinician: bool = True,
) -> EcgAnalysisRecord:
    rec = (
        await db.execute(select(EcgAnalysisRecord).where(EcgAnalysisRecord.id == analysis_id))
    ).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="ECG analysis record not found.")

    is_owner = rec.user_id == current_user.id
    is_assigned = False
    if allow_assigned_clinician and rec.patient_id and normalize_role(current_user.role) == ROLE_CLINICIAN:
        assigned_ids = await get_assigned_patient_ids(db, current_user.id)
        is_assigned = rec.patient_id in assigned_ids

    if not (is_owner or is_assigned):
        await record_audit_event(
            db,
            event_type="authz.denied",
            actor=current_user,
            resource_type="ecg_analysis",
            resource_id=analysis_id,
            outcome="denied",
            status_code=status.HTTP_403_FORBIDDEN,
            request=request,
            detail_summary="Cross-user ECG record access denied",
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: not authorized for this ECG record.",
        )
    return rec


@router.get("/status", status_code=status.HTTP_200_OK)
async def get_ecg_module_status(
    current_user: User = Depends(require_clinical_staff),
):
    """Returns PhysioNet MIT-BIH local cache readiness and reproducible held-out evaluation report."""
    from models_v1.ecg_signal.ecg_signal_pipeline import ECG_EVAL_REPORT_PATH, get_ecg_signal_classifier
    from models_v1.ecg_signal.mitdb_loader import ALL_CURATED_RECORDS, DEFAULT_CACHE_DIR, get_cached_records
    cached = get_cached_records(cache_dir=DEFAULT_CACHE_DIR, candidate_records=ALL_CURATED_RECORDS)
    from models_v1.ecg_signal.ecg_signal_pipeline import get_ecg_signal_classifier
    from models_v1.ecg_signal.mitdb_loader import (
        DEFAULT_CACHE_DIR,
        TEST_RECORDS,
        DatasetNotAvailableError,
        load_mitdb_segment,
    )
    classifier = get_ecg_signal_classifier()
    eval_report = None
    if ECG_EVAL_REPORT_PATH.exists():
        with open(ECG_EVAL_REPORT_PATH, "r", encoding="utf-8") as f:
            eval_report = json.load(f)

    return {
        "success": True,
        "dataset_name": "PhysioNet MIT-BIH Arrhythmia Database (mitdb v1.0.0)",
        "dataset_url": "https://physionet.org/content/mitdb/1.0.0/",
        "license": "ODC-By 1.0",
        "dataset_cached": len(cached) > 0,
        "cached_records_count": len(cached),
        "total_curated_records": len(ALL_CURATED_RECORDS),
        "cached_records": cached,
        "model_ready": classifier.is_ready,
        "model_version": eval_report.get("model_version") if eval_report else None,
        "setup_command": "cd Backend && .\\.venv\\Scripts\\python.exe scripts/train_ecg_mitdb.py",
        "research_disclaimer": (
            "Research and educational demonstration using public PhysioNet MIT-BIH records; not a medical diagnosis."
        ),
        "evaluation_report": eval_report,
    }


@router.get("/records", status_code=status.HTTP_200_OK)
async def list_mitdb_records(
    current_user: User = Depends(require_clinical_staff),
):
    """Lists curated MIT-BIH train & held-out test records along with local cache availability."""
    from models_v1.ecg_signal.mitdb_loader import (
        ALL_CURATED_RECORDS,
        DEFAULT_CACHE_DIR,
        MITDB_RECORD_DESCRIPTIONS,
        TEST_RECORDS,
        get_cached_records,
    )
    cached_set = set(get_cached_records(cache_dir=DEFAULT_CACHE_DIR, candidate_records=ALL_CURATED_RECORDS))
    records_meta: List[Dict[str, Any]] = []
    for rid in ALL_CURATED_RECORDS:
        split_role = "held_out_test" if rid in TEST_RECORDS else "train"
        records_meta.append(
            {
                "record_id": rid,
                "split_cohort": split_role,
                "is_cached": rid in cached_set,
                "sampling_rate_hz": 360.0,
                "lead": "MLII",
                "description": MITDB_RECORD_DESCRIPTIONS.get(rid, "PhysioNet MIT-BIH Arrhythmia recording"),
            }
        )
    return {
        "success": True,
        "dataset_cached": len(cached_set) > 0,
        "records": records_meta,
    }


@router.get("/records/{record_id}", status_code=status.HTTP_200_OK)
async def load_mitdb_record_segment(
    record_id: str,
    request: Request,
    start_sec: float = Query(default=0.0, ge=0.0, le=1800.0),
    duration_sec: float = Query(default=12.0, ge=2.0, le=30.0),
    fetch_if_missing: bool = Query(default=False),
    current_user: User = Depends(require_clinical_staff),
    db: AsyncSession = Depends(get_db),
):
    """Loads a real PhysioNet MIT-BIH WFDB segment for visualization (returns 503 if uncached/offline)."""
    from models_v1.ecg_signal.mitdb_loader import DEFAULT_CACHE_DIR, DatasetNotAvailableError, load_mitdb_segment
    try:
        seg = load_mitdb_segment(
            record_id=record_id,
            start_sec=start_sec,
            duration_sec=duration_sec,
            cache_dir=DEFAULT_CACHE_DIR,
            download_if_missing=fetch_if_missing,
        )
    except ValueError as val_err:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(val_err))
    except DatasetNotAvailableError as miss_err:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(miss_err))

    await record_audit_event(
        db,
        event_type="ecg.record_read",
        actor=current_user,
        resource_type="mitdb_record",
        resource_id=record_id,
        outcome="allowed",
        status_code=status.HTTP_200_OK,
        request=request,
        detail_summary=f"start={start_sec}s dur={duration_sec}s",
    )

    sig = seg["signal_mv"]
    ts = seg["timestamps_sec"]
    return {
        "success": True,
        "record_id": seg["record_id"],
        "dataset": seg["dataset"],
        "license": seg["license"],
        "description": seg["description"],
        "sampling_rate_hz": seg["sampling_rate_hz"],
        "lead_name": seg["lead_name"],
        "window_start_sec": seg["window_start_sec"],
        "window_end_sec": seg["window_end_sec"],
        "window_duration_sec": seg["window_duration_sec"],
        "total_duration_sec": seg["total_duration_sec"],
        "timestamps_sec": [round(float(x), 4) for x in ts.tolist()],
        "signal_mv": [round(float(x), 4) for x in sig.tolist()],
        "reference_annotations": seg["reference_annotations"],
    }


@router.post("/analyze", status_code=status.HTTP_200_OK)
async def analyze_ecg_signal(
    payload: EcgAnalyzeRequest,
    request: Request,
    current_user: User = Depends(require_clinical_staff),
    db: AsyncSession = Depends(get_db),
):
    """
    Runs NeuroKit2 beat detection + trained scikit-learn MIT-BIH classifier on a real PhysioNet
    record window or validated user-uploaded waveform. Reference `.atr` annotations are returned
    distinctly for evaluation overlay and never fed to the classifier.
    """
    from models_v1.ecg_signal.ecg_signal_pipeline import get_ecg_signal_classifier
    from models_v1.ecg_signal.mitdb_loader import (
        DEFAULT_CACHE_DIR,
        TEST_RECORDS,
        DatasetNotAvailableError,
        load_mitdb_segment,
    )
    classifier = get_ecg_signal_classifier()
    if not classifier.is_ready:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="MIT-BIH classifier artifact is missing. Run `python Backend/scripts/train_ecg_mitdb.py` first.",
        )

    source_type = "physionet_mitdb" if payload.record_id else "uploaded_signal"
    ref_anns: List[Dict[str, Any]] = []
    cohort_split = None
    record_description = None

    if payload.record_id:
        try:
            seg = load_mitdb_segment(
                record_id=payload.record_id,
                start_sec=payload.start_sec,
                duration_sec=payload.duration_sec,
                cache_dir=DEFAULT_CACHE_DIR,
                download_if_missing=payload.fetch_if_missing,
            )
        except ValueError as val_err:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(val_err))
        except DatasetNotAvailableError as miss_err:
            raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(miss_err))

        sig_mv = seg["signal_mv"]
        fs_hz = float(seg["sampling_rate_hz"])
        lead_name = str(seg["lead_name"])
        win_start = float(seg["window_start_sec"])
        record_id = str(seg["record_id"])
        cohort_split = "held_out_test" if record_id in TEST_RECORDS else "train"
        record_description = str(seg["description"])
        if payload.include_reference_annotations:
            ref_anns = list(seg["reference_annotations"])
    else:
        sig_mv = np.asarray(payload.signal_mv, dtype=np.float64)
        fs_hz = float(payload.sampling_rate_hz)
        lead_name = payload.lead_name
        win_start = 0.0
        record_id = f"UPLOAD-{uuid.uuid4().hex[:6].upper()}"

    analysis = classifier.analyze_signal(
        signal_mv=sig_mv,
        sampling_rate=fs_hz,
        record_id=record_id,
        lead_name=lead_name,
        window_start_sec=win_start,
        reference_annotations=ref_anns,
    )
    analysis["source_type"] = source_type
    analysis["cohort_split"] = cohort_split
    analysis["record_description"] = record_description

    saved_id = None
    if payload.save_record:
        saved_id = f"ECG-{uuid.uuid4().hex[:8].upper()}"
        is_doctor = normalize_role(current_user.role) == ROLE_CLINICIAN
        rec_row = EcgAnalysisRecord(
            id=saved_id,
            user_id=current_user.id,
            organization_id=getattr(current_user, "organization_id", None) or "org-default",
            patient_id=payload.patient_id,
            record_id=record_id,
            source_type=source_type,
            lead_name=lead_name,
            sampling_rate_hz=fs_hz,
            duration_sec=float(analysis["duration_sec"]),
            predicted_rhythm=analysis["prediction"]["predicted_rhythm"],
            is_abnormal=bool(analysis["prediction"]["is_abnormal"]),
            risk_score=float(analysis["prediction"]["risk_score"]),
            confidence_pct=float(analysis["prediction"]["confidence_pct"]),
            total_beats=int(analysis["beat_counts"]["total_beats"]),
            normal_beats=int(analysis["beat_counts"]["normal_beats"]),
            abnormal_beats=int(analysis["beat_counts"]["abnormal_beats"]),
            heart_rate_bpm=float(analysis["beat_counts"]["heart_rate_bpm"]),
            model_version=analysis["model_version"],
            doctor_approved=is_doctor,
            approved_by_user_id=current_user.id if is_doctor else None,
            approved_at=datetime.now(timezone.utc) if is_doctor else None,
            summary_json={
                "beat_counts": analysis["beat_counts"],
                "classifier_metrics": analysis.get("classifier_metrics"),
                "research_disclaimer": analysis["research_disclaimer"],
            },
        )
        db.add(rec_row)
        await db.commit()
    analysis["saved_analysis_id"] = saved_id

    await record_audit_event(
        db,
        event_type="ecg.analyze",
        actor=current_user,
        resource_type="ecg_analysis",
        resource_id=saved_id or record_id,
        outcome="allowed",
        status_code=status.HTTP_200_OK,
        request=request,
        detail_summary=f"source={source_type} beats={analysis['beat_counts']['total_beats']} abn={analysis['beat_counts']['abnormal_beats']}",
    )
    return analysis


@router.get("/uploads", response_model=List[EcgAnalysisSummaryOut])
async def list_user_ecg_uploads(
    request: Request,
    current_user: User = Depends(require_clinical_staff),
    db: AsyncSession = Depends(get_db),
):
    """Lists saved ECG signal analyses strictly scoped to owner or assigned patients."""
    assigned_ids = await get_assigned_patient_ids(db, current_user.id)
    if assigned_ids:
        ownership_clause = or_(
            EcgAnalysisRecord.user_id == current_user.id,
            EcgAnalysisRecord.patient_id.in_(assigned_ids),
        )
    else:
        ownership_clause = EcgAnalysisRecord.user_id == current_user.id

    res = await db.execute(
        select(EcgAnalysisRecord)
        .where(ownership_clause)
        .order_by(EcgAnalysisRecord.created_at.desc())
        .limit(100)
    )
    rows = res.scalars().all()
    await record_audit_event(
        db,
        event_type="ecg.upload_list",
        actor=current_user,
        resource_type="ecg_analysis",
        outcome="allowed",
        status_code=status.HTTP_200_OK,
        request=request,
        detail_summary=f"count={len(rows)}",
    )
    return rows


@router.get("/uploads/{analysis_id}", response_model=EcgAnalysisSummaryOut)
async def get_user_ecg_upload(
    analysis_id: str,
    request: Request,
    current_user: User = Depends(require_clinical_staff),
    db: AsyncSession = Depends(get_db),
):
    rec = await _get_owned_ecg_analysis(db, analysis_id, current_user, request)
    await record_audit_event(
        db,
        event_type="ecg.upload_read",
        actor=current_user,
        resource_type="ecg_analysis",
        resource_id=analysis_id,
        outcome="allowed",
        status_code=status.HTTP_200_OK,
        request=request,
    )
    return rec


@router.get("/uploads/{analysis_id}/export")
async def export_user_ecg_upload(
    analysis_id: str,
    request: Request,
    current_user: User = Depends(require_clinician),
    db: AsyncSession = Depends(get_db),
):
    rec = await _get_owned_ecg_analysis(db, analysis_id, current_user, request)
    await record_audit_event(
        db,
        event_type="ecg.export",
        actor=current_user,
        resource_type="ecg_analysis",
        resource_id=analysis_id,
        outcome="allowed",
        status_code=status.HTTP_200_OK,
        request=request,
    )
    out = EcgAnalysisSummaryOut.model_validate(rec).model_dump(by_alias=True, mode="json")
    out["summary"] = rec.summary_json
    out["research_disclaimer"] = "Research/demo ECG analysis output; not a clinical diagnosis."
    return Response(content=json.dumps(out), media_type="application/json")


@router.delete("/uploads/{analysis_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_user_ecg_upload(
    analysis_id: str,
    request: Request,
    current_user: User = Depends(require_clinical_staff),
    db: AsyncSession = Depends(get_db),
):
    rec = await _get_owned_ecg_analysis(db, analysis_id, current_user, request, allow_assigned_clinician=False)
    await db.delete(rec)
    await db.commit()
    await record_audit_event(
        db,
        event_type="ecg.upload_delete",
        actor=current_user,
        resource_type="ecg_analysis",
        resource_id=analysis_id,
        outcome="allowed",
        status_code=status.HTTP_204_NO_CONTENT,
        request=request,
    )
    return None


@router.post("/uploads/{analysis_id}/approve", response_model=EcgAnalysisSummaryOut)
async def approve_ecg_upload(
    analysis_id: str,
    request: Request,
    current_user: User = Depends(require_clinician),
    db: AsyncSession = Depends(get_db),
):
    """Doctor approval for releasing an ECG report to the linked patient."""
    rec = await _get_owned_ecg_analysis(db, analysis_id, current_user, request)
    rec.doctor_approved = True
    rec.approved_by_user_id = current_user.id
    rec.approved_at = datetime.now(timezone.utc)
    db.add(rec)
    await db.commit()
    await db.refresh(rec)
    await AuditService.record_standalone(
        action="ECG_APPROVE",
        resource_type="ecg_analysis",
        resource_id=analysis_id,
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=normalize_role(current_user.role),
        request_id=get_request_id(),
    )
    return rec


@router.get("/my-reports", response_model=List[EcgAnalysisSummaryOut])
async def list_patient_ecg_reports(
    request: Request,
    current_user: User = Depends(require_patient),
    db: AsyncSession = Depends(get_db),
):
    """Patients may view only their own doctor-approved ECG reports."""
    linked_patient_id = (current_user.patient_id or "").strip()
    if not linked_patient_id:
        return []
    res = await db.execute(
        select(EcgAnalysisRecord)
        .where(
            EcgAnalysisRecord.patient_id == linked_patient_id,
            EcgAnalysisRecord.doctor_approved.is_(True),
        )
        .order_by(EcgAnalysisRecord.created_at.desc())
        .limit(100)
    )
    rows = list(res.scalars().all())
    await AuditService.record_standalone(
        action="ECG_PATIENT_LIST",
        resource_type="ecg_analysis",
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=normalize_role(current_user.role),
        request_id=get_request_id(),
        detail_code=f"count_{len(rows)}",
    )
    return rows


@router.get("/my-reports/{analysis_id}", response_model=EcgAnalysisSummaryOut)
async def get_patient_ecg_report(
    analysis_id: str,
    request: Request,
    current_user: User = Depends(require_patient),
    db: AsyncSession = Depends(get_db),
):
    rec = (
        await db.execute(select(EcgAnalysisRecord).where(EcgAnalysisRecord.id == analysis_id))
    ).scalar_one_or_none()
    if rec is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="ECG report not found.")
    linked_patient_id = (current_user.patient_id or "").strip()
    if not (linked_patient_id and rec.patient_id == linked_patient_id and rec.doctor_approved):
        await AuditService.record_standalone(
            action="ECG_PATIENT_READ",
            resource_type="ecg_analysis",
            resource_id=analysis_id,
            outcome="DENIED",
            http_status=status.HTTP_403_FORBIDDEN,
            actor_user_id=current_user.id,
            actor_role=normalize_role(current_user.role),
            request_id=get_request_id(),
            detail_code="not_owner_or_not_approved",
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: ECG report is not linked to your account or is pending doctor approval.",
        )
    await AuditService.record_standalone(
        action="ECG_PATIENT_READ",
        resource_type="ecg_analysis",
        resource_id=analysis_id,
        outcome="SUCCESS",
        http_status=status.HTTP_200_OK,
        actor_user_id=current_user.id,
        actor_role=normalize_role(current_user.role),
        request_id=get_request_id(),
    )
    return rec


@router.get("/my-reports/{analysis_id}/export")
async def export_patient_ecg_report(
    analysis_id: str,
    request: Request,
    current_user: User = Depends(require_patient),
    db: AsyncSession = Depends(get_db),
):
    rec = await get_patient_ecg_report(analysis_id, request, current_user, db)
    out = EcgAnalysisSummaryOut.model_validate(rec).model_dump(by_alias=True, mode="json")
    out["summary"] = rec.summary_json
    out["research_disclaimer"] = "Clinician-approved QureSight ECG report."
    return Response(
        content=json.dumps(out),
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="{analysis_id}_ecg_report.json"'},
    )
