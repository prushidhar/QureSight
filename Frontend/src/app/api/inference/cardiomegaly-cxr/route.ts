import { NextRequest, NextResponse } from "next/server";
import { validateClinicalInputs, validatePatientDemographics } from "@/lib/clinicalValidation";
import { proxyJsonInference, requireClinicianSession } from "@/lib/serverAuthGuard";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const auth = await requireClinicianSession(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    if (body?.measured_ctr !== undefined) {
      const ctrCheck = validateClinicalInputs("cardiomegaly-cxr", { measured_ctr: body.measured_ctr }, { requireAll: true });
      if (!ctrCheck.valid) {
        return NextResponse.json(
          { success: false, detail: ctrCheck.message, error: ctrCheck.message, field_errors: ctrCheck.errors },
          { status: 422 }
        );
      }
    }
    if (body?.patient_age !== undefined && body?.patient_age !== null && body?.patient_age !== "") {
      const ageCheck = validatePatientDemographics({
        age: body.patient_age,
        minAge: 1,
        maxAge: 110,
        contextLabel: "chest radiography screening",
      });
      if (!ageCheck.valid) {
        return NextResponse.json(
          { success: false, detail: ageCheck.message, error: ageCheck.message, field_errors: ageCheck.errors },
          { status: 422 }
        );
      }
    }
    return await proxyJsonInference(req, "/inference/cardiomegaly-cxr", body, auth);
  } catch {
    return NextResponse.json(
      { success: false, detail: "Invalid request payload.", error: "Invalid request payload." },
      { status: 400 }
    );
  }
}
