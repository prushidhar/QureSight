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

export function buildForwardHeaders(req: NextRequest, includeJsonContentType = true): Record<string, string> {
  const headers: Record<string, string> = {};
  if (includeJsonContentType) {
    headers["Content-Type"] = "application/json";
  }
  const authHeader = req.headers.get("authorization");
  if (authHeader) {
    headers["Authorization"] = authHeader;
  }
  const cookieHeader = req.headers.get("cookie");
  if (cookieHeader) {
    headers["Cookie"] = cookieHeader;
  }
  const reqId = req.headers.get("x-request-id");
  if (reqId) {
    headers["X-Request-ID"] = reqId;
  }
  return headers;
}

export interface VerifiedSessionResult {
  ok: true;
  user: {
    id: number;
    email: string;
    role: string;
    username?: string;
    fullName?: string | null;
  };
  forwardHeaders: Record<string, string>;
}

export interface RejectedSessionResult {
  ok: false;
  response: NextResponse;
}

async function verifySession(
  req: NextRequest,
  requiredRoles?: string[]
): Promise<VerifiedSessionResult | RejectedSessionResult> {
  const backendUrl = getBackendUrl();
  const forwardHeaders = buildForwardHeaders(req, false);

  if (!forwardHeaders["Authorization"] && !forwardHeaders["Cookie"]) {
    return {
      ok: false,
      response: NextResponse.json(
        { success: false, detail: "Authentication required.", error: "Authentication required." },
        { status: 401 }
      ),
    };
  }

  try {
    const meResp = await fetch(`${backendUrl}/auth/me`, {
      method: "GET",
      headers: forwardHeaders,
      signal: AbortSignal.timeout(5000),
    });

    if (!meResp.ok) {
      const errJson = await meResp.json().catch(() => ({}));
      const msg = errJson.detail || errJson.message || "Authentication required.";
      const respHeaders: Record<string, string> = {};
      const retryAfter = meResp.headers.get("retry-after");
      if (retryAfter) {
        respHeaders["Retry-After"] = retryAfter;
      }
      return {
        ok: false,
        response: NextResponse.json(
          { success: false, detail: msg, error: msg },
          { status: meResp.status, headers: respHeaders }
        ),
      };
    }

    const user = await meResp.json();
    const role = String(user?.role || "").trim().toUpperCase();
    const canonicalRole =
      role === "ADMIN"
        ? "ADMIN"
        : role === "LAB_TECH" || role === "LAB_TECHNICIAN" || role === "TECHNICIAN" || role === "LAB"
        ? "LAB_TECH"
        : role === "CLINICIAN" || role === "USER" || role === "DOCTOR"
        ? "CLINICIAN"
        : "PATIENT";

    if (requiredRoles && !requiredRoles.includes(canonicalRole)) {
      return {
        ok: false,
        response: NextResponse.json(
          {
            success: false,
            detail: `Access denied: role '${canonicalRole || "UNKNOWN"}' is not permitted for this resource.`,
            error: "Forbidden for this role.",
          },
          { status: 403 }
        ),
      };
    }

    return {
      ok: true,
      user: { ...user, role: canonicalRole },
      forwardHeaders: buildForwardHeaders(req, true),
    };
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        {
          success: false,
          detail: "Backend security service unavailable.",
          error: "Backend security service unavailable.",
        },
        { status: 503 }
      ),
    };
  }
}

export async function requireClinicianSession(
  req: NextRequest
): Promise<VerifiedSessionResult | RejectedSessionResult> {
  return verifySession(req, ["CLINICIAN"]);
}

export async function requireClinicalStaffSession(
  req: NextRequest
): Promise<VerifiedSessionResult | RejectedSessionResult> {
  return verifySession(req, ["CLINICIAN", "LAB_TECH"]);
}

export async function requireAuthenticatedSession(
  req: NextRequest
): Promise<VerifiedSessionResult | RejectedSessionResult> {
  return verifySession(req);
}

export async function proxyJsonInference(
  req: NextRequest,
  backendPath: string,
  bodyPayload: unknown,
  verifiedAuth?: VerifiedSessionResult,
  timeoutMs = 15000
): Promise<NextResponse> {
  const auth = verifiedAuth ?? (await requireClinicianSession(req));
  if (!auth.ok) {
    return auth.response;
  }

  const backendUrl = getBackendUrl();
  try {
    const res = await fetch(`${backendUrl}${backendPath}`, {
      method: "POST",
      headers: auth.forwardHeaders,
      body: JSON.stringify(bodyPayload),
      signal: AbortSignal.timeout(timeoutMs),
    });

    const passthroughHeaders: Record<string, string> = {};
    for (const key of ["retry-after", "x-ratelimit-limit", "x-ratelimit-remaining", "x-ratelimit-reset", "x-request-id"]) {
      const val = res.headers.get(key);
      if (val) passthroughHeaders[key] = val;
    }

    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      return NextResponse.json(data, { status: res.status, headers: passthroughHeaders });
    }

    const detailMsg = data.detail || data.message || data.error || "Inference request rejected.";
    return NextResponse.json(
      { success: false, detail: detailMsg, error: detailMsg },
      { status: res.status, headers: passthroughHeaders }
    );
  } catch {
    return NextResponse.json(
      {
        success: false,
        detail: "Clinical inference backend unavailable.",
        error: "Clinical inference backend unavailable.",
      },
      { status: 503 }
    );
  }
}
