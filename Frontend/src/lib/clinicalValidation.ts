/**
 * ====================================================================================================
 * QureSight — Clinical Normal-Range Input Validation Engine
 * ====================================================================================================
 * Single source of truth for physiological / normal-range biomarker validation across:
 *   - Manual UI form inputs
 *   - Single & Batch CSV/JSON/PDF uploads
 *   - Next.js Edge/API routes (mirroring Backend Pydantic schemas)
 * ====================================================================================================
 */

export type ClinicalModuleKey =
  | "breast-cancer"
  | "chronic-kidney"
  | "heart-tabular"
  | "hepatitis-c"
  | "liver-ilpd"
  | "neurological"
  | "cardiomegaly-cxr";

export interface ClinicalRangeRule {
  key: string;
  label: string;
  unit: string;
  min: number;
  max: number;
  normalReference: string;
  aliases?: string[];
  integerOnly?: boolean;
}

export interface ClinicalValidationResult {
  valid: boolean;
  errors: Record<string, string>;
  errorList: string[];
  message: string | null;
}

export const BREAST_CANCER_CLINICAL_RANGES: Record<string, ClinicalRangeRule> = {
  radius_mean: {
    key: "radius_mean",
    label: "Cell Size (Radius)",
    unit: "μm",
    min: 4.0,
    max: 35.0,
    normalReference: "6.0 - 15.0 μm (benign)",
  },
  texture_mean: {
    key: "texture_mean",
    label: "Surface Texture",
    unit: "std",
    min: 5.0,
    max: 50.0,
    normalReference: "9.0 - 22.0 std",
  },
  perimeter_mean: {
    key: "perimeter_mean",
    label: "Cell Perimeter",
    unit: "μm",
    min: 25.0,
    max: 250.0,
    normalReference: "43.0 - 95.0 μm",
  },
  area_mean: {
    key: "area_mean",
    label: "Nuclear Area",
    unit: "μm²",
    min: 50.0,
    max: 3500.0,
    normalReference: "140 - 650 μm²",
  },
  smoothness_mean: {
    key: "smoothness_mean",
    label: "Border Smoothness",
    unit: "idx",
    min: 0.01,
    max: 0.40,
    normalReference: "0.05 - 0.11 idx",
  },
  compactness_mean: {
    key: "compactness_mean",
    label: "Compactness Index",
    unit: "idx",
    min: 0.001,
    max: 0.60,
    normalReference: "0.02 - 0.12 idx",
  },
  concavity_mean: {
    key: "concavity_mean",
    label: "Indentation Depth",
    unit: "idx",
    min: 0.0,
    max: 0.60,
    normalReference: "0.00 - 0.09 idx",
  },
  concave_points_mean: {
    key: "concave_points_mean",
    label: "Indentation Count",
    unit: "cnt",
    min: 0.0,
    max: 0.35,
    normalReference: "0.00 - 0.05 cnt",
  },
};

export const CHRONIC_KIDNEY_CLINICAL_RANGES: Record<string, ClinicalRangeRule> = {
  age: {
    key: "age",
    label: "Patient Age",
    unit: "years",
    min: 10.0,
    max: 100.0,
    normalReference: "18 - 85 years",
    aliases: ["patient_age"],
  },
  blood_pressure: {
    key: "blood_pressure",
    label: "Systolic Blood Pressure",
    unit: "mmHg",
    min: 50.0,
    max: 200.0,
    normalReference: "90 - 120 mmHg",
    aliases: ["bp"],
  },
  specific_gravity: {
    key: "specific_gravity",
    label: "Urine Specific Gravity",
    unit: "sg",
    min: 1.005,
    max: 1.035,
    normalReference: "1.015 - 1.025",
    aliases: ["sg"],
  },
  albumin: {
    key: "albumin",
    label: "Albuminuria Level",
    unit: "scale",
    min: 0.0,
    max: 5.0,
    normalReference: "0 (negative)",
    aliases: ["al"],
  },
  blood_glucose_random: {
    key: "blood_glucose_random",
    label: "Random Blood Glucose",
    unit: "mg/dL",
    min: 50.0,
    max: 500.0,
    normalReference: "70 - 140 mg/dL",
    aliases: ["bgr"],
  },
  blood_urea: {
    key: "blood_urea",
    label: "Blood Urea Nitrogen",
    unit: "mg/dL",
    min: 10.0,
    max: 250.0,
    normalReference: "15 - 40 mg/dL",
    aliases: ["bu"],
  },
  serum_creatinine: {
    key: "serum_creatinine",
    label: "Serum Creatinine",
    unit: "mg/dL",
    min: 0.3,
    max: 15.0,
    normalReference: "0.6 - 1.3 mg/dL",
    aliases: ["sc"],
  },
  hemoglobin: {
    key: "hemoglobin",
    label: "Hemoglobin",
    unit: "g/dL",
    min: 3.0,
    max: 20.0,
    normalReference: "12.0 - 17.5 g/dL",
    aliases: ["hemo"],
  },
};

export const HEART_TABULAR_CLINICAL_RANGES: Record<string, ClinicalRangeRule> = {
  age: {
    key: "age",
    label: "Patient Age",
    unit: "years",
    min: 18.0,
    max: 100.0,
    normalReference: "18 - 100 years",
    aliases: ["patient_age"],
  },
  sex: {
    key: "sex",
    label: "Biological Sex",
    unit: "code",
    min: 0,
    max: 1,
    normalReference: "0 = Female, 1 = Male",
    integerOnly: true,
  },
  cp: {
    key: "cp",
    label: "Chest Pain Type",
    unit: "code",
    min: 0,
    max: 3,
    normalReference: "0 - 3",
    integerOnly: true,
  },
  trestbps: {
    key: "trestbps",
    label: "Resting Blood Pressure",
    unit: "mmHg",
    min: 70.0,
    max: 240.0,
    normalReference: "90 - 130 mmHg",
  },
  chol: {
    key: "chol",
    label: "Serum Cholesterol",
    unit: "mg/dL",
    min: 100.0,
    max: 600.0,
    normalReference: "< 200 mg/dL",
  },
  fbs: {
    key: "fbs",
    label: "Fasting Blood Sugar > 120",
    unit: "flag",
    min: 0,
    max: 1,
    normalReference: "0 or 1",
    integerOnly: true,
  },
  restecg: {
    key: "restecg",
    label: "Resting ECG Code",
    unit: "code",
    min: 0,
    max: 2,
    normalReference: "0 - 2",
    integerOnly: true,
  },
  thalach: {
    key: "thalach",
    label: "Maximum Heart Rate",
    unit: "bpm",
    min: 60.0,
    max: 220.0,
    normalReference: "100 - 190 bpm",
  },
  exang: {
    key: "exang",
    label: "Exercise-Induced Angina",
    unit: "flag",
    min: 0,
    max: 1,
    normalReference: "0 or 1",
    integerOnly: true,
  },
  oldpeak: {
    key: "oldpeak",
    label: "ST Depression (Oldpeak)",
    unit: "mm",
    min: 0.0,
    max: 7.0,
    normalReference: "0.0 - 2.0 mm",
  },
  slope: {
    key: "slope",
    label: "ST Slope Code",
    unit: "code",
    min: 0,
    max: 2,
    normalReference: "0 - 2",
    integerOnly: true,
  },
  ca: {
    key: "ca",
    label: "Fluoroscopy Vessel Count",
    unit: "count",
    min: 0,
    max: 4,
    normalReference: "0 - 3",
    integerOnly: true,
  },
  thal: {
    key: "thal",
    label: "Thallium Stress Code",
    unit: "code",
    min: 0,
    max: 3,
    normalReference: "1 - 3",
    integerOnly: true,
  },
};

export const HEPATITIS_CLINICAL_RANGES: Record<string, ClinicalRangeRule> = {
  Age: {
    key: "Age",
    label: "Patient Age",
    unit: "years",
    min: 18.0,
    max: 100.0,
    normalReference: "18 - 100 years",
    aliases: ["age", "patient_age"],
  },
  ALB: {
    key: "ALB",
    label: "Serum Albumin",
    unit: "g/L",
    min: 15.0,
    max: 65.0,
    normalReference: "35 - 50 g/L",
  },
  ALP: {
    key: "ALP",
    label: "Alkaline Phosphatase",
    unit: "U/L",
    min: 15.0,
    max: 500.0,
    normalReference: "35 - 120 U/L",
  },
  ALT: {
    key: "ALT",
    label: "Alanine Aminotransferase",
    unit: "U/L",
    min: 5.0,
    max: 400.0,
    normalReference: "7 - 55 U/L",
  },
  AST: {
    key: "AST",
    label: "Aspartate Aminotransferase",
    unit: "U/L",
    min: 5.0,
    max: 400.0,
    normalReference: "8 - 48 U/L",
  },
  BIL: {
    key: "BIL",
    label: "Total Bilirubin",
    unit: "µmol/L",
    min: 1.0,
    max: 200.0,
    normalReference: "3 - 21 µmol/L",
  },
  CHE: {
    key: "CHE",
    label: "Cholinesterase",
    unit: "kU/L",
    min: 1.0,
    max: 20.0,
    normalReference: "5 - 12 kU/L",
  },
  CHOL: {
    key: "CHOL",
    label: "Cholesterol",
    unit: "mmol/L",
    min: 1.5,
    max: 15.0,
    normalReference: "3.5 - 5.2 mmol/L",
  },
  CREA: {
    key: "CREA",
    label: "Serum Creatinine",
    unit: "µmol/L",
    min: 25.0,
    max: 400.0,
    normalReference: "53 - 106 µmol/L",
  },
  GGT: {
    key: "GGT",
    label: "Gamma-Glutamyl Transferase",
    unit: "U/L",
    min: 5.0,
    max: 700.0,
    normalReference: "8 - 61 U/L",
  },
  PROT: {
    key: "PROT",
    label: "Total Protein",
    unit: "g/L",
    min: 35.0,
    max: 100.0,
    normalReference: "60 - 83 g/L",
  },
};

export const LIVER_ILPD_CLINICAL_RANGES: Record<string, ClinicalRangeRule> = {
  Age: {
    key: "Age",
    label: "Patient Age",
    unit: "years",
    min: 10.0,
    max: 100.0,
    normalReference: "10 - 100 years",
    aliases: ["age", "patient_age"],
  },
  Gender: {
    key: "Gender",
    label: "Biological Sex",
    unit: "code",
    min: 0,
    max: 1,
    normalReference: "0 = Female, 1 = Male",
    integerOnly: true,
  },
  Total_Bilirubin: {
    key: "Total_Bilirubin",
    label: "Total Bilirubin",
    unit: "mg/dL",
    min: 0.1,
    max: 75.0,
    normalReference: "0.2 - 1.2 mg/dL",
  },
  Direct_Bilirubin: {
    key: "Direct_Bilirubin",
    label: "Direct Bilirubin",
    unit: "mg/dL",
    min: 0.05,
    max: 35.0,
    normalReference: "0.0 - 0.3 mg/dL",
  },
  Alkaline_Phosphotase: {
    key: "Alkaline_Phosphotase",
    label: "Alkaline Phosphatase",
    unit: "IU/L",
    min: 40.0,
    max: 2500.0,
    normalReference: "44 - 147 IU/L",
  },
  Alamine_Aminotransferase: {
    key: "Alamine_Aminotransferase",
    label: "Alanine Aminotransferase (ALT)",
    unit: "IU/L",
    min: 5.0,
    max: 2000.0,
    normalReference: "7 - 56 IU/L",
  },
  Aspartate_Aminotransferase: {
    key: "Aspartate_Aminotransferase",
    label: "Aspartate Aminotransferase (AST)",
    unit: "IU/L",
    min: 5.0,
    max: 5000.0,
    normalReference: "10 - 40 IU/L",
  },
  Total_Protiens: {
    key: "Total_Protiens",
    label: "Total Proteins",
    unit: "g/dL",
    min: 2.0,
    max: 10.5,
    normalReference: "6.0 - 8.3 g/dL",
  },
  Albumin: {
    key: "Albumin",
    label: "Serum Albumin",
    unit: "g/dL",
    min: 0.5,
    max: 6.0,
    normalReference: "3.4 - 5.4 g/dL",
  },
  Albumin_and_Globulin_Ratio: {
    key: "Albumin_and_Globulin_Ratio",
    label: "Albumin/Globulin Ratio",
    unit: "ratio",
    min: 0.1,
    max: 3.0,
    normalReference: "1.0 - 2.2",
  },
};

export const NEUROLOGICAL_CLINICAL_RANGES: Record<string, ClinicalRangeRule> = {
  age: {
    key: "age",
    label: "Patient Age",
    unit: "years",
    min: 18.0,
    max: 100.0,
    normalReference: "18 - 100 years",
    aliases: ["patient_age"],
  },
  eeg_alpha_beta_ratio: {
    key: "eeg_alpha_beta_ratio",
    label: "EEG Alpha/Beta Ratio",
    unit: "ratio",
    min: 0.3,
    max: 5.0,
    normalReference: "1.5 - 3.5",
  },
  eeg_theta_power: {
    key: "eeg_theta_power",
    label: "EEG Theta Power",
    unit: "µV²",
    min: 5.0,
    max: 100.0,
    normalReference: "10 - 45 µV²",
  },
  motor_tremor_hz: {
    key: "motor_tremor_hz",
    label: "Resting Motor Tremor",
    unit: "Hz",
    min: 0.0,
    max: 15.0,
    normalReference: "0 - 2.5 Hz",
  },
  reaction_time_ms: {
    key: "reaction_time_ms",
    label: "Psychomotor Reaction Time",
    unit: "ms",
    min: 120.0,
    max: 1000.0,
    normalReference: "180 - 300 ms",
  },
  speech_jitter_pct: {
    key: "speech_jitter_pct",
    label: "Speech Jitter",
    unit: "%",
    min: 0.05,
    max: 5.0,
    normalReference: "< 1.0 %",
  },
  speech_shimmer_db: {
    key: "speech_shimmer_db",
    label: "Speech Shimmer",
    unit: "dB",
    min: 0.02,
    max: 2.0,
    normalReference: "< 0.35 dB",
  },
  cognitive_mmse: {
    key: "cognitive_mmse",
    label: "Mini-Mental State Exam (MMSE)",
    unit: "score",
    min: 0.0,
    max: 30.0,
    normalReference: "24 - 30",
  },
};

export const CARDIOMEGALY_CXR_RANGES: Record<string, ClinicalRangeRule> = {
  measured_ctr: {
    key: "measured_ctr",
    label: "Cardiothoracic Ratio (CTR)",
    unit: "ratio",
    min: 0.25,
    max: 0.85,
    normalReference: "0.42 - 0.49 (normal < 0.50)",
    aliases: ["ctr"],
  },
};

export const CLINICAL_RANGE_MAP: Record<ClinicalModuleKey, Record<string, ClinicalRangeRule>> = {
  "breast-cancer": BREAST_CANCER_CLINICAL_RANGES,
  "chronic-kidney": CHRONIC_KIDNEY_CLINICAL_RANGES,
  "heart-tabular": HEART_TABULAR_CLINICAL_RANGES,
  "hepatitis-c": HEPATITIS_CLINICAL_RANGES,
  "liver-ilpd": LIVER_ILPD_CLINICAL_RANGES,
  "neurological": NEUROLOGICAL_CLINICAL_RANGES,
  "cardiomegaly-cxr": CARDIOMEGALY_CXR_RANGES,
};

function parseStrictNumeric(raw: unknown): number | null {
  if (typeof raw === "boolean" || raw === null || raw === undefined) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * Validates all clinical fields for a target module against valid physiological bounds.
 * When `requireAll` is true, omitted keys are also rejected with a clear error message.
 */
export function validateClinicalInputs(
  moduleKey: ClinicalModuleKey,
  values: Record<string, unknown>,
  options: { requireAll?: boolean } = {}
): ClinicalValidationResult {
  const { requireAll = true } = options;
  const rules = CLINICAL_RANGE_MAP[moduleKey];
  const errors: Record<string, string> = {};
  const errorList: string[] = [];

  for (const [fieldKey, rule] of Object.entries(rules)) {
    let raw = values[fieldKey];
    if (raw === undefined && rule.aliases) {
      for (const alias of rule.aliases) {
        if (values[alias] !== undefined) {
          raw = values[alias];
          break;
        }
      }
    }

    if (raw === undefined) {
      if (requireAll) {
        const msg = `${rule.label} (${fieldKey}) is required within [${rule.min}, ${rule.max}] ${rule.unit}.`;
        errors[fieldKey] = msg;
        errorList.push(msg);
      }
      continue;
    }

    const num = parseStrictNumeric(raw);
    if (num === null) {
      const msg = `${rule.label} (${fieldKey}) must be a valid finite number within [${rule.min}, ${rule.max}] ${rule.unit}.`;
      errors[fieldKey] = msg;
      errorList.push(msg);
      continue;
    }

    if (num < rule.min || num > rule.max) {
      const msg = `${rule.label} (${fieldKey}=${num}) is outside valid clinical range [${rule.min}, ${rule.max}] ${rule.unit}.`;
      errors[fieldKey] = msg;
      errorList.push(msg);
      continue;
    }

    if (rule.integerOnly && !Number.isInteger(num)) {
      const msg = `${rule.label} (${fieldKey}=${num}) must be a whole discrete clinical code.`;
      errors[fieldKey] = msg;
      errorList.push(msg);
    }
  }

  // Biophysical cross-field sanity checks
  if (moduleKey === "hepatitis-c") {
    if (values.Sex !== undefined || requireAll) {
      const sexNorm = typeof values.Sex === "string" ? values.Sex.trim().toLowerCase() : "";
      if (!["m", "f", "male", "female"].includes(sexNorm)) {
        const msg = "Biological Sex (Sex) must be 'm' (Male) or 'f' (Female).";
        errors.Sex = msg;
        errorList.push(msg);
      }
    }
    const alb = parseStrictNumeric(values.ALB);
    const prot = parseStrictNumeric(values.PROT);
    if (alb !== null && prot !== null && alb > prot) {
      const msg = `Serum Albumin (ALB=${alb} g/L) cannot exceed Total Protein (PROT=${prot} g/L).`;
      errors.ALB = msg;
      errorList.push(msg);
    }
  } else if (moduleKey === "liver-ilpd") {
    const totalBil = parseStrictNumeric(values.Total_Bilirubin);
    const directBil = parseStrictNumeric(values.Direct_Bilirubin);
    if (totalBil !== null && directBil !== null && directBil > totalBil) {
      const msg = `Direct Bilirubin (${directBil} mg/dL) cannot exceed Total Bilirubin (${totalBil} mg/dL).`;
      errors.Direct_Bilirubin = msg;
      errorList.push(msg);
    }
    const totalProt = parseStrictNumeric(values.Total_Protiens);
    const alb = parseStrictNumeric(values.Albumin);
    if (totalProt !== null && alb !== null && alb > totalProt) {
      const msg = `Serum Albumin (${alb} g/dL) cannot exceed Total Proteins (${totalProt} g/dL).`;
      errors.Albumin = msg;
      errorList.push(msg);
    }
  }

  return {
    valid: errorList.length === 0,
    errors,
    errorList,
    message: errorList.length > 0 ? errorList.join(" ") : null,
  };
}

export interface PatientDemographicsInput {
  name?: string | null;
  age?: string | number | null;
  minAge?: number;
  maxAge?: number;
  requireName?: boolean;
  requireAge?: boolean;
  contextLabel?: string;
}

/**
 * Validates common-sense patient demographics (realistic age bounds and non-numeric placeholder names)
 * before a clinical screening job is dispatched.
 */
export function validatePatientDemographics(
  input: PatientDemographicsInput
): ClinicalValidationResult {
  const {
    name,
    age,
    minAge = 1,
    maxAge = 110,
    requireName = false,
    requireAge = false,
    contextLabel = "clinical screening",
  } = input;

  const errors: Record<string, string> = {};
  const errorList: string[] = [];

  const trimmedName = typeof name === "string" ? name.trim() : "";
  if (requireName && !trimmedName) {
    const msg = "Patient full name is required before running screening.";
    errors.patientName = msg;
    errorList.push(msg);
  } else if (trimmedName.length > 0) {
    if (trimmedName.length < 2 || !/[a-zA-Z\u0900-\u097F\u0C00-\u0C7F]/.test(trimmedName) || /^\d+$/.test(trimmedName)) {
      const msg = "Patient name must contain valid alphabetic characters (not numbers or single characters).";
      errors.patientName = msg;
      errorList.push(msg);
    }
  }

  const rawAgeStr = age === undefined || age === null ? "" : String(age).trim();
  if (requireAge && !rawAgeStr) {
    const msg = `Patient Age is required within [${minAge}, ${maxAge}] years for ${contextLabel}.`;
    errors.patientAge = msg;
    errorList.push(msg);
  } else if (rawAgeStr.length > 0) {
    const numAge = parseStrictNumeric(age);
    if (numAge === null || numAge < minAge || numAge > maxAge) {
      const msg = `Patient Age (${rawAgeStr}) is invalid: must be between ${minAge} and ${maxAge} years for ${contextLabel}.`;
      errors.patientAge = msg;
      errorList.push(msg);
    }
  }

  return {
    valid: errorList.length === 0,
    errors,
    errorList,
    message: errorList.length > 0 ? errorList.join(" ") : null,
  };
}
