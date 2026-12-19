"use client";

import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  X,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Info,
  ArrowRight,
} from "lucide-react";
import Link from "next/link";
import { useLanguage } from "@/context/LanguageContext";
import { playQuantumCompletionSound } from "@/lib/sound";
import { getSeverityLabel, type AlertSeverity } from "@/lib/voiceAndAudio";

export interface ToastItem {
  id: string;
  title: string;
  message: string;
  type?: "success" | "quantum" | "info" | "warning" | "error";
  actionUrl?: string;
  actionLabel?: string;
  duration?: number;
  playAudio?: boolean;
}

const TOAST_EVENT = "quresight_show_toast";

export function showToast(toast: Omit<ToastItem, "id">) {
  if (typeof window !== "undefined") {
    const event = new CustomEvent(TOAST_EVENT, {
      detail: {
        ...toast,
        id: `toast-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
      },
    });
    window.dispatchEvent(event);
  }
}

export default function ToastContainer() {
  const { language, tKey } = useLanguage();
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  useEffect(() => {
    const handleToast = (e: Event) => {
      const customEvent = e as CustomEvent<ToastItem>;
      if (customEvent.detail) {
        const newToast = customEvent.detail;
        setToasts((prev) => [newToast, ...prev].slice(0, 4));

        // Optional audio cue (never autoplays before user gesture, respects mute & volume)
        if (newToast.playAudio) {
          playQuantumCompletionSound(false);
        }

        const duration = newToast.duration || 5000;
        setTimeout(() => {
          removeToast(newToast.id);
        }, duration);
      }
    };

    window.addEventListener(TOAST_EVENT, handleToast);
    return () => window.removeEventListener(TOAST_EVENT, handleToast);
  }, []);

  const removeToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  const getVisuals = (type?: ToastItem["type"]) => {
    switch (type) {
      case "success":
        return {
          icon: <CheckCircle2 size={16} className="text-emerald-800 shrink-0" aria-hidden={true} />,
          bar: "bg-emerald-700",
          badge: "bg-emerald-800 text-white",
          severity: "success" as AlertSeverity,
          role: "status" as const,
          live: "polite" as const,
        };
      case "quantum":
        return {
          icon: <Sparkles size={16} className="text-[#006766] shrink-0" aria-hidden={true} />,
          bar: "bg-[#006766]",
          badge: "bg-[#006766] text-white",
          severity: "quantum" as AlertSeverity,
          role: "status" as const,
          live: "polite" as const,
        };
      case "warning":
        return {
          icon: <AlertTriangle size={16} className="text-amber-800 shrink-0" aria-hidden={true} />,
          bar: "bg-amber-600",
          badge: "bg-amber-800 text-white",
          severity: "warning" as AlertSeverity,
          role: "alert" as const,
          live: "assertive" as const,
        };
      case "error":
        return {
          icon: <AlertTriangle size={16} className="text-rose-800 shrink-0" aria-hidden={true} />,
          bar: "bg-rose-700",
          badge: "bg-rose-700 text-white",
          severity: "error" as AlertSeverity,
          role: "alert" as const,
          live: "assertive" as const,
        };
      case "info":
      default:
        return {
          icon: <Info size={16} className="text-slate-700 shrink-0" aria-hidden={true} />,
          bar: "bg-slate-700",
          badge: "bg-slate-700 text-white",
          severity: "info" as AlertSeverity,
          role: "status" as const,
          live: "polite" as const,
        };
    }
  };

  return (
    <div
      role="region"
      aria-label={tKey("nav.notifications")}
      className="fixed top-16 left-3 right-3 sm:left-auto sm:top-5 sm:right-5 sm:max-w-sm z-[99999] flex flex-col gap-2.5 pointer-events-none font-sans"
    >
      <AnimatePresence>
        {toasts.map((toast) => {
          const vis = getVisuals(toast.type);
          return (
            <motion.div
              key={toast.id}
              role={vis.role}
              aria-live={vis.live}
              aria-atomic="true"
              initial={{ opacity: 0, y: -12, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.96 }}
              transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              className="pointer-events-auto w-full bg-white rounded-2xl border border-[#CBE0DC] shadow-xl p-3.5 pr-4 flex items-start gap-3 relative overflow-hidden"
            >
              <div className={`w-1 self-stretch rounded-full shrink-0 ${vis.bar}`} aria-hidden={true} />
              <div className="mt-0.5">{vis.icon}</div>

              <div className="flex-1 min-w-0 pr-1">
                <div className="flex flex-wrap items-center gap-1.5 mb-0.5">
                  <span className={`px-1.5 py-0.2 rounded text-[9px] font-mono font-bold uppercase ${vis.badge}`}>
                    {getSeverityLabel(vis.severity, language)}
                  </span>
                  <h4 className="font-sans text-xs font-bold text-[#082827] tracking-tight break-words">
                    {toast.title}
                  </h4>
                </div>
                <p className="text-[11.5px] text-[#3E5854] leading-snug break-words">
                  {toast.message}
                </p>

                {toast.actionUrl && (
                  <Link
                    href={toast.actionUrl}
                    onClick={() => removeToast(toast.id)}
                    className="inline-flex items-center gap-1 text-[11px] font-mono text-[#006766] hover:underline font-semibold mt-1.5 cursor-pointer"
                  >
                    <span>{toast.actionLabel || "View Details"}</span>
                    <ArrowRight size={10} aria-hidden={true} />
                  </Link>
                )}
              </div>

              <button
                type="button"
                onClick={() => removeToast(toast.id)}
                aria-label={tKey("state.dismiss")}
                className="p-1 rounded-lg hover:bg-[#E6F7F4] text-[#3E5854] hover:text-[#082827] transition-colors cursor-pointer shrink-0 -mr-1 -mt-0.5 focus-visible:outline-2 focus-visible:outline-[#006766]"
              >
                <X size={14} aria-hidden={true} />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
