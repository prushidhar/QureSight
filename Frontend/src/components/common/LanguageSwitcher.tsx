"use client";

import React from "react";
import { usePathname } from "next/navigation";
import { Languages, Loader2 } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { PRIMARY_LANGUAGES, type SupportedLanguage } from "@/lib/i18n/translations";

interface LanguageSwitcherProps {
  variant?: "header" | "compact" | "floating" | "card";
}

const APP_PREFIXES = [
  "/home",
  "/predict",
  "/history",
  "/analysis",
  "/benchmarks",
  "/hardware",
  "/observatory",
  "/model-arena",
  "/decision-console",
  "/evidence-matrix",
  "/explainability",
  "/feasibility",
  "/quantum-lab",
  "/signal-studio",
  "/vault",
  "/workspace",
  "/notifications",
  "/account",
  "/settings",
];

export default function LanguageSwitcher({ variant = "header" }: LanguageSwitcherProps) {
  const { language, setLanguage, isTranslatingPage } = useLanguage();
  const pathname = usePathname() || "/";

  if (variant === "floating") {
    const isInsideAppShell = APP_PREFIXES.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
    );
    if (isInsideAppShell) return null;

    return (
      <div
        data-no-translate="true"
        className="fixed bottom-4 right-4 z-[60] flex items-center gap-1.5 rounded-2xl border border-[#DFEBE8] bg-white/95 backdrop-blur-md p-1 shadow-lg"
      >
        <span className="pl-2 pr-1 text-[11px] font-medium text-[#5A7470] flex items-center gap-1">
          {isTranslatingPage ? (
            <Loader2 size={12} className="animate-spin text-[#006766]" />
          ) : (
            <Languages size={12} className="text-[#006766]" />
          )}
        </span>
        {PRIMARY_LANGUAGES.map((opt) => {
          const active = language === opt.code;
          return (
            <button
              key={opt.code}
              type="button"
              onClick={() => setLanguage(opt.code as SupportedLanguage)}
              className={`px-2.5 py-1 rounded-xl text-[11px] font-semibold transition-all cursor-pointer ${
                active
                  ? "bg-[#006766] text-white shadow-xs"
                  : "text-[#5A7470] hover:text-[#082827] hover:bg-[#F7FAF9]"
              }`}
            >
              {opt.nativeLabel}
            </button>
          );
        })}
      </div>
    );
  }

  if (variant === "card") {
    return (
      <div data-no-translate="true" className="grid grid-cols-3 gap-2">
        {PRIMARY_LANGUAGES.map((opt) => {
          const active = language === opt.code;
          return (
            <button
              key={opt.code}
              type="button"
              onClick={() => setLanguage(opt.code as SupportedLanguage)}
              className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                active
                  ? "border-[#006766] bg-[#E6F7F4]/60 text-[#082827] shadow-2xs"
                  : "border-[#DFEBE8] bg-[#F7FAF9]/40 text-[#5A7470] hover:border-[#006766]/40"
              }`}
            >
              <div className="text-sm font-bold text-[#082827]">{opt.nativeLabel}</div>
              <div className="text-[11px] font-mono text-[#5A7470]">{opt.label}</div>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      data-no-translate="true"
      className="flex items-center p-0.5 bg-[#FAFDFD] rounded-xl border border-[#DFEBE8] shadow-2xs shrink-0"
      title="Switch language across QureSight (English / తెలుగు / हिन्दी)"
    >
      <span className="hidden lg:flex items-center pl-1.5 pr-1 text-[#006766]">
        {isTranslatingPage ? (
          <Loader2 size={12} className="animate-spin" />
        ) : (
          <Languages size={12} />
        )}
      </span>
      {PRIMARY_LANGUAGES.map((opt) => {
        const active = language === opt.code;
        return (
          <button
            key={opt.code}
            type="button"
            onClick={() => setLanguage(opt.code as SupportedLanguage)}
            className={`${
              variant === "compact" ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-1 text-[11px]"
            } rounded-lg font-semibold transition-all cursor-pointer ${
              active
                ? "bg-[#006766] text-white shadow-2xs"
                : "text-[#5A7470] hover:text-[#082827] hover:bg-[#F2F7F6]"
            }`}
          >
            {variant === "compact"
              ? opt.code === "en"
                ? "EN"
                : opt.code === "te"
                  ? "తె"
                  : "हि"
              : opt.shortLabel}
          </button>
        );
      })}
    </div>
  );
}
