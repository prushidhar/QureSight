import { NextRequest, NextResponse } from "next/server";
import { validateClinicalInputs, validatePatientDemographics } from "@/lib/clinicalValidation";
import {
  backendUnavailable503,
  extractAuthHeaders,
  getBackendUrl,
  isNonFallbackUpstreamStatus,
  relayUpstreamError,
  requireAuthOr401,
} from "@/lib/backendProxy";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const unauth = requireAuthOr401(req);
  if (unauth) return unauth;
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

    const backendUrl = getBackendUrl();
    const { headers: authHeaders } = extractAuthHeaders(req);

    try {
      const res = await fetch(`${backendUrl}/inference/cardiomegaly-cxr`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(12000),
      });

      if (res.ok) {
        return NextResponse.json(await res.json());
      }
      if (isNonFallbackUpstreamStatus(res.status)) {
        return await relayUpstreamError(res, "Invalid chest radiograph parameter input.");
      }
      return backendUnavailable503("CheXpert Cardiomegaly CXR");
    } catch {
      return backendUnavailable503("CheXpert Cardiomegaly CXR");
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Invalid request payload.";
    return NextResponse.json({ success: false, detail: msg, error: msg }, { status: 400 });
  }
}
