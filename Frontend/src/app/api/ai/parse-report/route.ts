import { NextRequest, NextResponse } from "next/server";
import { BREAST_CANCER_CANONICAL_SCHEMA, parseCsvReport, parseUnstructuredMedicalText, getSchemaByType } from "@/lib/medicalReportParser";
import { requireClinicianSession } from "@/lib/serverAuthGuard";
import zlib from "zlib";

function extractTextMatches(segment: string): string {
  const matches = segment.match(/\((?:\\.|[^\\()]|\((?:\\.|[^\\()])*\))*\)/g);
  if (!matches) return "";
  return matches
    .map((token) =>
      token.slice(1, -1).replace(/\\([nrt()\\])/g, (_, ch: string) => {
        if (ch === "n") return "\n";
        if (ch === "r") return "\r";
        if (ch === "t") return " ";
        return ch;
      })
    )
    .join(" ");
}

function extractTextFromPdfBuffer(buffer: Buffer): string {
  const chunks: string[] = [];
  const str = buffer.toString("latin1");
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let match;
  while ((match = streamRegex.exec(str)) !== null) {
    const streamData = Buffer.from(match[1], "latin1");
    let decoded = "";
    try {
      decoded = zlib.inflateSync(streamData).toString("latin1");
    } catch {
      decoded = match[1];
    }
    const lineText = extractTextMatches(decoded);
    if (lineText.trim()) {
      chunks.push(lineText);
    }
  }
  const combined = chunks.join("\n").trim();
  if (combined.length > 0) return combined;
  const fallbackParens = extractTextMatches(str);
  return fallbackParens.trim() || buffer.toString("utf8");
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireClinicianSession(req);
    if (!auth.ok) return auth.response;

    const body = await req.json();
    let { rawText, base64Data, fileName = "medical_report.pdf", schemaType = "breast-cancer" } = body;

    if (base64Data && (!rawText || rawText.length < 50)) {
      const buf = Buffer.from(base64Data, "base64");
      rawText = extractTextFromPdfBuffer(buf);
    }

    if (!rawText || typeof rawText !== "string") {
      return NextResponse.json(
        { error: "Invalid payload: rawText or base64Data is required." },
        { status: 400 }
      );
    }

    // 1. First-pass rule & regex alias parsing (or CSV table parsing when CSV is provided)
    const isCsvLike =
      fileName.toLowerCase().endsWith(".csv") ||
      (rawText.includes(",") && rawText.split(/\r?\n/).filter((l: string) => l.trim()).length >= 2 && !rawText.includes(":"));
    const firstPassResult = isCsvLike
      ? parseCsvReport(rawText, fileName, schemaType)
      : parseUnstructuredMedicalText(rawText, fileName, schemaType);

    // 2. Check if GEMINI_API_KEY is present for deep semantic resolution of unmapped items
    const apiKey = process.env.GEMINI_API_KEY;
    if (apiKey && firstPassResult.missingFieldKeys.length > 0) {
      try {
        const schema = getSchemaByType(schemaType);
        const targetFieldsDescription = schema
          .map((f) => `- ${f.key} (${f.label} in ${f.unit}, typical range ${f.min}-${f.max})`)
          .join("\n");

        const prompt = `You are a strict clinical laboratory data extractor for ${schemaType} medical screening.
Given the following medical text, extract the exact numerical values for the target fields.
TARGET FIELDS:
${targetFieldsDescription}

CRITICAL RULES:
1. ONLY map the variable names. NEVER modify, round, or alter any numbers. Copy exact numbers.
2. Return ONLY a valid JSON object matching: {"patient_id": "...", "fields": {"${schema[0]?.key || "feature"}": 1.0}}

MEDICAL TEXT:
${rawText.slice(0, 3000)}`;

        const geminiRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig: { responseMimeType: "application/json" },
            }),
          }
        );

        if (geminiRes.ok) {
          const geminiData = await geminiRes.json();
          const jsonText = geminiData.candidates?.[0]?.content?.parts?.[0]?.text;
          if (jsonText) {
            const parsedAi = JSON.parse(jsonText);
            if (parsedAi.fields) {
              for (const [k, v] of Object.entries(parsedAi.fields)) {
                const num = parseFloat(String(v));
                if (!isNaN(num) && firstPassResult.missingFieldKeys.includes(k)) {
                  firstPassResult.extractedFields[k] = num;
                  const idx = firstPassResult.fieldMatches.findIndex((m) => m.key === k);
                  if (idx !== -1) {
                    firstPassResult.fieldMatches[idx] = {
                      ...firstPassResult.fieldMatches[idx],
                      extractedValue: num,
                      matchType: "ai_semantic",
                      confidence: 0.98,
                      rawLabel: "AI Semantic Match (from Pathology Notes)",
                    };
                  }
                }
              }
              if (parsedAi.patient_id) {
                firstPassResult.patientId = String(parsedAi.patient_id);
              }
            }
          }
        }
      } catch (aiErr) {
        console.warn("Gemini AI extraction fallback warning:", aiErr);
      }
    }

    return NextResponse.json({
      success: true,
      data: firstPassResult,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: "Failed to parse medical report.", details: err.message },
      { status: 500 }
    );
  }
}
