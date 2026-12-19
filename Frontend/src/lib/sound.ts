/**
 * QureSight Bespoke Medical Audio Engine
 * Respects user-interaction autoplay guard, mute toggle, and alert volume slider.
 */

import { getAudioPreferences, hasUserGesture, registerUserGesture } from "@/lib/voiceAndAudio";

export function playQuantumCompletionSound(force: boolean = false): void {
  if (typeof window === "undefined") return;
  if (force) {
    registerUserGesture();
  }
  // Never autoplay audio before user interaction
  if (!hasUserGesture()) return;

  const prefs = getAudioPreferences();
  if (prefs.muted || prefs.volume <= 0) return;

  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(Math.max(0.001, prefs.volume * 0.12), now);
    masterGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.55);
    masterGain.connect(ctx.destination);

    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = "sine";
    osc1.frequency.setValueAtTime(523.25, now);
    osc1.frequency.exponentialRampToValueAtTime(659.25, now + 0.08);
    osc1.frequency.exponentialRampToValueAtTime(1046.5, now + 0.22);
    gain1.gain.setValueAtTime(0.7, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
    osc1.connect(gain1);
    gain1.connect(masterGain);

    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = "sine";
    osc2.frequency.setValueAtTime(783.99, now + 0.06);
    osc2.frequency.exponentialRampToValueAtTime(1318.51, now + 0.25);
    gain2.gain.setValueAtTime(0.0001, now);
    gain2.gain.setValueAtTime(0.45, now + 0.06);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.52);
    osc2.connect(gain2);
    gain2.connect(masterGain);

    const osc3 = ctx.createOscillator();
    const gain3 = ctx.createGain();
    osc3.type = "triangle";
    osc3.frequency.setValueAtTime(261.63, now);
    gain3.gain.setValueAtTime(0.35, now);
    gain3.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
    osc3.connect(gain3);
    gain3.connect(masterGain);

    osc1.start(now);
    osc2.start(now + 0.06);
    osc3.start(now);

    osc1.stop(now + 0.5);
    osc2.stop(now + 0.54);
    osc3.stop(now + 0.4);
  } catch {
    // Graceful fallback for browser autoplay policies
  }
}

export function playSound(type: "quantum" | "click" | "success" | "error" = "quantum", force: boolean = false): void {
  if (type === "quantum" || type === "success") {
    playQuantumCompletionSound(force);
    return;
  }
  if (typeof window === "undefined") return;
  if (force) registerUserGesture();
  if (!hasUserGesture()) return;
  const prefs = getAudioPreferences();
  if (prefs.muted || prefs.volume <= 0) return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(type === "click" ? 880 : 330, now);
    gain.gain.setValueAtTime(Math.max(0.001, prefs.volume * 0.06), now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.09);
  } catch {}
}
