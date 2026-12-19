import { NextRequest, NextResponse } from "next/server";
import { lookupInstantTranslation, type SupportedLanguage } from "@/lib/i18n/translations";
import { requireClinicianSession } from "@/lib/serverAuthGuard";

const MAX_BODY_BYTES = 16_000;
const MAX_TEXT_LENGTH = 4_000;

export async function POST(req: NextRequest) {
  const auth = await requireClinicianSession(req);
  if (!auth.ok) return auth.response;

  if (Number(req.headers.get("content-length") || 0) > MAX_BODY_BYTES) {
    return NextResponse.json({ success: false, error: "Request is too large." }, { status: 413 });
  }

  try {
    const raw = await req.text();
    if (raw.length > MAX_BODY_BYTES) {
      return NextResponse.json({ success: false, error: "Request is too large." }, { status: 413 });
    }
    const body: unknown = JSON.parse(raw);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
    }
    const { text, targetLanguage } = body as { text?: unknown; targetLanguage?: unknown };
    if (
      typeof text !== "string" ||
      text.length > MAX_TEXT_LENGTH ||
      !["en", "te", "hi"].includes(String(targetLanguage))
    ) {
      return NextResponse.json({ success: false, error: "Invalid translation request." }, { status: 400 });
    }

    const language = targetLanguage as SupportedLanguage;
    // Dynamic clinical summaries are deliberately not sent to third-party
    // translators. Translate exact catalog labels locally; preserve other text.
    const translatedText = language === "en" ? text : lookupInstantTranslation(text, language) || text;
    return NextResponse.json({
      success: true,
      translatedText,
      targetLanguage: language,
      translated: translatedText !== text,
      provider: "local-catalog",
    });
  } catch {
    return NextResponse.json({ success: false, error: "Invalid request body." }, { status: 400 });
  }
}
