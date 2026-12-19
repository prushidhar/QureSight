"use client";

import React, { useEffect, useState } from "react";
import {
  BellRing,
  FileAudio,
  Info,
  Square,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import {
  bindUserGestureListeners,
  buildNonSensitiveStatusCue,
  getAudioPreferences,
  playHighPriorityAlertCue,
  setAudioPreferences,
  speakCue,
  stopSpeaking,
  type AlertSeverity,
  type AudioPreferences,
} from "@/lib/voiceAndAudio";

interface VoiceStatusControlsProps {
  severity: AlertSeverity;
  /** Optional explicit user-triggered readout text (NEVER spoken unless user clicks Read Result Details) */
  detailedReadoutText?: string;
  compact?: boolean;
  className?: string;
}

export default function VoiceStatusControls({
  severity,
  detailedReadoutText,
  compact = false,
  className = "",
}: VoiceStatusControlsProps) {
  const { language, tKey } = useLanguage();
  const [prefs, setPrefs] = useState<AudioPreferences>({ muted: false, volume: 0.5 });
  const [statusNote, setStatusNote] = useState<string>("");
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);

  useEffect(() => {
    bindUserGestureListeners();
    setPrefs(getAudioPreferences());

    const handleChange = (e: Event) => {
      const detail = (e as CustomEvent<AudioPreferences>).detail;
      if (detail) setPrefs(detail);
    };
    window.addEventListener("quresight_audio_prefs_change", handleChange);
    return () => {
      window.removeEventListener("quresight_audio_prefs_change", handleChange);
      stopSpeaking();
    };
  }, []);

  const handleSpeakStatus = () => {
    const cueText = buildNonSensitiveStatusCue(language, severity);
    if (severity === "critical" || severity === "high") {
      playHighPriorityAlertCue({ userInitiated: true });
    }
    const result = speakCue(cueText, language, {
      userInitiated: true,
      onEnd: () => setIsSpeaking(false),
    });
    setIsSpeaking(result.spoken);
    setStatusNote(result.statusMessage);
  };

  const handleReadDetails = () => {
    if (!detailedReadoutText) return;
    const result = speakCue(detailedReadoutText, language, {
      userInitiated: true,
      onEnd: () => setIsSpeaking(false),
    });
    setIsSpeaking(result.spoken);
    setStatusNote(
      result.spoken
        ? `${tKey("voice.status.detailOptIn")} ${result.statusMessage}`
        : result.statusMessage
    );
  };

  const handleStop = () => {
    stopSpeaking();
    setIsSpeaking(false);
    setStatusNote(tKey("voice.status.stopped"));
  };

  const handleToggleMute = () => {
    const next = setAudioPreferences({ muted: !prefs.muted });
    setPrefs(next);
    if (next.muted) {
      stopSpeaking();
      setIsSpeaking(false);
      setStatusNote(tKey("voice.status.muted"));
    } else {
      setStatusNote("");
    }
  };

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const vol = Number(e.target.value);
    const next = setAudioPreferences({ volume: vol, muted: vol === 0 ? true : prefs.muted });
    setPrefs(next);
  };

  const handleTestTone = () => {
    const played = playHighPriorityAlertCue({ userInitiated: true });
    if (!played && prefs.muted) {
      setStatusNote(tKey("voice.status.muted"));
    }
  };

  return (
    <section
      aria-label={tKey("voice.controlsTitle")}
      data-no-translate="true"
      className={`rounded-2xl border border-[#DFEBE8] bg-[#F8FBFA] p-3.5 space-y-2.5 min-w-0 max-w-full ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <FileAudio size={15} className="text-[#006766] shrink-0" aria-hidden={true} />
          <span className="text-xs font-bold text-[#082827]">
            {tKey("voice.controlsTitle")}
          </span>
        </div>

        {/* Mute & Volume Controls */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleToggleMute}
            aria-pressed={prefs.muted}
            aria-label={prefs.muted ? tKey("voice.unmute") : tKey("voice.mute")}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#CBE0DC] bg-white hover:bg-[#E6F7F4] text-[#082827] text-[11px] font-semibold cursor-pointer focus-visible:outline-2 focus-visible:outline-[#006766]"
          >
            {prefs.muted ? <VolumeX size={13} aria-hidden={true} /> : <Volume2 size={13} aria-hidden={true} />}
            <span>{prefs.muted ? tKey("voice.unmute") : tKey("voice.mute")}</span>
          </button>

          <label className="inline-flex items-center gap-1.5 text-[11px] font-mono text-[#3E5854]">
            <span className="sr-only">{tKey("voice.volumeLabel")}</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.1}
              value={prefs.muted ? 0 : prefs.volume}
              onChange={handleVolumeChange}
              aria-label={tKey("voice.volumeLabel")}
              className="w-16 accent-[#006766] cursor-pointer"
            />
            <span aria-hidden="true">{Math.round((prefs.muted ? 0 : prefs.volume) * 100)}%</span>
          </label>
        </div>
      </div>

      {/* Explicit Speech Actions */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handleSpeakStatus}
          data-testid="speak-status-btn"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#006766] hover:bg-[#084E4D] text-white text-xs font-semibold cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#006766]"
        >
          <Volume2 size={14} aria-hidden={true} />
          <span>{tKey("voice.speakStatus")}</span>
        </button>

        {detailedReadoutText && !compact && (
          <button
            type="button"
            onClick={handleReadDetails}
            data-testid="read-details-btn"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-[#E6F7F4] border border-[#006766]/40 text-[#006766] text-xs font-semibold cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#006766]"
          >
            <FileAudio size={14} aria-hidden={true} />
            <span>{tKey("voice.readDetails")}</span>
          </button>
        )}

        {isSpeaking && (
          <button
            type="button"
            onClick={handleStop}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-semibold cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700"
          >
            <Square size={11} aria-hidden={true} />
            <span>{tKey("voice.stop")}</span>
          </button>
        )}

        {!compact && (
          <button
            type="button"
            onClick={handleTestTone}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white hover:bg-[#F2F7F6] border border-[#CBE0DC] text-[#2F4A46] text-[11px] font-semibold cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#006766]"
          >
            <BellRing size={12} aria-hidden={true} />
            <span>{tKey("voice.playCue")}</span>
          </button>
        )}
      </div>

      {/* Privacy Notice */}
      {!compact && (
        <p className="text-[11px] text-[#3E5854] leading-snug flex items-start gap-1.5">
          <Info size={13} className="shrink-0 mt-0.5 text-[#006766]" aria-hidden={true} />
          <span>{tKey("voice.privacyNote")}</span>
        </p>
      )}

      {/* Accessible Live Status / Fallback Message */}
      {statusNote && (
        <div
          role="status"
          aria-live="polite"
          data-testid="voice-status-message"
          className="text-[11px] font-medium px-3 py-2 rounded-xl bg-white border border-[#CBE0DC] text-[#082827]"
        >
          {statusNote}
        </div>
      )}
    </section>
  );
}
