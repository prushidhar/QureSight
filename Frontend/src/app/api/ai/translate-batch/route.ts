import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

async function translateSingleFallback(text: string, targetLanguage: string): Promise<string> {
  // 1. Fast stateless Google Translate GTX endpoint (no API key or strict daily quota lock)
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=${encodeURIComponent(
      targetLanguage
    )}&dt=t&q=${encodeURIComponent(text)}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(4500) });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data?.[0])) {
        const joined = data[0]
          .map((part: any) => (Array.isArray(part) && typeof part[0] === "string" ? part[0] : ""))
          .join("")
          .trim();
        if (joined) return joined;
      }
    }
  } catch {
    // fall through to MyMemory
  }

  // 2. MyMemory backup
  try {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
      text
    )}&langpair=en|${encodeURIComponent(targetLanguage)}`;
    const res = await fetch(url, {
      headers: { "User-Agent": "QureSight-Platform/1.0" },
      signal: AbortSignal.timeout(4500),
    });
    if (res.ok) {
      const data = await res.json();
      const translated = data?.responseData?.translatedText;
      if (
        translated &&
        typeof translated === "string" &&
        !translated.toLowerCase().includes("mymemory warning") &&
        !translated.toLowerCase().includes("quota exceeded")
      ) {
        return translated;
      }
    }
  } catch {
    // keep original on network failure
  }

  return text;
}

export async function POST(req: NextRequest) {
  try {
    const { texts, targetLanguage } = await req.json();

    if (!Array.isArray(texts) || !targetLanguage) {
      return NextResponse.json(
        { success: false, error: "texts array and targetLanguage are required" },
        { status: 400 }
      );
    }

    const cleanTexts = texts
      .map((t) => (typeof t === "string" ? t : ""))
      .slice(0, 60);

    if (targetLanguage === "en" || cleanTexts.length === 0) {
      const map: Record<string, string> = {};
      for (const t of cleanTexts) map[t] = t;
      return NextResponse.json({ success: true, translations: map });
    }

    const langLabel =
      targetLanguage === "te"
        ? "Telugu (తెలుగు)"
        : targetLanguage === "hi"
          ? "Hindi (हिन्दी)"
          : targetLanguage;

    const resultMap: Record<string, string> = {};
    const geminiApiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;

    // Try Gemini batch JSON translation first if configured
    if (geminiApiKey) {
      try {
        const prompt = `Translate each English UI/medical label below into simple, accurate ${langLabel}.
Return ONLY a valid JSON array of strings with the EXACT same length and order (${cleanTexts.length} items). Do not alter numbers, units, or IDs.
Input JSON:
${JSON.stringify(cleanTexts)}`;

        const gRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${geminiApiKey}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig: { temperature: 0.1 },
            }),
            signal: AbortSignal.timeout(8000),
          }
        );

        if (gRes.ok) {
          const gJson = await gRes.json();
          const rawOut = gJson?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || "";
          const cleaned = rawOut.replace(/^```json\s*/i, "").replace(/```$/, "").trim();
          const parsed = JSON.parse(cleaned);
          if (Array.isArray(parsed) && parsed.length === cleanTexts.length) {
            cleanTexts.forEach((src, i) => {
              resultMap[src] = typeof parsed[i] === "string" && parsed[i].trim() ? parsed[i] : src;
            });
            return NextResponse.json({ success: true, translations: resultMap, provider: "gemini" });
          }
        }
      } catch {
        // Fallback to parallel gtx/MyMemory below
      }
    }

    // Parallel HTTP translation in controlled chunks
    const CHUNK = 12;
    for (let i = 0; i < cleanTexts.length; i += CHUNK) {
      const slice = cleanTexts.slice(i, i + CHUNK);
      const translatedSlice = await Promise.all(
        slice.map((item) => translateSingleFallback(item, targetLanguage))
      );
      slice.forEach((src, idx) => {
        resultMap[src] = translatedSlice[idx] || src;
      });
    }

    return NextResponse.json({ success: true, translations: resultMap, provider: "gtx" });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Batch translation error" },
      { status: 500 }
    );
  }
}
