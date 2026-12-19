/**
 * QureSight i18n Key Parity & Script Integrity Check (R5)
 * Verifies every key in UI_MESSAGES.en exists and is non-empty in `te` and `hi`,
 * checks placeholder token parity ({var}), and validates Telugu/Devanagari scripts.
 *
 * Usage: node scripts/check-i18n.mjs
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const translationsPath = path.resolve(__dirname, "../src/lib/i18n/translations.ts");
const source = fs.readFileSync(translationsPath, "utf8");

function extractUiMessages(tsSource) {
  const startMarker = "export const UI_MESSAGES";
  const startIdx = tsSource.indexOf(startMarker);
  if (startIdx === -1) throw new Error("Could not locate UI_MESSAGES in translations.ts");
  const braceStart = tsSource.indexOf("{", tsSource.indexOf("=", startIdx));
  let depth = 0;
  let endIdx = -1;
  for (let i = braceStart; i < tsSource.length; i++) {
    if (tsSource[i] === "{") depth++;
    else if (tsSource[i] === "}") {
      depth--;
      if (depth === 0) {
        endIdx = i;
        break;
      }
    }
  }
  if (endIdx === -1) throw new Error("Unbalanced braces while parsing UI_MESSAGES");
  const literal = tsSource.slice(braceStart, endIdx + 1);
  // Safe static object evaluation (no user input)
  return new Function(`return (${literal});`)();
}

const messages = extractUiMessages(source);
const langs = ["en", "te", "hi"];
for (const l of langs) {
  if (!messages[l] || typeof messages[l] !== "object") {
    throw new Error(`Missing language catalog: ${l}`);
  }
}

const enKeys = Object.keys(messages.en);
const errors = [];

const ACRONYM_ONLY = /^(ADMIN|CLINICIAN|RESEARCHER|ECG|PDF|CSV|JSON|OTP|ID|MRN|VQC|QPU|IBM|GFR|CKD|CAD|ILPD|CXR|XGBoost|QureSight|PhysioNet MIT-BIH|results\/performance_benchmark\.json|[A-Z0-9\s/().:\-–—]+)$/;

function collectSourceFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSourceFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

function placeholders(str) {
  return [...str.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(",");
}

for (const lang of ["te", "hi"]) {
  const dict = messages[lang];
  const langKeys = Object.keys(dict);

  for (const key of enKeys) {
    if (!(key in dict)) {
      errors.push(`[${lang}] Missing key: ${key}`);
      continue;
    }
    const val = String(dict[key] ?? "").trim();
    if (!val) {
      errors.push(`[${lang}] Empty value for key: ${key}`);
      continue;
    }
    const enVal = String(messages.en[key]);
    if (placeholders(enVal) !== placeholders(val)) {
      errors.push(`[${lang}] Placeholder mismatch on ${key}: en={${placeholders(enVal)}} vs ${lang}={${placeholders(val)}}`);
    }
    if (!ACRONYM_ONLY.test(enVal)) {
      if (lang === "te" && !/[\u0C00-\u0C7F]/.test(val)) {
        errors.push(`[te] Expected Telugu script in ${key}: "${val}"`);
      }
      if (lang === "hi" && !/[\u0900-\u097F]/.test(val)) {
        errors.push(`[hi] Expected Devanagari script in ${key}: "${val}"`);
      }
    }
  }

  for (const key of langKeys) {
    if (!(key in messages.en)) {
      errors.push(`[${lang}] Orphan key not in en: ${key}`);
    }
  }
}

// Verify every static tKey("...") literal referenced in Frontend/src/ exists in UI_MESSAGES.en
const srcDir = path.resolve(__dirname, "../src");
const sourceFiles = collectSourceFiles(srcDir);
let referencedLiteralKeys = 0;
for (const filePath of sourceFiles) {
  const fileText = fs.readFileSync(filePath, "utf8");
  for (const match of fileText.matchAll(/\btKey\(\s*["']([^"']+)["']/g)) {
    const key = match[1];
    referencedLiteralKeys++;
    if (!(key in messages.en)) {
      const rel = path.relative(srcDir, filePath).replace(/\\/g, "/");
      errors.push(`[src] Missing key referenced by tKey() in ${rel}: ${key}`);
    }
  }
}

if (errors.length > 0) {
  console.error(`i18n check FAILED (${errors.length} issue(s)):`);
  for (const err of errors) console.error("  -", err);
  process.exit(1);
}

console.log(
  `i18n check PASSED: ${enKeys.length} keys verified across en, te, and hi (0 missing, 0 empty, 0 placeholder mismatches); ${referencedLiteralKeys} static tKey() references verified.`
);
