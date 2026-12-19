import { NextRequest, NextResponse } from "next/server";
import { validateClinicalInputs } from "@/lib/clinicalValidation";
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
    const validation = validateClinicalInputs("hepatitis-c", body ?? {}, { requireAll: true });
    if (!validation.valid) {
      return NextResponse.json(
        { success: false, detail: validation.message, error: validation.message, field_errors: validation.errors },
        { status: 422 }
      );
    }

    const backendUrl = getBackendUrl();
    const { headers: authHeaders } = extractAuthHeaders(req);

    try {
      const res = await fetch(`${backendUrl}/inference/hepatitis-c`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(12000),
      });

      if (res.ok) {
        return NextResponse.json(await res.json());
      }
      if (isNonFallbackUpstreamStatus(res.status)) {
        return await relayUpstreamError(res, "Invalid hepatology serum biomarker input.");
      }
      return backendUnavailable503("Hepatitis C & Liver Fibrosis");
    } catch {
      return backendUnavailable503("Hepatitis C & Liver Fibrosis");
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Invalid request payload.";
    return NextResponse.json({ success: false, detail: msg, error: msg }, { status: 400 });
  }
}
