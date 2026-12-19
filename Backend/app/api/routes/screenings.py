import csv
import io
import json
import uuid
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import require_permissions
from app.core.database import get_db
from app.core.rbac import Permission, has_permissions
from app.models.screening import Screening
from app.models.user import User
from app.schemas.screening import (
    ScreeningBatchCreate,
    ScreeningCreate,
    ScreeningResponse,
    ScreeningUpdate,
)
from app.services.audit_service import record_audit_event

router = APIRouter(
    prefix="/screenings",
    tags=["Screenings"],
)


def _is_org_admin_authorized(user: User, record: Screening) -> bool:
    if record.user_id == user.id:
        return True
    if has_permissions(user.role, [Permission.SCREENING_READ_ORG]):
        user_org = getattr(user, "organization_id", None) or "org-default"
        rec_org = getattr(record, "organization_id", None) or "org-default"
        return user_org == rec_org
    return False


def _screening_to_model(payload: ScreeningCreate, user: User) -> Screening:
    record_id = payload.id or f"QS-{uuid.uuid4().hex[:8].upper()}"
    patient_id = payload.patientId or record_id
    return Screening(
        id=record_id,
        user_id=user.id,
        organization_id=getattr(user, "organization_id", None) or "org-default",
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
    )


async def _fetch_owned_screening_or_403_404(
    db: AsyncSession,
    screening_id: str,
    current_user: User,
    request: Request,
    action_perm: str,
) -> Screening:
    res = await db.execute(select(Screening).where(Screening.id == screening_id))
    record = res.scalar_one_or_none()
    if record is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Screening record not found.",
        )

    is_owner = record.user_id == current_user.id
    is_org_admin = (
        has_permissions(current_user.role, [action_perm])
        and (getattr(current_user, "organization_id", None) or "org-default")
        == (getattr(record, "organization_id", None) or "org-default")
    )
    if not (is_owner or is_org_admin):
        await record_audit_event(
            db,
            event_type="authz.denied",
            actor=current_user,
            resource_type="screening",
            resource_id=screening_id,
            outcome="denied",
            status_code=status.HTTP_403_FORBIDDEN,
            request=request,
            detail_summary="Cross-user or cross-tenant access denied",
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied: not authorized for this screening record.",
        )
    return record


@router.get("", response_model=List[ScreeningResponse])
async def get_user_screenings(
    request: Request,
    scope: str = Query(default="own", pattern="^(own|org)$"),
    current_user: User = Depends(require_permissions(Permission.SCREENING_READ_OWN)),
    db: AsyncSession = Depends(get_db),
):
    """
    Lists screening history strictly scoped to the authenticated user (`scope='own'`),
    or the user's organization when explicitly requested by an ADMIN (`scope='org'`).
    Never returns an un-scoped global list.
    """
    if scope == "org":
        if not has_permissions(current_user.role, [Permission.SCREENING_READ_ORG]):
            await record_audit_event(
                db,
                event_type="authz.denied",
                actor=current_user,
                resource_type="screening",
                outcome="denied",
                status_code=status.HTTP_403_FORBIDDEN,
                request=request,
                detail_summary="Requested org-scoped screenings without admin permission",
            )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied: organization-wide screening list requires administrator role.",
            )
        org_id = getattr(current_user, "organization_id", None) or "org-default"
        query = (
            select(Screening)
            .where(Screening.organization_id == org_id)
            .order_by(Screening.created_at.desc())
            .limit(100)
        )
    else:
        query = (
            select(Screening)
            .where(Screening.user_id == current_user.id)
            .order_by(Screening.created_at.desc())
            .limit(100)
        )

    result = await db.execute(query)
    records = result.scalars().all()
    await record_audit_event(
        db,
        event_type="screening.list",
        actor=current_user,
        resource_type="screening",
        outcome="allowed",
        status_code=status.HTTP_200_OK,
        request=request,
        detail_summary=f"scope={scope} count={len(records)}",
    )
    return records


@router.get("/export")
async def export_user_screenings(
    request: Request,
    export_format: str = Query(default="json", alias="format", pattern="^(json|csv)$"),
    scope: str = Query(default="own", pattern="^(own|org)$"),
    current_user: User = Depends(require_permissions(Permission.SCREENING_EXPORT_OWN)),
    db: AsyncSession = Depends(get_db),
):
    """Exports strictly owned (or org-scoped for ADMIN) clinical screenings in JSON or CSV."""
    if scope == "org":
        if not has_permissions(current_user.role, [Permission.SCREENING_EXPORT_ORG]):
            await record_audit_event(
                db,
                event_type="authz.denied",
                actor=current_user,
                resource_type="screening_export",
                outcome="denied",
                status_code=status.HTTP_403_FORBIDDEN,
                request=request,
                detail_summary="Org-wide export denied for non-admin role",
            )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied: organization export requires administrator role.",
            )
        org_id = getattr(current_user, "organization_id", None) or "org-default"
        stmt = select(Screening).where(Screening.organization_id == org_id).order_by(Screening.created_at.desc())
    else:
        stmt = select(Screening).where(Screening.user_id == current_user.id).order_by(Screening.created_at.desc())

    records = list((await db.execute(stmt)).scalars().all())
    await record_audit_event(
        db,
        event_type="screening.export",
        actor=current_user,
        resource_type="screening_export",
        outcome="allowed",
        status_code=status.HTTP_200_OK,
        request=request,
        detail_summary=f"format={export_format} scope={scope} count={len(records)}",
    )

    if export_format == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(
            [
                "id",
                "disease_type",
                "quantum_prediction",
                "quantum_confidence",
                "classical_prediction",
                "classical_confidence",
                "risk_level",
                "risk_score",
                "created_at",
            ]
        )
        for rec in records:
            writer.writerow(
                [
                    rec.id,
                    rec.disease_type,
                    rec.quantum_prediction,
                    float(rec.quantum_confidence),
                    rec.classical_prediction,
                    float(rec.classical_confidence),
                    rec.risk_level,
                    float(rec.risk_score) if rec.risk_score is not None else "",
                    rec.created_at.isoformat() if rec.created_at else "",
                ]
            )
        return Response(
            content=buf.getvalue(),
            media_type="text/csv",
            headers={"Content-Disposition": 'attachment; filename="quresight_screenings.csv"'},
        )

    serialized = [ScreeningResponse.model_validate(r).model_dump(by_alias=True, mode="json") for r in records]
    return Response(
        content=json.dumps({"count": len(serialized), "records": serialized}),
        media_type="application/json",
    )


@router.get("/{screening_id}", response_model=ScreeningResponse)
async def get_screening_by_id(
    screening_id: str,
    request: Request,
    current_user: User = Depends(require_permissions(Permission.SCREENING_READ_OWN)),
    db: AsyncSession = Depends(get_db),
):
    record = await _fetch_owned_screening_or_403_404(
        db, screening_id, current_user, request, Permission.SCREENING_READ_ORG
    )
    await record_audit_event(
        db,
        event_type="screening.read",
        actor=current_user,
        resource_type="screening",
        resource_id=screening_id,
        outcome="allowed",
        status_code=status.HTTP_200_OK,
        request=request,
    )
    return record


@router.get("/{screening_id}/report")
async def get_screening_report_payload(
    screening_id: str,
    request: Request,
    current_user: User = Depends(require_permissions(Permission.SCREENING_EXPORT_OWN)),
    db: AsyncSession = Depends(get_db),
):
    """Returns authorized single-record report context (including ECG fields when present)."""
    record = await _fetch_owned_screening_or_403_404(
        db, screening_id, current_user, request, Permission.SCREENING_EXPORT_ORG
    )
    await record_audit_event(
        db,
        event_type="screening.report",
        actor=current_user,
        resource_type="screening_report",
        resource_id=screening_id,
        outcome="allowed",
        status_code=status.HTTP_200_OK,
        request=request,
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
    current_user: User = Depends(require_permissions(Permission.SCREENING_CREATE)),
    db: AsyncSession = Depends(get_db),
):
    record_id = payload.id or f"QS-{uuid.uuid4().hex[:8].upper()}"
    existing = (await db.execute(select(Screening).where(Screening.id == record_id))).scalar_one_or_none()
    if existing is not None:
        if existing.user_id != current_user.id:
            await record_audit_event(
                db,
                event_type="authz.denied",
                actor=current_user,
                resource_type="screening",
                resource_id=record_id,
                outcome="denied",
                status_code=status.HTTP_403_FORBIDDEN,
                request=request,
                detail_summary="Attempted ID collision against another user screening",
            )
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Access denied: cannot overwrite an existing protected screening ID.",
            )
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A screening record with this ID already exists.",
        )

    new_screening = _screening_to_model(payload, current_user)
    new_screening.id = record_id
    db.add(new_screening)
    await db.commit()
    await db.refresh(new_screening)
    await record_audit_event(
        db,
        event_type="screening.create",
        actor=current_user,
        resource_type="screening",
        resource_id=new_screening.id,
        outcome="allowed",
        status_code=status.HTTP_201_CREATED,
        request=request,
        detail_summary=f"modality={new_screening.disease_type}",
    )
    return new_screening


@router.post("/batch", response_model=List[ScreeningResponse], status_code=status.HTTP_201_CREATED)
async def create_screening_batch(
    payload: ScreeningBatchCreate,
    request: Request,
    current_user: User = Depends(require_permissions(Permission.SCREENING_CREATE)),
    db: AsyncSession = Depends(get_db),
):
    """Creates a batch of screenings strictly owned by the authenticated user."""
    created: List[Screening] = []
    seen_ids = set()
    for item in payload.records:
        rec = _screening_to_model(item, current_user)
        if rec.id in seen_ids:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Duplicate screening ID within batch payload.",
            )
        seen_ids.add(rec.id)
        existing = (await db.execute(select(Screening).where(Screening.id == rec.id))).scalar_one_or_none()
        if existing is not None:
            if existing.user_id != current_user.id:
                await record_audit_event(
                    db,
                    event_type="authz.denied",
                    actor=current_user,
                    resource_type="screening",
                    resource_id=rec.id,
                    outcome="denied",
                    status_code=status.HTTP_403_FORBIDDEN,
                    request=request,
                    detail_summary="Batch ID collision against another user record",
                )
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Access denied: batch contains a protected screening ID.",
                )
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Batch contains an existing screening ID.",
            )
        db.add(rec)
        created.append(rec)

    await db.commit()
    for rec in created:
        await db.refresh(rec)

    await record_audit_event(
        db,
        event_type="screening.batch_create",
        actor=current_user,
        resource_type="screening",
        outcome="allowed",
        status_code=status.HTTP_201_CREATED,
        request=request,
        detail_summary=f"count={len(created)}",
    )
    return created


@router.patch("/{screening_id}", response_model=ScreeningResponse)
async def update_screening(
    screening_id: str,
    payload: ScreeningUpdate,
    request: Request,
    current_user: User = Depends(require_permissions(Permission.SCREENING_UPDATE_OWN)),
    db: AsyncSession = Depends(get_db),
):
    record = await _fetch_owned_screening_or_403_404(
        db, screening_id, current_user, request, Permission.SCREENING_UPDATE_ORG
    )
    if payload.clinicalNote is not None:
        record.clinical_note = payload.clinicalNote.strip()
    db.add(record)
    await db.commit()
    await db.refresh(record)
    await record_audit_event(
        db,
        event_type="screening.update",
        actor=current_user,
        resource_type="screening",
        resource_id=screening_id,
        outcome="allowed",
        status_code=status.HTTP_200_OK,
        request=request,
    )
    return record


@router.delete("/{screening_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_screening(
    screening_id: str,
    request: Request,
    current_user: User = Depends(require_permissions(Permission.SCREENING_DELETE_OWN)),
    db: AsyncSession = Depends(get_db),
):
    record = await _fetch_owned_screening_or_403_404(
        db, screening_id, current_user, request, Permission.SCREENING_DELETE_ORG
    )
    await db.delete(record)
    await db.commit()
    await record_audit_event(
        db,
        event_type="screening.delete",
        actor=current_user,
        resource_type="screening",
        resource_id=screening_id,
        outcome="allowed",
        status_code=status.HTTP_204_NO_CONTENT,
        request=request,
    )
    return None


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
async def clear_all_screenings(
    request: Request,
    current_user: User = Depends(require_permissions(Permission.SCREENING_DELETE_OWN)),
    db: AsyncSession = Depends(get_db),
):
    query = delete(Screening).where(Screening.user_id == current_user.id)
    result = await db.execute(query)
    await db.commit()
    await record_audit_event(
        db,
        event_type="screening.clear_own",
        actor=current_user,
        resource_type="screening",
        outcome="allowed",
        status_code=status.HTTP_204_NO_CONTENT,
        request=request,
        detail_summary=f"deleted={result.rowcount or 0}",
    )
    return None
