import { NextRequest, NextResponse } from "next/server";

export function getBackendUrl(): string {
  if (process.env.BACKEND_INTERNAL_URL) {
    return process.env.BACKEND_INTERNAL_URL.replace(/\/$/, "");
  }
  if (process.env.NEXT_PUBLIC_API_URL) {
    return process.env.NEXT_PUBLIC_API_URL.replace(/\/$/, "");
  }
  return "http://127.0.0.1:8000";
}

export function extractAuthHeaders(req: NextRequest): {
  hasAuth: boolean;
  headers: Record<string, string>;
} {
  const headers: Record<string, string> = {};
  const authHeader = req.headers.get("authorization");
  const cookieHeader = req.headers.get("cookie");
  if (authHeader) {
    headers["Authorization"] = authHeader;
  }
  if (cookieHeader) {
    headers["Cookie"] = cookieHeader;
  }
  const hasCookieToken = Boolean(cookieHeader && cookieHeader.includes("access_token="));
  const hasBearer = Boolean(authHeader && authHeader.toLowerCase().startsWith("bearer "));
  return {
    hasAuth: hasBearer || hasCookieToken,
    headers,
  };
}

export function requireAuthOr401(req: NextRequest): NextResponse | null {
  const { hasAuth } = extractAuthHeaders(req);
  if (!hasAuth) {
    return NextResponse.json(
      {
        success: false,
        detail: "Authentication required",
        error: "Authentication required",
      },
      { status: 401 }
    );
  }
  return null;
}

export function isNonFallbackUpstreamStatus(status: number): boolean {
  return status === 400 || status === 401 || status === 403 || status === 413 || status === 422;
}

export async function relayUpstreamError(
  res: Response,
  fallbackMsg: string
): Promise<NextResponse> {
  const errJson = await res.json().catch(() => ({}));
  const detailMsg = errJson.detail || errJson.message || errJson.error || fallbackMsg;
  return NextResponse.json(
    {
      success: false,
      detail: detailMsg,
      error: detailMsg,
      field_errors: errJson.field_errors,
    },
    { status: res.status }
  );
}

export function backendUnavailable503(modelLabel: string): NextResponse {
  const detail = `${modelLabel} backend model is currently unavailable. No simulated or fallback predictions are returned.`;
  return NextResponse.json(
    { success: false, detail, error: detail },
    { status: 503 }
  );
}
