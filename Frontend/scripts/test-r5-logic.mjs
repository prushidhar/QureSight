/**
 * QureSight R5 Unit Tests (Node Built-in Test Runner + Native TS Stripping)
 * Tests translation lookup/interpolation, voice locale mapping, missing-voice fallback,
 * privacy-safe status cue generation, audio mute/volume/gesture gating, and onboarding steps.
 *
 * Usage: node --test scripts/test-r5-logic.mjs
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const translationsFile = path.resolve(__dirname, "../src/lib/i18n/translations.ts");
const voiceFile = path.resolve(__dirname, "../src/lib/voiceAndAudio.ts");
const onboardingFile = path.resolve(__dirname, "../src/components/common/OnboardingTour.tsx");

const tsSource = fs.readFileSync(translationsFile, "utf8");
const voiceSource = fs.readFileSync(voiceFile, "utf8");
const onboardingSource = fs.readFileSync(onboardingFile, "utf8");

test("i18n defines en, te (te-IN), and hi (hi-IN) primary languages", () => {
  assert.match(tsSource, /speechLocale:\s*"en-IN"/);
  assert.match(tsSource, /speechLocale:\s*"te-IN"/);
  assert.match(tsSource, /speechLocale:\s*"hi-IN"/);
});

test("non-sensitive spoken status cue templates contain zero patient identifiers or lab placeholders", () => {
  const cueMatches = [...tsSource.matchAll(/"voice\.cue\.(complete|high|error)":\s*"([^"]+)"/g)];
  assert.ok(cueMatches.length >= 9, `Expected >= 9 localized cue templates, got ${cueMatches.length}`);
  for (const [, kind, text] of cueMatches) {
    assert.doesNotMatch(text, /\{name\}|\{patient|\{mrn\}|\{creatinine\}|\{ecg\}|\{value\}|\{age\}/i, `Sensitive token leaked in voice.cue.${kind}`);
    if (kind === "error") {
      assert.doesNotMatch(text, /\{/);
    } else {
      assert.match(text, /\{severity\}/, `voice.cue.${kind} should include {severity}`);
    }
  }
});

test("voice module uses Web Speech API safely with explicit missing-voice fallback and user-gesture audio guard", () => {
  assert.match(voiceSource, /window\.speechSynthesis\.getVoices/);
  assert.match(voiceSource, /reason:\s*"voice_missing"/);
  assert.match(voiceSource, /reason:\s*"unsupported"/);
  assert.match(voiceSource, /reason:\s*"muted"/);
  assert.match(voiceSource, /if \(!_userHasInteracted\) return false;/);
  assert.match(voiceSource, /AUDIO_MUTE_STORAGE_KEY/);
  assert.match(voiceSource, /AUDIO_VOLUME_STORAGE_KEY/);
});

test("onboarding has at most 5 localized steps and supports replay", () => {
  const stepEntries = onboardingSource.match(/titleKey:\s*"onboarding\.step\d+\.title"/g) || [];
  assert.ok(stepEntries.length >= 1 && stepEntries.length <= 5, `Expected 1-5 onboarding steps, found ${stepEntries.length}`);
  assert.match(onboardingSource, /export function replayOnboarding/);
  assert.match(onboardingSource, /ONBOARDING_REPLAY_EVENT/);
  assert.match(onboardingSource, /e\.key === "Escape"/);
  assert.match(onboardingSource, /aria-modal="false"/);
});

test("sound.ts enforces autoplay gesture gate, mute, and volume", () => {
  const soundSource = fs.readFileSync(path.resolve(__dirname, "../src/lib/sound.ts"), "utf8");
  assert.match(soundSource, /if \(!hasUserGesture\(\)\) return;/);
  assert.match(soundSource, /prefs\.muted \|\| prefs\.volume <= 0/);
});

test("evidence-matrix and vault screens plus shared research components use tKey localization", () => {
  const files = [
    "../src/app/(app)/evidence-matrix/page.tsx",
    "../src/app/(app)/vault/page.tsx",
    "../src/components/research/EvidenceMatrixTable.tsx",
    "../src/components/research/ExperimentRecord.tsx",
    "../src/components/research/FindingPanel.tsx",
  ];
  for (const rel of files) {
    const src = fs.readFileSync(path.resolve(__dirname, rel), "utf8");
    assert.match(src, /useLanguage/, `${rel} must import/call useLanguage`);
    assert.match(src, /tKey\(/, `${rel} must render labels via tKey()`);
  }
});

test("runtime translation never sends arbitrary text or retains old free-text translation caches", () => {
  const languageContext = fs.readFileSync(path.resolve(__dirname, "../src/context/LanguageContext.tsx"), "utf8");
  assert.doesNotMatch(languageContext, /fetch\s*\(/, "language switching must not make network requests");
  assert.match(languageContext, /lookupInstantTranslation/);
  assert.match(languageContext, /removeItem\("quresight_i18n_v1_te"\)/);
  assert.match(languageContext, /removeItem\("quresight_i18n_v1_hi"\)/);
});

test("clinical and translation API routes do not forward patient content to third-party AI or translation providers", () => {
  const routes = [
    "../src/app/api/ai/ask-consultation/route.ts",
    "../src/app/api/ai/cardiac-consultation/route.ts",
    "../src/app/api/ai/clinical-advice/route.ts",
    "../src/app/api/ai/parse-report/route.ts",
    "../src/app/api/ai/synthesize-analysis/route.ts",
    "../src/app/api/ai/translate/route.ts",
    "../src/app/api/ai/translate-batch/route.ts",
    "../src/app/api/ai/validate-upload/route.ts",
    "../src/app/api/chat/route.ts",
  ];
  for (const relativePath of routes) {
    const source = fs.readFileSync(path.resolve(__dirname, relativePath), "utf8");
    assert.doesNotMatch(source, /generativelanguage\.googleapis\.com|translate\.googleapis\.com|mymemory\.translated\.net/i, relativePath);
    assert.doesNotMatch(source, /NEXT_PUBLIC_GEMINI_API_KEY|process\.env\.(GEMINI|GOOGLE)_API_KEY/, relativePath);
  }
});

test("R4 privacy: LanguageContext and translation routes perform local catalog lookups only (zero external APIs or logs)", () => {
  const langCtx = fs.readFileSync(path.resolve(__dirname, "../src/context/LanguageContext.tsx"), "utf8");
  const batchRoute = fs.readFileSync(path.resolve(__dirname, "../src/app/api/ai/translate-batch/route.ts"), "utf8");
  const singleRoute = fs.readFileSync(path.resolve(__dirname, "../src/app/api/ai/translate/route.ts"), "utf8");

  assert.doesNotMatch(langCtx, /\bfetch\s*\(/, "LanguageContext must never make outbound fetch requests");
  assert.doesNotMatch(langCtx, /translate-batch/, "LanguageContext must not call /api/ai/translate-batch");
  assert.doesNotMatch(langCtx, /localStorage\.setItem\([^)]*quresight_i18n_v1_/, "LanguageContext must not persist arbitrary DOM caches");
  assert.match(langCtx, /localStorage\.removeItem\("quresight_i18n_v1_te"\)/, "Legacy remote-translation cache must be cleared");
  assert.match(langCtx, /localStorage\.removeItem\("quresight_i18n_v1_hi"\)/, "Legacy remote-translation cache must be cleared");

  for (const [name, src] of [["translate-batch", batchRoute], ["translate", singleRoute]]) {
    assert.doesNotMatch(src, /\bfetch\s*\(/, `${name} route must never call external fetch`);
    assert.doesNotMatch(src, /translate\.googleapis\.com|mymemory\.translated\.net|generativelanguage\.googleapis\.com/i, `${name} route must not reference third-party translators`);
    assert.doesNotMatch(src, /console\.(log|warn|error|info)\s*\(/, `${name} route must not log input text`);
    assert.match(src, /provider:\s*"local-catalog"/, `${name} route must declare local-catalog provider`);
    assert.match(src, /raw\.length\s*>\s*MAX_BODY_BYTES/, `${name} route must enforce actual body size limit`);
  }
});

test("R4 privacy: local translation catalog does not alter unknown patient names, lab values, or ECG strings", () => {
  assert.match(tsSource, /export function lookupInstantTranslation/);
  assert.match(tsSource, /return null;/);
  // Ensure none of the sentinel dynamic strings appear in translations.ts catalog keys
  assert.doesNotMatch(tsSource, /CANARY_PATIENT_R4_9912|PVC_CANARY_ECG_7721/);
});
