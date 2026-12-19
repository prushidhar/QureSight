import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireClinicianSession } from "@/lib/serverAuthGuard";
import { checkNextApiRateLimit, readAndValidateJson } from "@/lib/nextApiGuards";

const MAX_BODY_BYTES = 32_000;

const synthesizeSchema = z.object({
  biomarkers: z.record(z.string(), z.unknown()).optional(),
  prediction: z.string().max(200).optional(),
  confidence: z.coerce.number().finite().min(0).max(100).optional(),
  risk_score: z.coerce.number().finite().min(0).max(100).optional(),
  risk_tier: z.string().max(200).optional(),
  risk_tag: z.string().max(100).optional(),
  model_engine: z.string().max(160).optional(),
  execution_mode: z.string().max(64).optional(),
  shap_attributions: z
    .array(
      z.object({
        featureName: z.string().max(160).optional(),
        measuredValue: z.union([z.string().max(64), z.number().finite(), z.null()]).optional(),
        direction: z.string().max(64).optional(),
      })
    )
    .max(50)
    .optional(),
  patient_info: z
    .object({
      name: z.string().max(160).optional(),
      patient_id: z.string().max(64).optional(),
      age: z.coerce.number().finite().min(0).max(130).optional(),
      gender: z.string().max(32).optional(),
    })
    .optional(),
  condition: z.string().max(120).optional(),
  modality: z.string().max(120).optional(),
  modality_title: z.string().max(160).optional(),
  lead_detected: z.string().max(120).optional(),
  anatomical_lead: z.string().max(120).optional(),
  anatomical_region: z.string().max(160).optional(),
  vascular_territory: z.string().max(160).optional(),
  clinical_recommendation: z.string().max(600).optional(),
});

export async function POST(req: NextRequest) {
  const auth = await requireClinicianSession(req);
  if (!auth.ok) return auth.response;

  const rate = checkNextApiRateLimit("ai:synthesize-analysis", auth.user.id, { maxRequests: 20 });
  if (!rate.ok) return rate.response;

  const parsed = await readAndValidateJson(req, synthesizeSchema, MAX_BODY_BYTES, rate.headers);
  if (!parsed.ok) return parsed.response;

  try {
    const body = parsed.data;
    const {
      biomarkers = {},
      prediction = "Benign",
      confidence = 90.0,
      risk_score = 15.0,
      risk_tier = "LOW RISK (BENIGN / NON-NEOPLASTIC)",
      risk_tag = "LOW_RISK",
      model_engine = "Quantum Model (8-Qubit VQC)",
      shap_attributions = [],
      patient_info = {}
    } = body;

    const patientName = patient_info.name || "Patient";
    const patientId = patient_info.patient_id || "";
    const numericRisk = Number.isFinite(Number(risk_score)) ? Number(risk_score) : 0;
    const numericConf = Number.isFinite(Number(confidence)) ? Number(confidence) : 0;

    const isCardiac = body.condition === "cardiac" || body.modality === "ecg" || Boolean(body.lead_detected);
    const isBreastBiopsy =
      body.condition === "breast-cancer" ||
      body.condition === "breast_cancer" ||
      (!body.modality_title && biomarkers.radius_mean !== undefined && !isCardiac);
    const modalityTitle = body.modality_title || (isCardiac ? "12-Lead Cardiac ECG" : isBreastBiopsy ? "Breast Cytopathology Screening" : "Multi-Domain Clinical Screening");
    const leadDetected = body.lead_detected || body.anatomical_lead || "";
    const anatomicalRegion = body.anatomical_region || body.vascular_territory || "";
    const clinicalRec = body.clinical_recommendation || "";
    const driverText = shap_attributions.length > 0
      ? shap_attributions
          .slice(0, 3)
          .map((a) => `${a.featureName ?? "Feature"} (${a.measuredValue ?? "N/A"})`)
          .join(", ")
      : "";

    let fallbackText = "";
    let impression = "";

    if (isCardiac) {
      if (prediction === "Myocardial Infarction" || numericRisk >= 85) {
        impression = "High-priority ischemic pattern flagged (screening output — not a diagnosis).";
        fallbackText = `The 12-lead ECG screening for ${patientName} flags acute-pattern changes with a cardiac risk score of ${numericRisk.toFixed(1)} out of 100 (${numericConf.toFixed(1)}% model score). Primary attribution was localized to ${leadDetected || "Lead V2 / Anterior leads"} (${anatomicalRegion || "coronary territory"}). Urgent emergency cardiology evaluation is strongly advised; confirm clinically with a qualified physician.`;
      } else if (prediction === "Abnormal Heartbeat" || (numericRisk >= 60 && numericRisk < 85)) {
        impression = "Rhythm irregularity flagged requiring electrophysiology review (not a diagnosis).";
        fallbackText = `The 12-lead ECG screening for ${patientName} flags an irregular rhythm pattern with an elevated cardiac risk score of ${numericRisk.toFixed(1)} out of 100 (${numericConf.toFixed(1)}% model score). Conduction variations mapped predominantly to ${leadDetected || "Lead II / Rhythm strip"}. Telemetric monitoring and cardiology consultation are recommended to confirm.`;
      } else if (prediction === "History of MI" || (numericRisk >= 35 && numericRisk < 60)) {
        impression = "Prior-scar-like pattern flagged; correlate clinically (not a diagnosis).";
        fallbackText = `The 12-lead ECG screening for ${patientName} shows localized changes consistent with prior ischemic scarring, with a moderate cardiac risk score of ${numericRisk.toFixed(1)} out of 100. Findings correspond to ${leadDetected || "inferior/septal leads"}. Follow-up clinical correlation and echocardiography are advised.`;
      } else {
        impression = "Normal sinus rhythm pattern detected on screening (confirm clinically).";
        fallbackText = `The 12-lead ECG screening for ${patientName} shows a normal physiological sinus rhythm pattern (${numericConf.toFixed(1)}% model score) with a low cardiac risk score of ${numericRisk.toFixed(1)} out of 100 across ${leadDetected || "all 12 leads"}. Continue routine checkups and confirm clinically with a physician.`;
      }
    } else if (!isBreastBiopsy) {
      const isElevated = numericRisk >= 50 || /high|elevated|critical|positive|detected|indicated/i.test(`${risk_tag} ${risk_tier} ${prediction}`);
      impression = isElevated
        ? `${modalityTitle} flags elevated clinical risk requiring follow-up (not a diagnosis).`
        : `${modalityTitle} markers appear within reference limits (confirm clinically).`;
      const driverNote = driverText
        ? `Key evaluated biomarkers in this screening include ${driverText}.`
        : `All panel biomarkers were evaluated simultaneously across dual screening pipelines.`;
      fallbackText = `${isElevated ? "Notice" : "Summary"}: the ${modalityTitle} screening for ${patientName} indicates "${prediction}" with a risk index of ${numericRisk.toFixed(1)} out of 100 (${numericConf.toFixed(1)}% model score). ${driverNote} ${clinicalRec || (isElevated ? "We recommend scheduling a physician follow-up and confirmatory testing promptly." : "Routine preventive checkups and baseline health monitoring are advised.")}`;
    } else {
      const isCritical = risk_tag === "CRITICAL_RISK" || numericRisk >= 85;
      const isHigh = risk_tag === "HIGH_RISK" || (numericRisk >= 65 && numericRisk < 85);
      const isBorderline = risk_tag === "BORDERLINE" || (numericRisk >= 45 && numericRisk < 65);
      const isMild = risk_tag === "MILD_SUSPICION" || (numericRisk >= 25 && numericRisk < 45);

      if (isCritical) {
        impression = "High-grade cellular atypia flagged requiring urgent clinical workup (not a diagnosis).";
        fallbackText = `The biopsy screening for ${patientName} shows an elevated risk score of ${numericRisk.toFixed(1)} out of 100 with a Critical Risk tag (${numericConf.toFixed(1)}% model score). The examined measurements exhibit significant enlargement and irregular, deeply indented borders. Immediate follow-up with a physician and oncology specialist is strongly recommended.`;
      } else if (isHigh) {
        impression = "Elevated cellular irregularity flagged for confirmatory review (not a diagnosis).";
        fallbackText = `The biopsy screening for ${patientName} indicates an elevated risk score of ${numericRisk.toFixed(1)} out of 100 under the High Risk tag (${numericConf.toFixed(1)}% model score). Measurements show noticeable nuclear enlargement and irregular contour patterns. Prompt physician consultation and confirmatory imaging/pathology are recommended.`;
      } else if (isBorderline) {
        impression = "Intermediate cellular atypia in the borderline zone (not a diagnosis).";
        fallbackText = `The biopsy screening for ${patientName} shows borderline measurements with a moderate risk score of ${numericRisk.toFixed(1)} out of 100 under the Borderline Atypia tag (${numericConf.toFixed(1)}% model score). Mild size and contour variations warrant closer clinical review and follow-up testing.`;
      } else if (isMild) {
        impression = "Mild cellular variation favoring benign tissue (confirm clinically).";
        fallbackText = `The biopsy screening for ${patientName} shows a low-to-moderate risk score of ${numericRisk.toFixed(1)} out of 100 under the Mild Suspicion tag (${numericConf.toFixed(1)}% model score). Measurements are predominantly uniform with slight variations. Routine physician follow-up is recommended to confirm stability.`;
      } else {
        impression = "Low-risk benign-appearing cell measurements (confirm clinically).";
        fallbackText = `The biopsy screening for ${patientName} shows a low risk score of ${numericRisk.toFixed(1)} out of 100 (${numericConf.toFixed(1)}% model score) under the Low Risk tag. Measured cells fall near typical benign reference ranges. Continue routine checkups and confirm clinically.`;
      }
    }

    const aiSynthesis = {
      risk_score: Number(numericRisk.toFixed(1)),
      risk_tag,
      risk_tier,
      clinical_impression: impression,
      summary_paragraph: fallbackText,
    };

    return NextResponse.json(
      {
        success: true,
        source: "local-deterministic-engine",
        patient_id: patientId,
        patient_name: patientName,
        model_engine,
        risk_score: aiSynthesis.risk_score,
        risk_tag: aiSynthesis.risk_tag,
        risk_tier: aiSynthesis.risk_tier,
        clinical_impression: aiSynthesis.clinical_impression,
        summary: aiSynthesis.summary_paragraph,
        synthesis: {
          summary_paragraph: aiSynthesis.summary_paragraph,
          executive_summary: aiSynthesis.summary_paragraph,
          morphological_breakdown: aiSynthesis.summary_paragraph,
          clinical_impression: aiSynthesis.clinical_impression,
          risk_score: aiSynthesis.risk_score,
          risk_tag: aiSynthesis.risk_tag,
          risk_tier: aiSynthesis.risk_tier,
        },
        generated_at: new Date().toISOString(),
      },
      { headers: rate.headers }
    );
  } catch {
    return NextResponse.json(
      { success: false, error: "Failed to generate clinical summary." },
      { status: 500, headers: rate.headers }
    );
  }
}
