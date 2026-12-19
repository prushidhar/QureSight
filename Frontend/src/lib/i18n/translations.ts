/**
 * ====================================================================================================
 * QureSight — Multilingual Dictionary (English, Telugu, Hindi)
 * ====================================================================================================
 * Instant 0ms translations for core navigation, 8 clinical screening suites,
 * input validation messages, reports, and verdicts.
 * ====================================================================================================
 */

export type SupportedLanguage = "en" | "te" | "hi";

export interface LanguageOption {
  code: SupportedLanguage;
  label: string;
  nativeLabel: string;
  shortLabel: string;
}

export const PRIMARY_LANGUAGES: LanguageOption[] = [
  { code: "en", label: "English", nativeLabel: "English", shortLabel: "EN" },
  { code: "te", label: "Telugu", nativeLabel: "తెలుగు", shortLabel: "తెలుగు" },
  { code: "hi", label: "Hindi", nativeLabel: "हिन्दी", shortLabel: "हिन्दी" },
];

export const AI_SUMMARY_LANGUAGES = [
  { code: "en", name: "English", flag: "🌐" },
  { code: "te", name: "Telugu (తెలుగు)", flag: "🇮🇳" },
  { code: "hi", name: "Hindi (हिन्दी)", flag: "🇮🇳" },
  { code: "es", name: "Spanish (Español)", flag: "🇪🇸" },
  { code: "fr", name: "French (Français)", flag: "🇫🇷" },
  { code: "de", name: "German (Deutsch)", flag: "🇩🇪" },
  { code: "ja", name: "Japanese (日本語)", flag: "🇯🇵" },
  { code: "ar", name: "Arabic (العربية)", flag: "🇸🇦" },
];

export const INSTANT_TRANSLATIONS: Record<"te" | "hi", Record<string, string>> = {
  te: {
    // Brand & Navigation
    "Clinical Intelligence Suite": "క్లినికల్ ఇంటెలిజెన్స్ సూట్",
    "Clinical Core": "క్లినికల్ కోర్",
    "Clinical Workstation": "క్లినికల్ వర్క్‌స్టేషన్",
    "Patient Intake Hub": "రోగి నమోదు కేంద్రం",
    "Patient Case History": "రోగి కేసు చరిత్ర",
    "Intelligence & Compute": "ఇంటెలిజెన్స్ & కంప్యూట్",
    "Clinical Analytics": "క్లినికల్ విశ్లేషణలు",
    "Clinical Insights": "క్లినికల్ అంతర్దృష్టులు",
    "Evidence Matrix": "ఆధారాల పట్టిక",
    "Benchmarks": "బెంచ్‌మార్క్‌లు",
    "Hardware": "హార్డ్‌వేర్",
    "Quantum Lab": "క్వాంటం ల్యాబ్",
    "Observatory": "అబ్జర్వేటరీ",
    "Model Arena": "మోడల్ అరీనా",
    "Notifications": "నోటిఫికేషన్‌లు",
    "Settings": "సెట్టింగ్‌లు",
    "Account": "ఖాతా",
    "Sign In": "సైన్ ఇన్",
    "Sign Up": "సైన్ అప్",
    "Sign Out": "సైన్ అవుట్",
    "Welcome Back": "తిరిగి స్వాగతం",
    "Quantum Simulator": "క్వాంటం సిమ్యులేటర్",
    "Active": "యాక్టివ్",
    "Locked": "లాక్ చేయబడింది",
    "Back to Screening Terminals": "స్క్రీనింగ్ టెర్మినల్స్‌కు తిరిగి వెళ్ళండి",
    "Back to Screening Studio": "స్క్రీనింగ్ స్టూడియోకు తిరిగి వెళ్ళండి",

    // Suites & Intake
    "Breast Cytopathology Biopsy Studio": "రొమ్ము కణజాల బయాప్సీ స్టూడియో",
    "12-Lead Electrocardiogram (ECG)": "12-లీడ్ ఎలక్ట్రోకార్డియోగ్రామ్ (ECG)",
    "Cardiovascular Hemodynamics (CAD)": "హృదయ రక్తప్రసరణ (CAD)",
    "Hepatic Functional Panel": "కాలేయ పనితీరు పరీక్ష",
    "Nephrology & Renal Function": "మూత్రపిండాల పనితీరు విభాగం",
    "Chronic Kidney Disease (CKD) Studio": "దీర్ఘకాలిక మూత్రపిండ వ్యాధి (CKD) స్టూడియో",
    "Thoracic Radiograph (CXR)": "ఛాతీ ఎక్స్-రే (CXR)",
    "Hepatitis C Staging & Fibrosis": "హెపటైటిస్ సి & ఫైబ్రోసిస్ నిర్ధారణ",
    "Cognitive Profile & Neurological Studio": "మెదడు & నాడీ సంబంధిత స్టూడియో",

    // Forms & Actions
    "Single Patient": "ఒకే రోగి",
    "Batch Screening": "బ్యాచ్ స్క్రీనింగ్",
    "Patient Information & Intake Details": "రోగి సమాచారం & నమోదు వివరాలు",
    "Patient Clinical Intake Profile": "రోగి క్లినికల్ ప్రొఫైల్",
    "Patient Full Name": "రోగి పూర్తి పేరు",
    "Patient ID": "రోగి ID",
    "Patient ID / MRN": "రోగి ID / MRN",
    "Age (Years)": "వయస్సు (సంవత్సరాలు)",
    "Gender": "లింగం",
    "Female": "స్త్రీ",
    "Male": "పురుషుడు",
    "Cell Measurements": "కణాల కొలతలు",
    "Upload Report": "రిపోర్ట్ అప్‌లోడ్",
    "Upload Lab Report": "ల్యాబ్ రిపోర్ట్ అప్‌లోడ్",
    "Auto-fill from Lab Report (.PDF, .CSV, .JSON)": "ల్యాబ్ రిపోర్ట్ నుండి ఆటో-ఫిల్ (.PDF, .CSV, .JSON)",
    "Reset": "రీసెట్",
    "Run Inference": "పరీక్ష ప్రారంభించండి",
    "Evaluate Renal Panel": "మూత్రపిండ పరీక్ష విశ్లేషించండి",
    "Start New Patient Screening": "కొత్త రోగి స్క్రీనింగ్ ప్రారంభించండి",
    "Start New": "కొత్తది ప్రారంభించండి",
    "Translate": "అనువదించు",
    "Cancel": "రద్దు చేయి",
    "Apply to Screening Form": "స్క్రీనింగ్ ఫారమ్‌కు వర్తింపజేయి",

    // Results, Explainability & Reports
    "Dual-Engine Comparison": "ద్వంద్వ ఇంజిన్ పోలిక",
    "Classical Baseline Ensemble": "క్లాసికల్ బేస్‌లైన్ మోడల్",
    "Classical Baseline": "క్లాసికల్ బేస్‌లైన్",
    "Quantum Model (8-Qubit VQC)": "క్వాంటం మోడల్ (8-క్యూబిట్ VQC)",
    "Quantum VQC (4-Qubit)": "క్వాంటం VQC (4-క్యూబిట్)",
    "Top Contributing Features & Biomarker Drivers": "ప్రధాన కారక లక్షణాలు & బయోమార్కర్లు",
    "Biomarker Risk Drivers & Attributions": "బయోమార్కర్ ప్రమాద కారకాలు",
    "Download 1-Page Clinician Report (.pdf)": "1-పేజీ వైద్యుని రిపోర్ట్ డౌన్‌లోడ్ (.pdf)",
    "1-Page Clinician Report (.pdf)": "1-పేజీ వైద్యుని రిపోర్ట్ (.pdf)",
    "View Comprehensive Diagnostic Dossier & Explainability": "పూర్తి డయాగ్నస్టిక్ రిపోర్ట్ & వివరణ చూడండి",
    "Clinical Recommendation:": "వైద్యుల సిఫార్సు:",
    "Recommended Clinical Follow-Up": "తదుపరి వైద్య సలహా",
    "Input Validation Rejected": "ఇన్‌పుట్ చెల్లుబాటు తిరస్కరించబడింది",
    "Risk Score": "రిస్క్ స్కోర్",
    "Estimated GFR (CKD-EPI 2021)": "అంచనా వేసిన GFR (CKD-EPI 2021)",
    "Consensus": "సమ్మతి",
    "Concordant": "ఏకీభవించింది",
    "Discordant": "భిన్నాభిప్రాయం",

    // Outcomes
    "Benign": "సాధారణ (బినైన్)",
    "Malignant": "క్యాన్సర్ ప్రమాదం (మాలిగ్నెంట్)",
    "Normal Kidney Function": "సాధారణ మూత్రపిండ పనితీరు",
    "Chronic Kidney Disease Likely": "దీర్ఘకాలిక మూత్రపిండ వ్యాధి అవకాశం ఉంది",
    "Normal": "సాధారణం",
    "Myocardial Infarction": "గుండెపోటు (మయోకార్డియల్ ఇన్ఫార్క్షన్)",
    "History of MI": "గత గుండెపోటు చరిత్ర",
    "Abnormal Heartbeat": "అసాధారణ గుండె స్పందన",
    "Normal / Low Risk": "సాధారణ / తక్కువ ప్రమాదం",
    "Abnormal / High Risk": "అసాధారణ / అధిక ప్రమాదం",
    "LOW RISK": "తక్కువ ప్రమాదం",
    "MODERATE RISK": "మధ్యస్థ ప్రమాదం",
    "HIGH RISK": "అధిక ప్రమాదం",
    "CRITICAL RISK": "తీవ్ర ప్రమాదం",
    "BORDERLINE": "సరిహద్దు స్థాయి",

    // Biomarker Names
    "Cell Size (Radius)": "కణ పరిమాణం (వ్యాసార్థం)",
    "Surface Texture": "ఉపరితల ఆకృతి",
    "Cell Perimeter": "కణ చుట్టుకొలత",
    "Nuclear Area": "కణ కేంద్రక వైశాల్యం",
    "Border Smoothness": "అంచు మృదుత్వం",
    "Compactness": "సాంద్రత (కాంపాక్ట్‌నెస్)",
    "Indentation Depth": "లోతు గీతలు (కాంకేవిటీ)",
    "Indentation Count": "గీతల సంఖ్య",
    "Serum Creatinine": "సీరం క్రియాటినిన్",
    "Albuminuria": "అల్బుమినూరియా",
    "Blood Urea Nitrogen": "బ్లడ్ యూరియా నైట్రోజన్",
    "Hemoglobin": "హీమోగ్లోబిన్",
    "Systolic BP": "సిస్టోలిక్ బిపి",
    "Platform Language": "ప్లాట్‌ఫారమ్ భాష",
  },
  hi: {
    // Brand & Navigation
    "Clinical Intelligence Suite": "क्लिनिकल इंटेलिजेंस सूट",
    "Clinical Core": "क्लिनिकल कोर",
    "Clinical Workstation": "क्लिनिकल वर्कस्टेशन",
    "Patient Intake Hub": "मरीज़ पंजीकरण केंद्र",
    "Patient Case History": "मरीज़ केस इतिहास",
    "Intelligence & Compute": "इंटेलिजेंस और कंप्यूट",
    "Clinical Analytics": "क्लिनिकल एनालिटिक्स",
    "Clinical Insights": "क्लिनिकल अंतर्दृष्टि",
    "Evidence Matrix": "साक्ष्य तालिका",
    "Benchmarks": "बेंचमार्क",
    "Hardware": "हार्डवेयर",
    "Quantum Lab": "क्वांटम लैब",
    "Observatory": "ऑब्जर्वेटरी",
    "Model Arena": "मॉडल एरिना",
    "Notifications": "सूचनाएं",
    "Settings": "सेटिंग्स",
    "Account": "खाता",
    "Sign In": "साइन इन करें",
    "Sign Up": "साइन अप करें",
    "Sign Out": "साइन आउट",
    "Welcome Back": "वापसी पर स्वागत है",
    "Quantum Simulator": "क्वांटम सिम्युलेटर",
    "Active": "सक्रिय",
    "Locked": "लॉक किया गया",
    "Back to Screening Terminals": "स्क्रीनिंग टर्मिनल पर वापस जाएं",
    "Back to Screening Studio": "स्क्रीनिंग स्टूडियो पर वापस जाएं",

    // Suites & Intake
    "Breast Cytopathology Biopsy Studio": "स्तन कोशिका बायोप्सी स्टूडियो",
    "12-Lead Electrocardiogram (ECG)": "12-लीड इलेक्ट्रोकार्डियोग्राम (ECG)",
    "Cardiovascular Hemodynamics (CAD)": "हृदय रक्तसंचार जांच (CAD)",
    "Hepatic Functional Panel": "लिवर कार्यप्रणाली जांच",
    "Nephrology & Renal Function": "नेफ्रोलॉजी एवं किडनी जांच",
    "Chronic Kidney Disease (CKD) Studio": "क्रोनिक किडनी रोग (CKD) स्टूडियो",
    "Thoracic Radiograph (CXR)": "छाती का एक्स-रे (CXR)",
    "Hepatitis C Staging & Fibrosis": "हेपेटाइटिस सी और फाइब्रोसिस जांच",
    "Cognitive Profile & Neurological Studio": "मस्तिष्क एवं न्यूरोलॉजिकल स्टूडियो",

    // Forms & Actions
    "Single Patient": "एकल मरीज़",
    "Batch Screening": "बैच स्क्रीनिंग",
    "Patient Information & Intake Details": "मरीज़ की जानकारी और विवरण",
    "Patient Clinical Intake Profile": "मरीज़ का क्लिनिकल विवरण",
    "Patient Full Name": "मरीज़ का पूरा नाम",
    "Patient ID": "मरीज़ ID",
    "Patient ID / MRN": "मरीज़ ID / MRN",
    "Age (Years)": "आयु (वर्ष)",
    "Gender": "लिंग",
    "Female": "महिला",
    "Male": "पुरुष",
    "Cell Measurements": "कोशिका माप",
    "Upload Report": "रिपोर्ट अपलोड करें",
    "Upload Lab Report": "लैब रिपोर्ट अपलोड करें",
    "Auto-fill from Lab Report (.PDF, .CSV, .JSON)": "लैब रिपोर्ट से स्वतः भरें (.PDF, .CSV, .JSON)",
    "Reset": "रीसेट करें",
    "Run Inference": "जांच चलाएं",
    "Evaluate Renal Panel": "किडनी पैनल का विश्लेषण करें",
    "Start New Patient Screening": "नए मरीज़ की जांच शुरू करें",
    "Start New": "नया शुरू करें",
    "Translate": "अनुवाद करें",
    "Cancel": "रद्द करें",
    "Apply to Screening Form": "जांच फ़ॉर्म में लागू करें",

    // Results, Explainability & Reports
    "Dual-Engine Comparison": "डुअल-इंजन तुलना",
    "Classical Baseline Ensemble": "क्लासिकल बेसलाइन मॉडल",
    "Classical Baseline": "क्लासिकल बेसलाइन",
    "Quantum Model (8-Qubit VQC)": "क्वांटम मॉडल (8-क्यूबिट VQC)",
    "Quantum VQC (4-Qubit)": "क्वांटम VQC (4-क्यूबिट)",
    "Top Contributing Features & Biomarker Drivers": "प्रमुख योगदानकर्ता लक्षण एवं बायोमार्कर",
    "Biomarker Risk Drivers & Attributions": "बायोमार्कर जोखिम कारण",
    "Download 1-Page Clinician Report (.pdf)": "1-पेज क्लिनिशियन रिपोर्ट डाउनलोड करें (.pdf)",
    "1-Page Clinician Report (.pdf)": "1-पेज क्लिनिशियन रिपोर्ट (.pdf)",
    "View Comprehensive Diagnostic Dossier & Explainability": "संपूर्ण डायग्नोस्टिक रिपोर्ट और व्याख्या देखें",
    "Clinical Recommendation:": "चिकित्सीय सलाह:",
    "Recommended Clinical Follow-Up": "अनुशंसित चिकित्सीय जांच",
    "Input Validation Rejected": "इनपुट मान अमान्य (अस्वीकृत)",
    "Risk Score": "जोखिम स्कोर",
    "Estimated GFR (CKD-EPI 2021)": "अनुमानित GFR (CKD-EPI 2021)",
    "Consensus": "सहमति",
    "Concordant": "सहमति (समान)",
    "Discordant": "असहमति (भिन्न)",

    // Outcomes
    "Benign": "सामान्य (बिनाइन)",
    "Malignant": "घातक / कैंसर संदेह (मैलिग्नेंट)",
    "Normal Kidney Function": "सामान्य किडनी कार्यप्रणाली",
    "Chronic Kidney Disease Likely": "क्रोनिक किडनी रोग की संभावना",
    "Normal": "सामान्य",
    "Myocardial Infarction": "हार्ट अटैक (मायोकार्डियल इन्फार्क्शन)",
    "History of MI": "पूर्व हार्ट अटैक का इतिहास",
    "Abnormal Heartbeat": "असामान्य हृदय गति",
    "Normal / Low Risk": "सामान्य / कम जोखिम",
    "Abnormal / High Risk": "असामान्य / उच्च जोखिम",
    "LOW RISK": "कम जोखिम",
    "MODERATE RISK": "मध्यम जोखिम",
    "HIGH RISK": "उच्च जोखिम",
    "CRITICAL RISK": "गंभीर जोखिम",
    "BORDERLINE": "सीमा रेखा (बॉर्डरलाइन)",

    // Biomarker Names
    "Cell Size (Radius)": "कोशिका आकार (त्रिज्या)",
    "Surface Texture": "सतह की बनावट",
    "Cell Perimeter": "कोशिका परिधि",
    "Nuclear Area": "केंद्रक क्षेत्रफल",
    "Border Smoothness": "किनारे की चिकनाई",
    "Compactness": "सघनता",
    "Indentation Depth": "कटाव की गहराई",
    "Indentation Count": "कटाव की संख्या",
    "Serum Creatinine": "सीरम क्रिएटिनिन",
    "Albuminuria": "एल्ब्यूमिन्यूरिया",
    "Blood Urea Nitrogen": "ब्लड यूरिया नाइट्रोजन",
    "Hemoglobin": "हीमोग्लोबिन",
    "Systolic BP": "सिस्टोलिक बीपी",
    "Platform Language": "प्लेटफ़ॉर्म भाषा",
  },
};

export function lookupInstantTranslation(text: string, lang: SupportedLanguage): string | null {
  if (lang === "en") return text;
  const dict = INSTANT_TRANSLATIONS[lang];
  if (!dict) return null;

  const trimmed = text.trim();
  if (dict[trimmed]) {
    const leading = text.match(/^\s*/)?.[0] || "";
    const trailing = text.match(/\s*$/)?.[0] || "";
    return `${leading}${dict[trimmed]}${trailing}`;
  }

  const collapsed = trimmed.replace(/\s+/g, " ");
  if (dict[collapsed]) {
    const leading = text.match(/^\s*/)?.[0] || "";
    const trailing = text.match(/\s*$/)?.[0] || "";
    return `${leading}${dict[collapsed]}${trailing}`;
  }

  return null;
}
