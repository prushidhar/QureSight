import { NextRequest, NextResponse } from "next/server";
import { validateClinicalInputs } from "@/lib/clinicalValidation";
import { proxyJsonInference, requireClinicianSession } from "@/lib/serverAuthGuard";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const auth = await requireClinicianSession(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    const validation = validateClinicalInputs("heart-tabular", body ?? {}, { requireAll: true });
    if (!validation.valid) {
      return NextResponse.json(
        {
          success: false,
          detail: validation.message,
          error: validation.message,
          field_errors: validation.errors,
        },
        { status: 422 }
      );
    }
    return await proxyJsonInference(req, "/inference/heart-disease-tabular", body, auth);
  } catch {
    return NextResponse.json(
      { success: false, detail: "Invalid request payload.", error: "Invalid request payload." },
      { status: 400 }
    );
  }
}
