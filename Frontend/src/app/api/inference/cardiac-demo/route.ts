import { NextRequest, NextResponse } from "next/server";
import { generateCardiacTelemetry } from "@/lib/cardiacInferenceEngine";
import { validatePatientDemographics } from "@/lib/clinicalValidation";
import {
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

  const backendUrl = getBackendUrl();
  const targetEndpoint = `${backendUrl}/inference/cardiac-demo`;
  const { headers: authHeaders } = extractAuthHeaders(req);

  try {
    const resp = await fetch(targetEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders },
      body: JSON.stringify({ sample_type: sampleType, ...(patientAge !== undefined ? { patient_age: patientAge } : {}) }),
      signal: AbortSignal.timeout(8000), // Fast 8s timeout to avoid Vercel edge termination
    });

    if (resp.ok) {
      const liveData = await resp.json();
      if (liveData && liveData.success !== false) {
        return NextResponse.json(liveData);
      }
    }
    if (isNonFallbackUpstreamStatus(resp.status)) {
      return await relayUpstreamError(resp, "Invalid cardiac demo parameter.");
    }
    console.warn(`[Cardiac Demo API] Upstream backend returned HTTP ${resp.status}. Activating autonomous edge engine.`);
  } catch (error: any) {
    console.warn(`[Cardiac Demo API] Upstream fetch note (${error?.message}). Activating autonomous edge engine.`);
  }

  // Autonomous Edge Engine Fallback
  const edgeTelemetry = generateCardiacTelemetry({
    sampleType: sampleType,
    filename: `sample_${sampleType}.jpg`,
  });

  return NextResponse.json(edgeTelemetry, { status: 200 });
}
