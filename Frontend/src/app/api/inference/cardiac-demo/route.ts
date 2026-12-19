import { NextRequest, NextResponse } from "next/server";
import { validatePatientDemographics } from "@/lib/clinicalValidation";
import { proxyJsonInference, requireClinicianSession } from "@/lib/serverAuthGuard";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const auth = await requireClinicianSession(req);
  if (!auth.ok) return auth.response;

  let sampleType = "mi";
  let patientAge: unknown = undefined;
  let patientId: unknown = undefined;
  try {
    const body = await req.json();
    sampleType = String(body.sample_type || "mi").toLowerCase().trim();
    patientAge = body.patient_age;
    patientId = body.patient_id;
  } catch {
    // default to mi
  }

  if (patientAge !== undefined && patientAge !== null && patientAge !== "") {
    const ageCheck = validatePatientDemographics({
      age: patientAge as string | number,
      minAge: 1,
      maxAge: 110,
      contextLabel: "12-lead ECG screening",
    });
    if (!ageCheck.valid) {
      return NextResponse.json(
        { success: false, detail: ageCheck.message, error: ageCheck.message, field_errors: ageCheck.errors },
        { status: 422 }
      );
    }
  }

  return await proxyJsonInference(
    req,
    "/inference/cardiac-demo",
    {
      sample_type: sampleType,
      ...(patientAge !== undefined ? { patient_age: patientAge } : {}),
      ...(patientId !== undefined ? { patient_id: patientId } : {}),
    },
    auth
  );
}
