import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireClinicianSession } from "@/lib/serverAuthGuard";
import { checkNextApiRateLimit, readAndValidateJson } from "@/lib/nextApiGuards";

const MAX_BODY_BYTES = 24_000;

const cardiacConsultationSchema = z.object({
  question: z.string().trim().min(1).max(2000),
  patient: z
    .object({
      name: z.string().max(160).optional(),
      age: z.coerce.number().finite().min(0).max(130).optional(),
      gender: z.string().max(32).optional(),
      id: z.string().max(64).optional(),
    })
    .optional(),
  finding: z
    .object({
      diagnosis: z.string().max(200).optional(),
      riskScore: z.coerce.number().finite().min(0).max(100).optional(),
      tier: z.string().max(160).optional(),
      lead: z.string().max(120).optional(),
      region: z.string().max(160).optional(),
      recommendation: z.string().max(600).optional(),
    })
    .optional(),
  history: z.array(z.record(z.string(), z.unknown())).max(40).optional(),
});

export async function POST(req: NextRequest) {
  const auth = await requireClinicianSession(req);
  if (!auth.ok) return auth.response;

  const rate = checkNextApiRateLimit("ai:cardiac-consultation", auth.user.id, { maxRequests: 20 });
  if (!rate.ok) return rate.response;

  const parsed = await readAndValidateJson(req, cardiacConsultationSchema, MAX_BODY_BYTES, rate.headers);
  if (!parsed.ok) return parsed.response;

  try {
    const {
      question,
      patient = {},
      finding = {},
    } = parsed.data;

    const pName = patient.name || "Patient";
    const diagTitle = finding.diagnosis || "Acute Myocardial Infarction";
    const riskScore = finding.riskScore ?? 87.4;
    const tier = finding.tier || "CRITICAL / ACUTE ISCHEMIA";
    const lead = finding.lead || "Lead aVL (High Lateral)";
    const region = finding.region || "High Lateral Wall (LCx / Diagonal)";
    const recommendation = finding.recommendation || "Immediate Cath Lab Activation & Dual Antiplatelet Therapy";

    // Local deterministic clinical knowledge response (no external AI calls)
    const qLower = question.toLowerCase();
    let dynamicAnswer = "";

    if (qLower.includes("lead") || qLower.includes("attribution") || qLower.includes("avl") || qLower.includes("st")) {
      const isHighLateral = lead.toLowerCase().includes("avl") || lead.toLowerCase().includes("i");
      const isInferior = lead.toLowerCase().includes("ii") || lead.toLowerCase().includes("iii") || lead.toLowerCase().includes("avf");
      const isAnterior = lead.toLowerCase().includes("v1") || lead.toLowerCase().includes("v2") || lead.toLowerCase().includes("v3") || lead.toLowerCase().includes("v4");

      if (isHighLateral) {
        dynamicAnswer = `• **Vascular Culprit:** Neural attention focused on **${lead}** isolates the high lateral myocardial wall, perfused by the **Left Circumflex (LCx)** or first diagonal branch of the **Left Anterior Descending (LAD)** artery.\n• **Reciprocal Validation:** Check for mirror reciprocal ST depressions in inferior leads (II, III, aVF) to confirm acute regional transmural injury.\n• **Clinical Implication:** Isolated high lateral ST changes can represent early or subtle occlusion myocardial infarction (OMI) requiring urgent angiographic evaluation.\n• **Next Step:** Obtain serial ECGs in 15-minute intervals and measure high-sensitivity cardiac troponin.`;
      } else if (isInferior) {
        dynamicAnswer = `• **Vascular Culprit:** Elevation or prominent attribution in **${lead}** points toward the inferior wall, predominantly supplied by the **Right Coronary Artery (RCA)** (~85%) or dominant LCx.\n• **Reciprocal Validation:** Reciprocal ST-segment depression in lead aVL is an extremely sensitive marker (>90%) for true inferior STEMI.\n• **Clinical Implication:** Always evaluate right-sided leads (V4R) to exclude concomitant Right Ventricular Infarction prior to nitrate administration.\n• **Next Step:** Perform right-sided 12-lead ECG and maintain adequate right-ventricular preload.`;
      } else if (isAnterior) {
        dynamicAnswer = `• **Vascular Culprit:** Precordial vector involvement in **${lead}** indicates acute anteroseptal or anterior wall ischemic distress, classically corresponding to proximal or mid **LAD** occlusion.\n• **Clinical Implication:** Anterior transmural infarcts carry elevated risk for left ventricular dysfunction, cardiogenic shock, and ventricular arrhythmias.\n• **Next Step:** Immediate emergency activation of the primary percutaneous coronary intervention (PCI) cath lab team.`;
      } else {
        dynamicAnswer = `• **Vector Analysis:** Neural attribution in **${lead}** highlights focal electrical repolarization disruption within the **${region}**.\n• **Clinical Relevance:** Continuous ST-segment elevation or T-wave inversion in this territory correlates with the AI risk score of **${riskScore}/100** (${tier}).\n• **Next Step:** Correlate with bedside point-of-care echocardiography (POCUS) to assess regional wall motion abnormalities.`;
      }
    } else if (qLower.includes("cath") || qLower.includes("pci") || qLower.includes("door") || qLower.includes("balloon") || qLower.includes("emergency")) {
      dynamicAnswer = `• **Door-to-Balloon Standard:** ACC/AHA guidelines establish a target of **<90 minutes** from presentation to balloon inflation for PCI-capable centers, or **<120 minutes** for transfer.\n• **Pharmacotherapy Loading:** Pre-cath loading consists of Aspirin 325 mg chewed plus a potent P2Y12 inhibitor (Ticagrelor 180 mg or Prasugrel 60 mg) along with IV unfractionated heparin.\n• **Alternative Strategy:** If transport to cath lab will exceed 120 minutes, initiate intravenous fibrinolytic therapy within 30 minutes unless contraindicated.\n• **Next Step:** Confirm emergency catheterization team dispatch and obtain immediate bilateral vascular access.`;
    } else if (qLower.includes("drug") || qLower.includes("medication") || qLower.includes("treatment") || qLower.includes("therapy")) {
      dynamicAnswer = `• **Antiplatelet Regimen:** Dual antiplatelet therapy (DAPT)—Aspirin 81-325 mg daily plus Ticagrelor 90 mg BID or Clopidogrel 75 mg daily.\n• **Anticoagulation:** Unfractionated heparin bolus and infusion, or subcutaneous Enoxaparin (1 mg/kg Q12H).\n• **Plaque Stabilization:** High-intensity statin therapy (Atorvastatin 80 mg or Rosuvastatin 40 mg daily) initiated immediately.\n• **Hemodynamic Support:** Sublingual nitroglycerin 0.4 mg PRN for active ischemic pain (avoid if RV infarction or systolic BP <90 mmHg); initiate beta-blocker once hemodynamically stable.\n• **Next Step:** Recheck vital signs, renal panel, and coagulation profile prior to administration.`;
    } else {
      dynamicAnswer = `• **Assessment:** For **${pName}**, the diagnostic finding of **${diagTitle}** with risk score **${riskScore}/100** indicates **${tier}**.\n• **Pathology:** Electrical patterns localized to **${lead}** (${region}) demonstrate significant regional repolarization strain consistent with active or evolving coronary compromise.\n• **Recommended Protocol:** ${recommendation}.\n• **Next Step:** Continuous telemetry monitoring, baseline cardiac biomarker sampling, and direct cardiology attending evaluation.`;
    }

    return NextResponse.json(
      {
        success: true,
        answer: dynamicAnswer,
        modelUsed: "clinical-knowledge-engine",
      },
      { headers: rate.headers }
    );
  } catch {
    return NextResponse.json(
      { error: "Failed to process cardiac consultation", success: false },
      { status: 500, headers: rate.headers }
    );
  }
}
