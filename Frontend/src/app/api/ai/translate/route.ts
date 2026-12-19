import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { lookupInstantTranslation, type SupportedLanguage } from "@/lib/i18n/translations";
import { requireClinicianSession } from "@/lib/serverAuthGuard";
import { checkNextApiRateLimit, readAndValidateJson } from "@/lib/nextApiGuards";

const MAX_BODY_BYTES = 16_000;
const MAX_TEXT_LENGTH = 4_000;

const translateSchema = z.object({
  text: z.string().max(MAX_TEXT_LENGTH),
  targetLanguage: z.enum(["en", "te", "hi"]),
});

export async function POST(req: NextRequest) {
  const auth = await requireClinicianSession(req);
  if (!auth.ok) return auth.response;

  const rate = checkNextApiRateLimit("ai:translate", auth.user.id, { maxRequests: 20 });
  if (!rate.ok) return rate.response;

  const parsed = await readAndValidateJson(req, translateSchema, MAX_BODY_BYTES, rate.headers);
  if (!parsed.ok) return parsed.response;

  const { text, targetLanguage } = parsed.data;
  const language = targetLanguage as SupportedLanguage;
  // Dynamic clinical summaries are deliberately not sent to third-party
  // translators. Translate exact catalog labels locally; preserve other text.
  const translatedText = language === "en" ? text : lookupInstantTranslation(text, language) || text;
  return NextResponse.json(
    {
      success: true,
      translatedText,
      targetLanguage: language,
      translated: translatedText !== text,
      provider: "local-catalog",
    },
    { headers: rate.headers }
  );
}
