import { NextRequest, NextResponse } from "next/server";
import { validatePatientDemographics } from "@/lib/clinicalValidation";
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

  let sampleType = "mi";
  let patientAge: unknown = undefined;
  try {
    const body = await req.json();
    sampleType = (body.sample_type || "mi").toLowerCase().trim();
    patientAge = body.patient_age;
  } catch {
    // keep default sample_type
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

  const backendUrl = getBackendUrl();
  const { headers: authHeaders } = extractAuthHeaders(req);

  try {
    const resp = await fetch(`${backendUrl}/inference/cardiac-demo`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders },
      body: JSON.stringify({ sample_type: sampleType, ...(patientAge !== undefined ? { patient_age: patientAge } : {}) }),
      signal: AbortSignal.timeout(12000),
    });

    if (resp.ok) {
      const liveData = await resp.json();
      if (liveData && liveData.success !== false) {
        return NextResponse.json(liveData);
      }
    }
    if (isNonFallbackUpstreamStatus(resp.status) || resp.status === 404 || resp.status === 503) {
      return await relayUpstreamError(resp, "Cardiac ECG demo engine error.");
    }
    return backendUnavailable503("Trained Cardiac ECG Dual-Engine");
  } catch {
    return backendUnavailable503("Trained Cardiac ECG Dual-Engine");
  }
}
