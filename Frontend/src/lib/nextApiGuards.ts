import { NextRequest, NextResponse } from "next/server";
import type { ZodType } from "zod";

interface RateBucket {
  count: number;
  resetAt: number;
}

const DEFAULT_WINDOW_MS = 60_000;
const DEFAULT_MAX_REQUESTS = 20;
const MAX_BUCKETS = 5_000;

// In-memory per-instance limiter. Multi-replica deployments should front Next.js
// API routes with a shared edge/Redis rate limiter.
const rateBuckets = new Map<string, RateBucket>();

function getConfiguredMaxRequests(fallback: number): number {
  const raw = process.env.NEXT_API_RATE_LIMIT_PER_MIN;
  if (!raw) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.min(600, Math.floor(parsed));
}

function pruneExpiredBuckets(now: number): void {
  if (rateBuckets.size < MAX_BUCKETS) return;
  for (const [key, bucket] of rateBuckets.entries()) {
    if (bucket.resetAt <= now) {
      rateBuckets.delete(key);
    }
  }
  if (rateBuckets.size >= MAX_BUCKETS) {
    const firstKey = rateBuckets.keys().next().value;
    if (firstKey) rateBuckets.delete(firstKey);
  }
}

export function checkNextApiRateLimit(
  routeKey: string,
  userId: number | string,
  options?: { maxRequests?: number; windowMs?: number }
): { ok: true; headers: Record<string, string> } | { ok: false; response: NextResponse } {
  const now = Date.now();
  const windowMs = options?.windowMs ?? DEFAULT_WINDOW_MS;
  const limit = getConfiguredMaxRequests(options?.maxRequests ?? DEFAULT_MAX_REQUESTS);
  const bucketKey = `${routeKey}:user:${String(userId)}`;

  pruneExpiredBuckets(now);

  let bucket = rateBuckets.get(bucketKey);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + windowMs };
    rateBuckets.set(bucketKey, bucket);
  }

  bucket.count += 1;
  const remaining = Math.max(0, limit - bucket.count);
  const resetSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
  const headers: Record<string, string> = {
    "X-RateLimit-Limit": String(limit),
    "X-RateLimit-Remaining": String(remaining),
    "X-RateLimit-Reset": String(resetSec),
  };

  if (bucket.count > limit) {
    headers["Retry-After"] = String(resetSec);
    return {
      ok: false,
      response: NextResponse.json(
        {
          success: false,
          error: "Too many requests. Please wait before retrying.",
          detail: "Rate limit exceeded for this endpoint.",
        },
        { status: 429, headers }
      ),
    };
  }

  return { ok: true, headers };
}

export async function readAndValidateJson<T>(
  req: NextRequest,
  schema: ZodType<T>,
  maxBodyBytes: number,
  rateHeaders: Record<string, string> = {}
): Promise<{ ok: true; data: T } | { ok: false; response: NextResponse }> {
  const contentLength = Number(req.headers.get("content-length") || 0);
  if (Number.isFinite(contentLength) && contentLength > maxBodyBytes) {
    return {
      ok: false,
      response: NextResponse.json(
        { success: false, error: "Request body is too large." },
        { status: 413, headers: rateHeaders }
      ),
    };
  }

  let rawText = "";
  try {
    rawText = await req.text();
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { success: false, error: "Unable to read request body." },
        { status: 400, headers: rateHeaders }
      ),
    };
  }

  if (Buffer.byteLength(rawText, "utf8") > maxBodyBytes) {
    return {
      ok: false,
      response: NextResponse.json(
        { success: false, error: "Request body is too large." },
        { status: 413, headers: rateHeaders }
      ),
    };
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { success: false, error: "Malformed JSON request body." },
        { status: 400, headers: rateHeaders }
      ),
    };
  }

  const result = schema.safeParse(parsedJson);
  if (!result.success) {
    // Expose field paths only — never echo rejected patient/dynamic input values.
    const fields = Array.from(
      new Set(result.error.issues.map((issue) => issue.path.join(".") || "body"))
    ).slice(0, 8);
    return {
      ok: false,
      response: NextResponse.json(
        {
          success: false,
          error: "Invalid request payload.",
          invalidFields: fields,
        },
        { status: 400, headers: rateHeaders }
      ),
    };
  }

  return { ok: true, data: result.data };
}

export function resetNextApiRateLimitsForTests(): void {
  rateBuckets.clear();
}
