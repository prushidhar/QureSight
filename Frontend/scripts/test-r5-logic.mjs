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
