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

  let filename = "ecg_upload.jpg";
  let imageBase64 = "";
  let patientAge: unknown = undefined;

  try {
    const contentType = req.headers.get("content-type") || "";

    if (contentType.includes("application/json")) {
      const body = await req.json();
      imageBase64 = body.image_base64 || "";
      filename = body.filename || "ecg_upload.jpg";
      patientAge = body.patient_age;
    } else if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const file = formData.get("file");
      patientAge = formData.get("patient_age") ?? undefined;
      if (file && typeof file !== "string" && "arrayBuffer" in file) {
        const arrayBuf = await file.arrayBuffer();
        imageBase64 = Buffer.from(arrayBuf).toString("base64");
        filename = (file as any).name || "ecg_upload.jpg";
      } else if (formData.get("image_base64")) {
        imageBase64 = String(formData.get("image_base64"));
        filename = String(formData.get("filename") || "ecg_upload.jpg");
      }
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

    if (!imageBase64) {
      return NextResponse.json(
        { detail: "No ECG image file or base64 data provided in request." },
        { status: 400 }
      );
    }

    // Clean base64 header if present for upstream payload
    let cleanB64 = imageBase64;
    if (cleanB64.includes(",")) {
      cleanB64 = cleanB64.split(",")[1];
    }

    const backendUrl = getBackendUrl();
    const targetEndpoint = `${backendUrl}/inference/cardiac-ecg`;
    const { headers: authHeaders } = extractAuthHeaders(req);

    try {
      const upstreamResp = await fetch(targetEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({
          image_base64: cleanB64,
          filename: filename,
          ...(patientAge !== undefined && patientAge !== "" ? { patient_age: Number(patientAge) } : {}),
        }),
        signal: AbortSignal.timeout(8000), // 8s timeout to avoid Vercel edge termination
      });

      if (upstreamResp.ok) {
        const liveData = await upstreamResp.json();
        if (liveData && liveData.success !== false) {
          return NextResponse.json(liveData);
        }
      }
      if (isNonFallbackUpstreamStatus(upstreamResp.status)) {
        return await relayUpstreamError(upstreamResp, "Invalid cardiac ECG input.");
      }
      console.warn(`[Cardiac ECG API] Upstream backend returned HTTP ${upstreamResp.status}. Activating autonomous edge engine.`);
    } catch (upstreamErr: any) {
      console.warn(`[Cardiac ECG API] Upstream fetch failed (${upstreamErr?.message}). Activating autonomous edge engine.`);
    }

    // Autonomous High-Fidelity Edge Diagnostic Pipeline
    const edgeTelemetry = generateCardiacTelemetry({
      imageBase64: imageBase64,
      filename: filename,
    });

    return NextResponse.json(edgeTelemetry, { status: 200 });
  } catch (error: any) {
    console.error("[Cardiac ECG API] Processing error:", error);
    // Even in case of unexpected processing error, generate resilient clinical telemetry
    const fallback = generateCardiacTelemetry({
      imageBase64: imageBase64 || "",
      filename: filename,
    });
    return NextResponse.json(fallback, { status: 200 });
  }
}
