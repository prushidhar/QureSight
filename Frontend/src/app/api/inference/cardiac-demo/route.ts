import { NextRequest, NextResponse } from "next/server";
import { generateCardiacTelemetry } from "@/lib/cardiacInferenceEngine";
import { validatePatientDemographics } from "@/lib/clinicalValidation";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function getBackendUrl(): string {
  if (process.env.BACKEND_INTERNAL_URL) {
    return process.env.BACKEND_INTERNAL_URL.replace(/\/$/, "");
  }
  if (process.env.NEXT_PUBLIC_API_URL) {
    return process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, "");
  }
  return "http://127.0.0.1:8000";
}

export async function POST(req: NextRequest) {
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

  try {
    const resp = await fetch(targetEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sample_type: sampleType, ...(patientAge !== undefined ? { patient_age: patientAge } : {}) }),
      signal: AbortSignal.timeout(8000), // Fast 8s timeout to avoid Vercel edge termination
    });

    if (resp.ok) {
      const liveData = await resp.json();
      if (liveData && liveData.success !== false) {
        return NextResponse.json(liveData);
      }
    }
    if (resp.status === 400 || resp.status === 422) {
      const errJson = await resp.json().catch(() => ({}));
      const detailMsg = errJson.detail || errJson.message || "Invalid cardiac demo parameter.";
      return NextResponse.json({ success: false, detail: detailMsg, error: detailMsg }, { status: resp.status });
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
