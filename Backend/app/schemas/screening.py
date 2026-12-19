from datetime import datetime
import math
import re
from typing import Any, Dict, List, Literal, Optional, Union
from pydantic import BaseModel, ConfigDict, Field, field_validator

SAFE_RECORD_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
SAFE_PATIENT_ID_RE = re.compile(r"^[A-Za-z0-9_.-]{1,64}$")


def _check_finite_number(v: Any, field_name: str, low: float, high: float) -> Any:
    if v is None:
        return None
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(float(v)):
        raise ValueError(f"{field_name} must be a finite numeric value.")
    val = float(v)
    if val < low or val > high:
        raise ValueError(f"{field_name} must be between {low} and {high}.")
    return v


class ScreeningCreate(BaseModel):
    id: Optional[str] = Field(default=None, max_length=64)
    patientId: Optional[str] = Field(None, alias="patient_id", max_length=64)
    patientName: Optional[str] = Field(None, alias="patient_name", max_length=120)
    patientAge: Optional[int] = Field(None, alias="patient_age", ge=0, le=120)
    patientGender: Optional[str] = Field(None, alias="patient_gender", max_length=32)
    diseaseType: Optional[str] = Field("Breast Cytology (Fine Needle Aspirate)", alias="disease_type", max_length=120)
    modelFamily: Optional[str] = Field(None, alias="model_family", max_length=64)
    executionMode: Optional[str] = Field(None, alias="execution_mode", max_length=64)
    quantumPrediction: str = Field(..., alias="quantum_prediction", min_length=1, max_length=120)
    quantumConfidence: float = Field(..., alias="quantum_confidence", ge=0.0, le=100.0)
    classicalPrediction: str = Field(..., alias="classical_prediction", min_length=1, max_length=120)
    classicalConfidence: float = Field(..., alias="classical_confidence", ge=0.0, le=100.0)
    riskLevel: Literal["High", "Low", "Borderline"] = Field(..., alias="risk_level")
    riskScore: Optional[float] = Field(None, alias="risk_score", ge=0.0, le=100.0)
    morphometricIndex: Optional[float] = Field(None, alias="morphometric_index", ge=0.0, le=1000.0)
    topDriver: Optional[str] = Field(None, alias="top_driver", max_length=120)
    quantumExecutionTimeMs: Optional[Union[float, int]] = Field(None, alias="quantum_execution_time_ms", ge=0.0, le=3_600_000.0)
    classicalExecutionTimeMs: Optional[Union[float, int]] = Field(None, alias="classical_execution_time_ms", ge=0.0, le=3_600_000.0)
    inputFeatures: Optional[Dict[str, Any]] = Field(None, alias="input_features")
    gateAttributions: Optional[List[Any]] = Field(None, alias="gate_attributions")
    shapAttributions: Optional[Union[List[Any], Dict[str, Any]]] = Field(None, alias="shap_attributions")
    hardwareReceipt: Optional[Dict[str, Any]] = Field(None, alias="hardware_receipt")
    aiSynthesis: Optional[Dict[str, Any]] = Field(None, alias="ai_synthesis")
    clinicalNote: Optional[str] = Field(None, alias="clinical_note", max_length=4000)
    doctorApproved: Optional[bool] = Field(default=None, alias="doctor_approved")

    model_config = ConfigDict(
        populate_by_name=True,
        extra="allow",
    )

    @field_validator("id")
    @classmethod
    def validate_id(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not SAFE_RECORD_ID_RE.match(cleaned):
            raise ValueError("Screening ID may only contain letters, numbers, '-' or '_' (max 64 chars).")
        return cleaned

    @field_validator("patientId")
    @classmethod
    def validate_patient_id(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        cleaned = v.strip()
        if not SAFE_PATIENT_ID_RE.match(cleaned):
            raise ValueError("patientId may only contain letters, numbers, '.', '-' or '_' (max 64 chars).")
        return cleaned

    @field_validator("riskLevel", mode="before")
    @classmethod
    def normalize_risk_level(cls, v: Any) -> Any:
        if isinstance(v, str):
            mapped = v.strip().lower()
            if mapped == "high":
                return "High"
            if mapped == "low":
                return "Low"
            if mapped == "borderline":
                return "Borderline"
        return v

    @field_validator("quantumConfidence", "classicalConfidence", "riskScore")
    @classmethod
    def validate_scores(cls, v: Any, info: Any) -> Any:
        return _check_finite_number(v, info.field_name, 0.0, 100.0)


class ScreeningUpdate(BaseModel):
    clinicalNote: Optional[str] = Field(default=None, alias="clinical_note", max_length=4000)
    doctorApproved: Optional[bool] = Field(default=None, alias="doctor_approved")

    model_config = ConfigDict(
        populate_by_name=True,
        extra="allow",
    )


class ScreeningApproveRequest(BaseModel):
    doctorApproved: bool = Field(default=True, alias="doctor_approved")
    clinicalNote: Optional[str] = Field(default=None, alias="clinical_note", max_length=4000)

    model_config = ConfigDict(
        populate_by_name=True,
        extra="forbid",
    )


class ScreeningBatchCreate(BaseModel):
    records: List[ScreeningCreate] = Field(..., min_length=1, max_length=100)

    model_config = ConfigDict(
        extra="forbid",
    )


class ScreeningResponse(BaseModel):
    id: str
    userId: int = Field(..., serialization_alias="userId", validation_alias="user_id")
    organizationId: Optional[str] = Field(None, serialization_alias="organizationId", validation_alias="organization_id")
    patientId: Optional[str] = Field(None, serialization_alias="patientId", validation_alias="patient_id")
    patientName: Optional[str] = Field(None, serialization_alias="patientName", validation_alias="patient_name")
    patientAge: Optional[int] = Field(None, serialization_alias="patientAge", validation_alias="patient_age")
    patientGender: Optional[str] = Field(None, serialization_alias="patientGender", validation_alias="patient_gender")
    diseaseType: str = Field(..., serialization_alias="diseaseType", validation_alias="disease_type")
    modelFamily: Optional[str] = Field(None, serialization_alias="modelFamily", validation_alias="model_family")
    executionMode: Optional[str] = Field(None, serialization_alias="executionMode", validation_alias="execution_mode")
    quantumPrediction: str = Field(..., serialization_alias="quantumPrediction", validation_alias="quantum_prediction")
    quantumConfidence: float = Field(..., serialization_alias="quantumConfidence", validation_alias="quantum_confidence")
    classicalPrediction: str = Field(..., serialization_alias="classicalPrediction", validation_alias="classical_prediction")
    classicalConfidence: float = Field(..., serialization_alias="classicalConfidence", validation_alias="classical_confidence")
    riskLevel: str = Field(..., serialization_alias="riskLevel", validation_alias="risk_level")
    riskScore: Optional[float] = Field(None, serialization_alias="riskScore", validation_alias="risk_score")
    morphometricIndex: Optional[float] = Field(None, serialization_alias="morphometricIndex", validation_alias="morphometric_index")
    topDriver: Optional[str] = Field(None, serialization_alias="topDriver", validation_alias="top_driver")
    quantumExecutionTimeMs: Optional[float] = Field(None, serialization_alias="quantumExecutionTimeMs", validation_alias="quantum_execution_time_ms")
    classicalExecutionTimeMs: Optional[float] = Field(None, serialization_alias="classicalExecutionTimeMs", validation_alias="classical_execution_time_ms")
    inputFeatures: Optional[Dict[str, Any]] = Field(None, serialization_alias="inputFeatures", validation_alias="input_features")
    gateAttributions: Optional[List[Any]] = Field(None, serialization_alias="gateAttributions", validation_alias="gate_attributions")
    shapAttributions: Optional[Union[List[Any], Dict[str, Any]]] = Field(None, serialization_alias="shapAttributions", validation_alias="shap_attributions")
    hardwareReceipt: Optional[Dict[str, Any]] = Field(None, serialization_alias="hardwareReceipt", validation_alias="hardware_receipt")
    aiSynthesis: Optional[Dict[str, Any]] = Field(None, serialization_alias="aiSynthesis", validation_alias="ai_synthesis")
    clinicalNote: Optional[str] = Field(None, serialization_alias="clinicalNote", validation_alias="clinical_note")
    doctorApproved: bool = Field(default=True, serialization_alias="doctorApproved", validation_alias="doctor_approved")
    approvedByUserId: Optional[int] = Field(None, serialization_alias="approvedByUserId", validation_alias="approved_by_user_id")
    approvedAt: Optional[datetime] = Field(None, serialization_alias="approvedAt", validation_alias="approved_at")
    createdAt: datetime = Field(..., serialization_alias="createdAt", validation_alias="created_at")

    model_config = ConfigDict(
        populate_by_name=True,
        from_attributes=True,
        extra="ignore",
    )
