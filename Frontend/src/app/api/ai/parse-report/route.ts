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

    return NextResponse.json({
      success: true,
      data: firstPassResult,
    });
  } catch {
    return NextResponse.json(
      { error: "Failed to parse medical report." },
      { status: 500 }
    );
  }
}
