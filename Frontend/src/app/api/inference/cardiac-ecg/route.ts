import { NextRequest, NextResponse } from "next/server";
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
    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const file = formData.get("file") as File | null;
      const ageRaw = formData.get("patient_age");
      if (ageRaw !== null && ageRaw !== "") {
        patientAge = Number(ageRaw);
      }
      if (file) {
        filename = file.name || "ecg_upload.jpg";
        const arrBuf = await file.arrayBuffer();
        imageBase64 = Buffer.from(arrBuf).toString("base64");
      } else {
        const rawB64 = formData.get("image_base64");
        if (typeof rawB64 === "string") {
          imageBase64 = rawB64;
        }
      }
    } else {
      const body = await req.json();
      imageBase64 = body?.image_base64 || "";
      filename = body?.filename || "ecg_upload.jpg";
      patientAge = body?.patient_age;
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
        { success: false, detail: "No ECG image file or base64 data provided in request." },
        { status: 400 }
      );
    }

    const cleanB64 = imageBase64.includes(",") ? imageBase64.split(",")[1] : imageBase64;
    const backendUrl = getBackendUrl();
    const { headers: authHeaders } = extractAuthHeaders(req);

    const upstreamResp = await fetch(`${backendUrl}/inference/cardiac-ecg`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeaders },
      body: JSON.stringify({
        image_base64: cleanB64,
        filename,
        ...(patientAge !== undefined && patientAge !== "" ? { patient_age: Number(patientAge) } : {}),
      }),
      signal: AbortSignal.timeout(55000),
    });

    if (upstreamResp.ok) {
      const liveData = await upstreamResp.json();
      if (liveData && liveData.success !== false) {
        return NextResponse.json(liveData);
      }
    }
    if (isNonFallbackUpstreamStatus(upstreamResp.status) || upstreamResp.status === 503) {
      return await relayUpstreamError(upstreamResp, "Invalid cardiac ECG input.");
    }
    const errText = await upstreamResp.text().catch(() => "");
    console.error("[cardiac-ecg proxy] unexpected upstream status", upstreamResp.status, errText.slice(0, 200));
    const detail = `Cardiac ECG server returned HTTP ${upstreamResp.status}. No simulated or fallback predictions are returned.`;
    return NextResponse.json(
      { success: false, detail, error: detail, upstream_status: upstreamResp.status },
      { status: 503 }
    );
  } catch (err) {
    const isTimeout =
      err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    if (isTimeout) {
      return NextResponse.json(
        {
          success: false,
          detail: "The cardiac ECG server took too long to wake up (HTTP 504 timeout). Please retry in a few seconds.",
          error: "The cardiac ECG server took too long to wake up (HTTP 504 timeout). Please retry in a few seconds.",
        },
        { status: 504 }
      );
    }
    const reason = err instanceof Error ? err.name : "NetworkError";
    console.error("[cardiac-ecg proxy] upstream fetch error", err);
    const detail = `Trained Cardiac ECG Dual-Engine backend unreachable (${reason}). No simulated or fallback predictions are returned.`;
    return NextResponse.json(
      { success: false, detail, error: detail },
      { status: 503 }
    );
  }
}
