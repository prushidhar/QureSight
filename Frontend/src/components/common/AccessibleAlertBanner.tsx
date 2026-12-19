"use client";

import React from "react";
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Info,
  ShieldAlert,
  Sparkles,
  XCircle,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { getSeverityLabel, type AlertSeverity } from "@/lib/voiceAndAudio";

interface AccessibleAlertBannerProps {
  severity: AlertSeverity;
  title?: string;
  message: string;
  className?: string;
  children?: React.ReactNode;
}

const STYLE_MAP: Record<
  AlertSeverity,
  {
    container: string;
    badge: string;
    titleText: string;
    bodyText: string;
    icon: React.ComponentType<{ size?: number; className?: string; "aria-hidden"?: boolean }>;
    role: "alert" | "status";
    live: "assertive" | "polite";
  }
> = {
  critical: {
    container: "bg-red-50 border-red-400 text-red-950",
    badge: "bg-red-700 text-white border-red-800",
    titleText: "text-red-950",
    bodyText: "text-red-900",
    icon: AlertOctagon,
    role: "alert",
    live: "assertive",
  },
  high: {
    container: "bg-purple-50 border-purple-400 text-purple-950",
    badge: "bg-purple-700 text-white border-purple-800",
    titleText: "text-purple-950",
    bodyText: "text-purple-900",
    icon: ShieldAlert,
    role: "alert",
    live: "assertive",
  },
  error: {
    container: "bg-rose-50 border-rose-400 text-rose-950",
    badge: "bg-rose-700 text-white border-rose-800",
    titleText: "text-rose-950",
    bodyText: "text-rose-900",
    icon: XCircle,
    role: "alert",
    live: "assertive",
  },
  moderate: {
    container: "bg-amber-50 border-amber-400 text-amber-950",
    badge: "bg-amber-800 text-white border-amber-900",
    titleText: "text-amber-950",
    bodyText: "text-amber-900",
    icon: AlertTriangle,
    role: "status",
    live: "polite",
  },
  borderline: {
    container: "bg-amber-50 border-amber-400 text-amber-950",
    badge: "bg-amber-800 text-white border-amber-900",
    titleText: "text-amber-950",
    bodyText: "text-amber-900",
    icon: AlertTriangle,
    role: "status",
    live: "polite",
  },
  warning: {
    container: "bg-amber-50 border-amber-400 text-amber-950",
    badge: "bg-amber-800 text-white border-amber-900",
    titleText: "text-amber-950",
    bodyText: "text-amber-900",
    icon: AlertTriangle,
    role: "status",
    live: "polite",
  },
  low: {
    container: "bg-emerald-50 border-emerald-400 text-emerald-950",
    badge: "bg-emerald-800 text-white border-emerald-900",
    titleText: "text-emerald-950",
    bodyText: "text-emerald-900",
    icon: CheckCircle2,
    role: "status",
    live: "polite",
  },
  success: {
    container: "bg-emerald-50 border-emerald-400 text-emerald-950",
    badge: "bg-emerald-800 text-white border-emerald-900",
    titleText: "text-emerald-950",
    bodyText: "text-emerald-900",
    icon: CheckCircle2,
    role: "status",
    live: "polite",
  },
  quantum: {
    container: "bg-[#E6F7F4] border-[#006766]/40 text-[#082827]",
    badge: "bg-[#006766] text-white border-[#004F4E]",
    titleText: "text-[#082827]",
    bodyText: "text-[#0A3A38]",
    icon: Sparkles,
    role: "status",
    live: "polite",
  },
  info: {
    container: "bg-slate-50 border-slate-400 text-slate-950",
    badge: "bg-slate-700 text-white border-slate-800",
    titleText: "text-slate-950",
    bodyText: "text-slate-800",
    icon: Info,
    role: "status",
    live: "polite",
  },
};

export default function AccessibleAlertBanner({
  severity,
  title,
  message,
  className = "",
  children,
}: AccessibleAlertBannerProps) {
  const { language } = useLanguage();
  const cfg = STYLE_MAP[severity] || STYLE_MAP.info;
  const Icon = cfg.icon;
  const label = getSeverityLabel(severity, language);

  return (
    <div
      role={cfg.role}
      aria-live={cfg.live}
      aria-atomic="true"
      className={`rounded-2xl border-2 p-4 flex items-start gap-3 shadow-xs min-w-0 ${cfg.container} ${className}`}
    >
      <Icon size={20} aria-hidden={true} className="shrink-0 mt-0.5" />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-mono font-bold uppercase tracking-wider ${cfg.badge}`}
          >
            {label}
          </span>
          {title && (
            <h4 className={`text-sm font-bold leading-tight break-words ${cfg.titleText}`}>
              {title}
            </h4>
          )}
        </div>
        <p className={`text-xs leading-relaxed break-words ${cfg.bodyText}`}>{message}</p>
        {children}
      </div>
    </div>
  );
}
