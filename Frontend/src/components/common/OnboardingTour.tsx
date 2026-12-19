"use client";

import React, { useEffect, useState, useRef } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FileDown,
  Globe,
  Stethoscope,
  UploadCloud,
  Volume2,
  X,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";

export const ONBOARDING_STORAGE_KEY = "quresight_onboarding_v1_completed";
export const ONBOARDING_REPLAY_EVENT = "quresight_replay_onboarding";

export const ONBOARDING_STEPS = [
  { id: "language", titleKey: "onboarding.step1.title", bodyKey: "onboarding.step1.body", icon: Globe },
  { id: "studio", titleKey: "onboarding.step2.title", bodyKey: "onboarding.step2.body", icon: Stethoscope },
  { id: "upload", titleKey: "onboarding.step3.title", bodyKey: "onboarding.step3.body", icon: UploadCloud },
  { id: "results", titleKey: "onboarding.step4.title", bodyKey: "onboarding.step4.body", icon: Volume2 },
  { id: "report", titleKey: "onboarding.step5.title", bodyKey: "onboarding.step5.body", icon: FileDown },
] as const;

export function replayOnboarding(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(ONBOARDING_STORAGE_KEY);
  } catch {
    // ignore storage limits
  }
  window.dispatchEvent(new CustomEvent(ONBOARDING_REPLAY_EVENT));
}

export default function OnboardingTour() {
  const { tKey } = useLanguage();
  const [isOpen, setIsOpen] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const done = localStorage.getItem(ONBOARDING_STORAGE_KEY);
      if (!done) {
        setIsOpen(true);
      }
    } catch {
      // keep app accessible even if storage fails
    }

    const onReplay = () => {
      setStepIndex(0);
      setIsOpen(true);
    };
    window.addEventListener(ONBOARDING_REPLAY_EVENT, onReplay);
    return () => window.removeEventListener(ONBOARDING_REPLAY_EVENT, onReplay);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    headingRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        handleDismiss();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, stepIndex]);

  const handleDismiss = () => {
    setIsOpen(false);
    try {
      localStorage.setItem(ONBOARDING_STORAGE_KEY, "true");
    } catch {
      // ignore storage failure
    }
  };

  if (!isOpen) return null;

  const step = ONBOARDING_STEPS[stepIndex];
  const Icon = step.icon;
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === ONBOARDING_STEPS.length - 1;

  return (
    <aside
      role="dialog"
      aria-modal="false"
      aria-labelledby="onboarding-step-title"
      data-testid="onboarding-tour"
      data-no-translate="true"
      className="fixed bottom-4 left-3 right-3 sm:left-auto sm:right-5 sm:w-[390px] max-w-[calc(100vw-1.5rem)] z-[70] rounded-2xl border-2 border-[#006766]/30 bg-white shadow-2xl p-4 sm:p-5 space-y-3.5 text-[#082827]"
    >
      {/* Top Row: Badge, Progress, Close */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#E6F7F4] border border-[#006766]/25 text-[#006766] text-[10px] font-mono font-bold uppercase shrink-0">
            <Icon size={12} aria-hidden={true} />
            <span>{tKey("onboarding.badge")}</span>
          </span>
          <span className="text-[11px] font-mono text-[#3E5854] font-semibold">
            {tKey("onboarding.stepProgress", {
              current: stepIndex + 1,
              total: ONBOARDING_STEPS.length,
            })}
          </span>
        </div>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label={tKey("onboarding.close")}
          data-testid="onboarding-close-btn"
          className="w-7 h-7 rounded-full bg-[#F2F7F6] hover:bg-[#E6F7F4] border border-[#CBE0DC] flex items-center justify-center text-[#2F4A46] cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-[#006766]"
        >
          <X size={14} aria-hidden={true} />
        </button>
      </div>

      {/* Step Content */}
      <div className="space-y-1">
        <h2
          id="onboarding-step-title"
          ref={headingRef}
          tabIndex={-1}
          className="text-sm sm:text-base font-bold text-[#082827] leading-snug focus:outline-none"
        >
          {tKey(step.titleKey)}
        </h2>
        <p className="text-xs text-[#3E5854] leading-relaxed">{tKey(step.bodyKey)}</p>
      </div>

      {/* Step Dots */}
      <div className="flex items-center gap-1.5" aria-hidden="true">
        {ONBOARDING_STEPS.map((s, idx) => (
          <span
            key={s.id}
            className={`h-1.5 rounded-full transition-all ${
              idx === stepIndex ? "w-6 bg-[#006766]" : idx < stepIndex ? "w-3 bg-[#00B489]" : "w-3 bg-[#DFEBE8]"
            }`}
          />
        ))}
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#DFEBE8]">
        <button
          type="button"
          onClick={handleDismiss}
          data-testid="onboarding-skip-btn"
          className="text-xs font-semibold text-[#3E5854] hover:text-[#082827] px-2 py-1 rounded-lg cursor-pointer focus-visible:outline-2 focus-visible:outline-[#006766]"
        >
          {tKey("onboarding.skip")}
        </button>

        <div className="flex items-center gap-2">
          {!isFirst && (
            <button
              type="button"
              onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
              data-testid="onboarding-back-btn"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-[#CBE0DC] bg-white hover:bg-[#F2F7F6] text-[#082827] text-xs font-semibold cursor-pointer focus-visible:outline-2 focus-visible:outline-[#006766]"
            >
              <ArrowLeft size={13} aria-hidden={true} />
              <span>{tKey("onboarding.back")}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (isLast) {
                handleDismiss();
              } else {
                setStepIndex((i) => Math.min(ONBOARDING_STEPS.length - 1, i + 1));
              }
            }}
            data-testid={isLast ? "onboarding-done-btn" : "onboarding-next-btn"}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#006766] hover:bg-[#084E4D] text-white text-xs font-semibold cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#006766]"
          >
            {isLast ? (
              <>
                <CheckCircle2 size={13} aria-hidden={true} />
                <span>{tKey("onboarding.done")}</span>
              </>
            ) : (
              <>
                <span>{tKey("onboarding.next")}</span>
                <ArrowRight size={13} aria-hidden={true} />
              </>
            )}
          </button>
        </div>
      </div>
    </aside>
  );
}
