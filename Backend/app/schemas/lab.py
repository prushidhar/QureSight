from datetime import datetime
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, ConfigDict, Field


class LabRequestCreate(BaseModel):
    patientId: str = Field(..., alias="patient_id", pattern=r"^[A-Za-z0-9_.-]{1,64}$", max_length=64)
    patientName: Optional[str] = Field(default=None, alias="patient_name", max_length=255)
    testType: str = Field(..., alias="test_type", min_length=2, max_length=128)
    assignedLabTechId: Optional[int] = Field(default=None, alias="assigned_lab_tech_id", ge=1, le=2_000_000_000)
    orderingDoctorId: Optional[int] = Field(default=None, alias="ordering_doctor_id", ge=1, le=2_000_000_000)
    technicianNotes: Optional[str] = Field(default=None, alias="technician_notes", max_length=2000)

    model_config = ConfigDict(populate_by_name=True, extra="forbid")


class LabResultsUpdate(BaseModel):
    labResults: Dict[str, Any] = Field(..., alias="lab_results")
    technicianNotes: Optional[str] = Field(default=None, alias="technician_notes", max_length=2000)
    datasetId: Optional[int] = Field(default=None, alias="dataset_id", ge=1, le=2_000_000_000)
    ecgAnalysisId: Optional[str] = Field(default=None, alias="ecg_analysis_id", max_length=64)

    model_config = ConfigDict(populate_by_name=True, extra="allow")


class LabValidateRequest(BaseModel):
    validationNotes: Optional[str] = Field(default=None, alias="validation_notes", max_length=2000)

    model_config = ConfigDict(populate_by_name=True, extra="forbid")


class LabSubmitRequest(BaseModel):
    orderingDoctorId: Optional[int] = Field(default=None, alias="ordering_doctor_id", ge=1, le=2_000_000_000)
    technicianNotes: Optional[str] = Field(default=None, alias="technician_notes", max_length=2000)

    model_config = ConfigDict(populate_by_name=True, extra="forbid")


class LabReviewRequest(BaseModel):
    doctorApproved: bool = Field(default=True, alias="doctor_approved")
    doctorReviewNotes: Optional[str] = Field(default=None, alias="doctor_review_notes", max_length=4000)

    model_config = ConfigDict(populate_by_name=True, extra="forbid")


class LabRequestResponse(BaseModel):
    id: str
    organizationId: Optional[str] = Field(None, serialization_alias="organizationId", validation_alias="organization_id")
    patientId: str = Field(..., serialization_alias="patientId", validation_alias="patient_id")
    patientName: Optional[str] = Field(None, serialization_alias="patientName", validation_alias="patient_name")
    testType: str = Field(..., serialization_alias="testType", validation_alias="test_type")
    status: str
    assignedLabTechId: Optional[int] = Field(None, serialization_alias="assignedLabTechId", validation_alias="assigned_lab_tech_id")
    orderingDoctorId: Optional[int] = Field(None, serialization_alias="orderingDoctorId", validation_alias="ordering_doctor_id")
    assignedByUserId: Optional[int] = Field(None, serialization_alias="assignedByUserId", validation_alias="assigned_by_user_id")
    labResults: Optional[Dict[str, Any]] = Field(None, serialization_alias="labResults", validation_alias="lab_results_json")
    validationStatus: str = Field("pending", serialization_alias="validationStatus", validation_alias="validation_status")
    validationNotes: Optional[str] = Field(None, serialization_alias="validationNotes", validation_alias="validation_notes")
    technicianNotes: Optional[str] = Field(None, serialization_alias="technicianNotes", validation_alias="technician_notes")
    doctorReviewNotes: Optional[str] = Field(None, serialization_alias="doctorReviewNotes", validation_alias="doctor_review_notes")
    datasetId: Optional[int] = Field(None, serialization_alias="datasetId", validation_alias="dataset_id")
    ecgAnalysisId: Optional[str] = Field(None, serialization_alias="ecgAnalysisId", validation_alias="ecg_analysis_id")
    doctorApproved: bool = Field(False, serialization_alias="doctorApproved", validation_alias="doctor_approved")
    approvedByUserId: Optional[int] = Field(None, serialization_alias="approvedByUserId", validation_alias="approved_by_user_id")
    submittedAt: Optional[datetime] = Field(None, serialization_alias="submittedAt", validation_alias="submitted_at")
    reviewedAt: Optional[datetime] = Field(None, serialization_alias="reviewedAt", validation_alias="reviewed_at")
    createdAt: datetime = Field(..., serialization_alias="createdAt", validation_alias="created_at")
    updatedAt: datetime = Field(..., serialization_alias="updatedAt", validation_alias="updated_at")

    model_config = ConfigDict(from_attributes=True, populate_by_name=True)


class AssignedPatientSummary(BaseModel):
    patientId: str
    patientName: Optional[str] = None
    screeningsCount: int = 0
    labReportsCount: int = 0
    ecgReportsCount: int = 0
    latestRiskLevel: Optional[str] = None
    assignmentSource: str = "owned_or_assigned"
