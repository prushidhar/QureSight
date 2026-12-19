import { NextRequest, NextResponse } from "next/server";
import { requireAuthenticatedSession } from "@/lib/serverAuthGuard";

const MAX_BODY_LENGTH = 64_000;
const MAX_MESSAGE_LENGTH = 1_000;

export async function POST(req: NextRequest) {
  const auth = await requireAuthenticatedSession(req);
  if (!auth.ok) return auth.response;

  if (Number(req.headers.get("content-length") || 0) > MAX_BODY_LENGTH) {
    return NextResponse.json({ error: "Request is too large." }, { status: 413 });
  }

  try {
    const raw = await req.text();
    if (raw.length > MAX_BODY_LENGTH) {
      return NextResponse.json({ error: "Request is too large." }, { status: 413 });
    }
    const body: unknown = JSON.parse(raw);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid request." }, { status: 400 });
    }
    const message = (body as { message?: unknown }).message;
    if (typeof message !== "string" || !message.trim() || message.length > MAX_MESSAGE_LENGTH) {
      return NextResponse.json({ error: "Message must be between 1 and 1000 characters." }, { status: 400 });
    }

    // Do not accept patient histories, identifiers, or backend configuration from
    // client-supplied context. This local helper only returns general guidance.
    return NextResponse.json({ reply: generateExpertResponse(message) });
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
}

function generateExpertResponse(query: string): string {
  const q = query.toLowerCase();

  if (q.includes("patient") || q.includes("history") || q.includes("screening") || q.includes("report")) {
    return "Patient-specific records are not included in this assistant request. Use the role-protected Screening History and report views to review authorized records. QureSight results are research decision support and require clinician review.";
  }

  if (["difference", " vs ", "classical", "xgboost", "svm", "quantum"].some((term) => q.includes(term))) {
    return "The committed R2 small-data experiment uses a PennyLane default.qubit simulator and matched WDBC features. At 100% training data, the classical RBF-SVM measured 94.73% accuracy, 0.9265 F1, and 0.0029 s training time; the VQC measured 92.80% accuracy, 0.9008 F1, and 5.8302 s. The VQC did not outperform the classical baseline in this experiment. Results at 50% and 15% are shown in the Benchmarks table. These are simulator research results, not clinical validation or evidence of quantum advantage.";
  }

  if (["hardware", "ibm", "eagle", "qpu", "zne"].some((term) => q.includes(term))) {
    return "Committed quantum comparisons were run locally with PennyLane default.qubit noiseless statevector simulation. This repository contains no verified physical IBM QPU job receipt or measured ZNE run. The optional cloud bridge is unverified and is not used for the reported results.";
  }

  if (q.includes("accuracy") || q.includes("f1") || q.includes("benchmark") || q.includes("significance")) {
    return "Use the Benchmarks page for the committed five-fold R2 accuracy, F1, and training-time results at 100%, 50%, and 15% of the training data. The WDBC 100% split reports a paired McNemar p-value of 0.2392; the current evidence does not establish a statistically significant quantum advantage.";
  }

  return "I can summarize the verified R2 comparison and project evidence. For patient-specific records, use the role-protected screening and report pages. QureSight is a research decision-support prototype, not a diagnostic device.";
}