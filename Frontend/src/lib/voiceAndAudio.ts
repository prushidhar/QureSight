/**
 * ====================================================================================================
 * QureSight — Accessible Voice / Speech & Alert Audio Utilities (R5)
 * ====================================================================================================
 * - Uses Web Speech API with `te-IN` (Telugu), `hi-IN` (Hindi), and `en-IN` (English).
 * - Provides explicit, honest fallback when speech synthesis or the requested locale voice is missing.
 * - Privacy-by-default: `buildNonSensitiveStatusCue()` NEVER includes patient names, MRNs, lab values,
 *   or ECG measurements. Detailed readouts require explicit user trigger.
 * - No audio autoplay before user interaction; persists mute & volume preferences in localStorage.
 * ====================================================================================================
 */

import { getSpeechLocale, translateByKey, type SupportedLanguage } from "@/lib/i18n/translations";

export const AUDIO_MUTE_STORAGE_KEY = "quresight_audio_muted";
export const AUDIO_VOLUME_STORAGE_KEY = "quresight_audio_volume";
export const AUDIO_LEGACY_SETTING_KEY = "quresight_setting_audio";

export type AlertSeverity = "low" | "moderate" | "high" | "critical" | "borderline" | "info" | "success" | "warning" | "error" | "quantum";

let _userHasInteracted = false;
let _gestureListenersBound = false;

export function registerUserGesture(): void {
  _userHasInteracted = true;
}

export function hasUserGesture(): boolean {
  return _userHasInteracted;
}

export function bindUserGestureListeners(): void {
  if (typeof window === "undefined" || _gestureListenersBound) return;
  _gestureListenersBound = true;
  const mark = () => {
    _userHasInteracted = true;
  };
  window.addEventListener("pointerdown", mark, { passive: true, once: true });
  window.addEventListener("keydown", mark, { passive: true, once: true });
  window.addEventListener("click", mark, { passive: true, once: true });
}

export interface AudioPreferences {
  muted: boolean;
  volume: number; // 0.0 to 1.0
}

export function getAudioPreferences(): AudioPreferences {
  if (typeof window === "undefined") {
    return { muted: true, volume: 0.5 };
  }
  try {
    const mutedRaw = localStorage.getItem(AUDIO_MUTE_STORAGE_KEY);
    const legacyAudio = localStorage.getItem(AUDIO_LEGACY_SETTING_KEY);
    const volumeRaw = localStorage.getItem(AUDIO_VOLUME_STORAGE_KEY);
    const muted = mutedRaw !== null ? mutedRaw === "true" : legacyAudio === "false";
    const parsedVol = volumeRaw !== null ? Number(volumeRaw) : 0.5;
    const volume = Number.isFinite(parsedVol) ? Math.min(1, Math.max(0, parsedVol)) : 0.5;
    return { muted, volume };
  } catch {
    return { muted: false, volume: 0.5 };
  }
}

export function setAudioPreferences(next: Partial<AudioPreferences>): AudioPreferences {
  const current = getAudioPreferences();
  const merged: AudioPreferences = {
    muted: typeof next.muted === "boolean" ? next.muted : current.muted,
    volume:
      typeof next.volume === "number" && Number.isFinite(next.volume)
        ? Math.min(1, Math.max(0, next.volume))
        : current.volume,
  };
  if (typeof window !== "undefined") {
    try {
      localStorage.setItem(AUDIO_MUTE_STORAGE_KEY, String(merged.muted));
      localStorage.setItem(AUDIO_VOLUME_STORAGE_KEY, String(merged.volume));
      localStorage.setItem(AUDIO_LEGACY_SETTING_KEY, String(!merged.muted));
      window.dispatchEvent(new CustomEvent("quresight_audio_prefs_change", { detail: merged }));
    } catch {
      // ignore storage errors
    }
  }
  return merged;
}

export function normalizeSeverity(rawTier: string | undefined | null): AlertSeverity {
  const s = (rawTier || "").toLowerCase();
  if (s.includes("critical") || s.includes("code red") || s.includes("emergency")) return "critical";
  if (s.includes("high")) return "high";
  if (s.includes("moderate") || s.includes("elevated")) return "moderate";
  if (s.includes("borderline")) return "borderline";
  if (s.includes("low") || s.includes("normal")) return "low";
  if (s.includes("error")) return "error";
  if (s.includes("warn")) return "warning";
  if (s.includes("success")) return "success";
  return "info";
}

export function getSeverityLabel(severity: AlertSeverity, lang: SupportedLanguage): string {
  return translateByKey(`alert.severity.${severity}`, lang);
}

/**
 * Generates a strictly non-sensitive spoken status cue in EN / TE / HI.
 * Contains NO patient name, NO patient ID/MRN, NO lab numbers, and NO ECG readings.
 */
export function buildNonSensitiveStatusCue(
  lang: SupportedLanguage,
  severity: AlertSeverity,
  isError: boolean = false
): string {
  if (isError || severity === "error") {
    return translateByKey("voice.cue.error", lang);
  }
  const severityLabel = getSeverityLabel(severity, lang);
  const templateKey = severity === "critical" || severity === "high" ? "voice.cue.high" : "voice.cue.complete";
  return translateByKey(templateKey, lang, { severity: severityLabel });
}

export interface SpeechVoiceMatch {
  locale: string;
  voiceName: string | null;
  voice: SpeechSynthesisVoice | null;
  exactOrLangMatch: boolean;
}

export function resolveBestVoice(
  voices: ReadonlyArray<SpeechSynthesisVoice>,
  lang: SupportedLanguage
): SpeechVoiceMatch {
  const targetLocale = getSpeechLocale(lang);
  const baseLang = targetLocale.split("-")[0].toLowerCase();
  const exact = voices.find((v) => v.lang.toLowerCase() === targetLocale.toLowerCase());
  if (exact) {
    return { locale: targetLocale, voiceName: exact.name, voice: exact, exactOrLangMatch: true };
  }
  const langMatch = voices.find((v) => v.lang.toLowerCase().startsWith(baseLang));
  if (langMatch) {
    return { locale: targetLocale, voiceName: langMatch.name, voice: langMatch, exactOrLangMatch: true };
  }
  return { locale: targetLocale, voiceName: null, voice: null, exactOrLangMatch: false };
}

export interface SpeakResult {
  spoken: boolean;
  locale: string;
  voiceName: string | null;
  reason?: "unsupported" | "muted" | "voice_missing" | "error";
  statusMessage: string;
  spokenText: string;
}

export function stopSpeaking(): void {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // ignore
  }
}

export function speakCue(
  text: string,
  lang: SupportedLanguage,
  options?: { userInitiated?: boolean; onEnd?: () => void }
): SpeakResult {
  const locale = getSpeechLocale(lang);
  if (options?.userInitiated) {
    registerUserGesture();
  }

  const prefs = getAudioPreferences();
  if (prefs.muted) {
    return {
      spoken: false,
      locale,
      voiceName: null,
      reason: "muted",
      statusMessage: translateByKey("voice.status.muted", lang),
      spokenText: text,
    };
  }

  if (typeof window === "undefined" || !("speechSynthesis" in window) || typeof SpeechSynthesisUtterance === "undefined") {
    return {
      spoken: false,
      locale,
      voiceName: null,
      reason: "unsupported",
      statusMessage: translateByKey("voice.status.unsupported", lang),
      spokenText: text,
    };
  }

  const voices = window.speechSynthesis.getVoices() || [];
  const match = resolveBestVoice(voices, lang);
  if (!match.exactOrLangMatch && lang !== "en") {
    // Honest fallback: an empty/unavailable voice list is not proof that speech played.
    // Avoid reading Telugu/Hindi script with an incompatible English voice or claiming success.
    return {
      spoken: false,
      locale,
      voiceName: null,
      reason: "voice_missing",
      statusMessage: translateByKey("voice.status.voiceMissing", lang, { locale }),
      spokenText: text,
    };
  }

  try {
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = locale;
    utterance.volume = prefs.volume;
    utterance.rate = lang === "en" ? 0.98 : 0.92;
    if (match.voice) {
      utterance.voice = match.voice;
    }
    if (options?.onEnd) {
      utterance.onend = options.onEnd;
      utterance.onerror = options.onEnd;
    }
    window.speechSynthesis.speak(utterance);
    return {
      spoken: true,
      locale,
      voiceName: match.voiceName,
      statusMessage: translateByKey("voice.status.speaking", lang, { locale }),
      spokenText: text,
    };
  } catch {
    return {
      spoken: false,
      locale,
      voiceName: null,
      reason: "error",
      statusMessage: translateByKey("voice.status.unsupported", lang),
      spokenText: text,
    };
  }
}

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Plays a short, subtle high-priority alert tone ONLY after user interaction and when unmuted.
 */
export function playHighPriorityAlertCue(options?: { userInitiated?: boolean }): boolean {
  if (typeof window === "undefined") return false;
  if (options?.userInitiated) {
    registerUserGesture();
  }
  if (!_userHasInteracted) return false;
  const prefs = getAudioPreferences();
  if (prefs.muted || prefs.volume <= 0) return false;

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;

    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const peakGain = Math.min(0.18, prefs.volume * 0.14);

    // Two short, clear tones (587 Hz -> 784 Hz) for accessible alert recognition
    [587.33, 783.99].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const start = now + idx * 0.14;
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(peakGain, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.12);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.13);
    });
    return true;
  } catch {
    return false;
  }
}
