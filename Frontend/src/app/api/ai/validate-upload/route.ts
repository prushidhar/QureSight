import { NextRequest, NextResponse } from "next/server";
import { requireClinicianSession } from "@/lib/serverAuthGuard";

const MAX_BODY_BYTES = 12_000_000;
const MAX_TEXT_LENGTH = 20_000;

/** Local-only upload sanity checks. Patient files are never sent to an AI vendor. */
export async function POST(req: NextRequest) {
  const auth = await requireClinicianSession(req);
  if (!auth.ok) return auth.response;

  if (Number(req.headers.get("content-length") || 0) > MAX_BODY_BYTES) {
    return NextResponse.json({ success: false, error: "Upload is too large." }, { status: 413 });
  }

  try {
    const body: unknown = await req.json();
    if (!body || typeof body !== "object") {
      return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
    }

    const { base64Image, targetDisease = "cardiac_ecg", rawText } = body as {
      base64Image?: unknown;
      targetDisease?: unknown;
      rawText?: unknown;
    };

    if (targetDisease === "cardiac_ecg" && typeof base64Image === "string") {
      const encoded = base64Image.includes(",") ? base64Image.slice(base64Image.indexOf(",") + 1) : base64Image;
      if (!/^[A-Za-z0-9+/=\r\n]+$/.test(encoded) || encoded.length < 100 || encoded.length > MAX_BODY_BYTES) {
        return NextResponse.json({
          isValid: false,
          confidence: 1,
          description: "The ECG image payload is malformed or too large.",
        });
      }
      return NextResponse.json({
        isValid: true,
        confidence: 0.5,
        description: "Image format accepted. ECG content still requires clinician review.",
      });
    }

    if (targetDisease === "breast_cancer" && typeof rawText === "string") {
      if (rawText.length > MAX_TEXT_LENGTH) {
        return NextResponse.json({ success: false, error: "Document text is too large." }, { status: 413 });
      }
      const markerCount = (rawText.match(/radius|texture|perimeter|area|smoothness|compactness|concavity|cytopathology|biopsy|pathology/gi) || []).length;
      const relevant = markerCount >= 2;
      return NextResponse.json({
        isValid: relevant,
        confidence: relevant ? 0.7 : 0.6,
        description: relevant
          ? "Local check found breast pathology markers. Confirm the extracted values before screening."
          : "No breast pathology markers were found in the document text.",
        rejectionReason: relevant ? undefined : "Upload a pathology report with breast cytology or biomarker measurements.",
      });
    }

    return NextResponse.json({
      isValid: true,
      confidence: 0.5,
      description: "Local content validation is limited. Review this file before using it.",
    });
  } catch {
    return NextResponse.json({ success: false, error: "Invalid request body." }, { status: 400 });
  }
}
