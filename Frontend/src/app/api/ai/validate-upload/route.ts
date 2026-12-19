import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireClinicianSession } from "@/lib/serverAuthGuard";
import { checkNextApiRateLimit, readAndValidateJson } from "@/lib/nextApiGuards";

const MAX_BODY_BYTES = 12_000_000;
const MAX_TEXT_LENGTH = 20_000;

const validateUploadSchema = z.object({
  base64Image: z.string().max(MAX_BODY_BYTES).optional(),
  targetDisease: z.string().max(64).optional(),
  rawText: z.string().max(MAX_TEXT_LENGTH).optional(),
});

/** Local-only upload sanity checks. Patient files are never sent to an AI vendor. */
export async function POST(req: NextRequest) {
  const auth = await requireClinicianSession(req);
  if (!auth.ok) return auth.response;

  const rate = checkNextApiRateLimit("ai:validate-upload", auth.user.id, { maxRequests: 20 });
  if (!rate.ok) return rate.response;

  const parsed = await readAndValidateJson(req, validateUploadSchema, MAX_BODY_BYTES, rate.headers);
  if (!parsed.ok) return parsed.response;

  const { base64Image, targetDisease = "cardiac_ecg", rawText } = parsed.data;

  if (targetDisease === "cardiac_ecg" && typeof base64Image === "string") {
    const encoded = base64Image.includes(",") ? base64Image.slice(base64Image.indexOf(",") + 1) : base64Image;
    if (!/^[A-Za-z0-9+/=\r\n]+$/.test(encoded) || encoded.length < 100 || encoded.length > MAX_BODY_BYTES) {
      return NextResponse.json(
        {
          isValid: false,
          confidence: 1,
          description: "The ECG image payload is malformed or too large.",
        },
        { headers: rate.headers }
      );
    }
    return NextResponse.json(
      {
        isValid: true,
        confidence: 0.5,
        description: "Image format accepted. ECG content still requires clinician review.",
      },
      { headers: rate.headers }
    );
  }

  if (targetDisease === "breast_cancer" && typeof rawText === "string") {
    const markerCount = (rawText.match(/radius|texture|perimeter|area|smoothness|compactness|concavity|cytopathology|biopsy|pathology/gi) || []).length;
    const relevant = markerCount >= 2;
    return NextResponse.json(
      {
        isValid: relevant,
        confidence: relevant ? 0.7 : 0.6,
        description: relevant
          ? "Local check found breast pathology markers. Confirm the extracted values before screening."
          : "No breast pathology markers were found in the document text.",
        rejectionReason: relevant ? undefined : "Upload a pathology report with breast cytology or biomarker measurements.",
      },
      { headers: rate.headers }
    );
  }

  return NextResponse.json(
    {
      isValid: true,
      confidence: 0.5,
      description: "Local content validation is limited. Review this file before using it.",
    },
    { headers: rate.headers }
  );
}
