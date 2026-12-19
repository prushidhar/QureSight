import { NextRequest, NextResponse } from "next/server";
import { validatePatientDemographics } from "@/lib/clinicalValidation";
import { proxyJsonInference, requireClinicalStaffSession } from "@/lib/serverAuthGuard";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const auth = await requireClinicalStaffSession(req);
  if (!auth.ok) return auth.response;

  let filename = "ecg_upload.jpg";
  let imageBase64 = "";
  let patientAge: unknown = undefined;
  let patientId: unknown = undefined;
  let ecgSamples: unknown = undefined;
  let samplingRateHz: unknown = undefined;

  try {
    const contentType = req.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const body = await req.json();
      imageBase64 = body?.image_base64 || "";
      filename = body?.filename || "ecg_upload.jpg";
      patientAge = body?.patient_age;
      patientId = body?.patient_id;
      ecgSamples = body?.ecg_samples;
      samplingRateHz = body?.sampling_rate_hz;
    } else if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const file = formData.get("file");
      patientAge = formData.get("patient_age") ?? undefined;
      patientId = formData.get("patient_id") ?? undefined;
      if (file && typeof file !== "string" && "arrayBuffer" in file) {
        const arrayBuf = await file.arrayBuffer();
        imageBase64 = Buffer.from(arrayBuf).toString("base64");
        filename = (file as File).name || "ecg_upload.jpg";
      } else if (formData.get("image_base64")) {
        imageBase64 = String(formData.get("image_base64"));
        filename = String(formData.get("filename") || "ecg_upload.jpg");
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

    if (ecgSamples !== undefined || samplingRateHz !== undefined) {
      return await proxyJsonInference(
        req,
        "/inference/cardiac-ecg",
        {
          ecg_samples: ecgSamples,
          sampling_rate_hz: samplingRateHz,
          ...(patientAge !== undefined && patientAge !== "" ? { patient_age: Number(patientAge) } : {}),
          ...(patientId ? { patient_id: String(patientId) } : {}),
        },
        auth,
        55000
      );
    }

    if (!imageBase64) {
      return NextResponse.json(
        { success: false, detail: "No ECG image file or base64 data provided in request." },
        { status: 400 }
      );
    }

    const cleanB64 = imageBase64.includes(",") ? imageBase64.split(",")[1] : imageBase64;
    return await proxyJsonInference(
      req,
      "/inference/cardiac-ecg",
      {
        image_base64: cleanB64,
        filename,
        ...(patientAge !== undefined && patientAge !== "" ? { patient_age: Number(patientAge) } : {}),
        ...(patientId ? { patient_id: String(patientId) } : {}),
      },
      auth,
      55000
    );
  } catch {
    return NextResponse.json(
      { success: false, detail: "Invalid cardiac ECG request payload.", error: "Invalid request payload." },
      { status: 400 }
    );
  }
}
