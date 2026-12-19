import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { lookupInstantTranslation, type SupportedLanguage } from "@/lib/i18n/translations";
import { requireClinicianSession } from "@/lib/serverAuthGuard";
import { checkNextApiRateLimit, readAndValidateJson } from "@/lib/nextApiGuards";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 24_000;
const MAX_BATCH_SIZE = 60;
const MAX_TEXT_LENGTH = 350;

const translateBatchSchema = z.object({
  texts: z.array(z.string().max(MAX_TEXT_LENGTH)).max(MAX_BATCH_SIZE),
  targetLanguage: z.enum(["en", "te", "hi"]),
});

/**
 * Local catalog lookup only. Requires an authenticated clinician session,
 * strict Zod/size validation, and rate limiting. Never forwards arbitrary DOM
 * text to a translation provider.
 */
export async function POST(req: NextRequest) {
  const auth = await requireClinicianSession(req);
  if (!auth.ok) return auth.response;

  const rate = checkNextApiRateLimit("ai:translate-batch", auth.user.id, { maxRequests: 20 });
  if (!rate.ok) return rate.response;

  const parsed = await readAndValidateJson(req, translateBatchSchema, MAX_BODY_BYTES, rate.headers);
  if (!parsed.ok) return parsed.response;

  const { texts, targetLanguage } = parsed.data;
  const language = targetLanguage as SupportedLanguage;
  const translations: Record<string, string> = {};
  for (const source of texts) {
    // Unknown text remains unchanged; only catalog strings are translated.
    translations[source] = language === "en" ? source : lookupInstantTranslation(source, language) || source;
  }

  return NextResponse.json(
    { success: true, translations, provider: "local-catalog" },
    { headers: rate.headers }
  );
}
