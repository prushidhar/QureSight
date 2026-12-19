import { NextRequest, NextResponse } from "next/server";
import { lookupInstantTranslation, type SupportedLanguage } from "@/lib/i18n/translations";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 24_000;
const MAX_BATCH_SIZE = 60;
const MAX_TEXT_LENGTH = 350;

/**
 * Local catalog lookup only. Never forward arbitrary DOM text to a translation
 * provider: a text node may contain patient names, identifiers, or test results.
 */
export async function POST(req: NextRequest) {
  const length = Number(req.headers.get("content-length") || 0);
  if (length > MAX_BODY_BYTES) {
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

    const { texts, targetLanguage } = body as { texts?: unknown; targetLanguage?: unknown };
    if (
      !Array.isArray(texts) ||
      texts.length > MAX_BATCH_SIZE ||
      !["en", "te", "hi"].includes(String(targetLanguage)) ||
      texts.some((text) => typeof text !== "string" || text.length > MAX_TEXT_LENGTH)
    ) {
      return NextResponse.json({ success: false, error: "Invalid translation request." }, { status: 400 });
    }

    const language = targetLanguage as SupportedLanguage;
    const translations: Record<string, string> = {};
    for (const source of texts as string[]) {
      // Unknown text remains unchanged; only catalog strings are translated.
      translations[source] = language === "en" ? source : lookupInstantTranslation(source, language) || source;
    }

    return NextResponse.json({ success: true, translations, provider: "local-catalog" });
  } catch {
    return NextResponse.json({ success: false, error: "Invalid request body." }, { status: 400 });
  }
}
