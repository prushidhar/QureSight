"use client";

import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "motion/react";
import {
  Sliders,
  ShieldCheck,
  Zap,
  CheckCircle2,
  Trash2,
  Download,
  AlertTriangle,
  LogOut,
  X,
  Volume2,
  ShieldAlert,
  Loader2,
  Languages,
} from "lucide-react";
import HelpTooltip from "@/components/common/HelpTooltip";
import { showToast } from "@/components/common/ToastNotification";
import LanguageSwitcher from "@/components/common/LanguageSwitcher";
import { replayOnboarding } from "@/components/common/OnboardingTour";
import { getAudioPreferences, setAudioPreferences } from "@/lib/voiceAndAudio";
import { useLanguage } from "@/context/LanguageContext";
import { AuthService } from "@/services/auth.service";
import { ScreeningService } from "@/services/screening.service";
import { playQuantumCompletionSound } from "@/lib/sound";

export default function SettingsPage() {
  const router = useRouter();
  const { tKey } = useLanguage();

  // Settings State (Persisted)
  const [autoSaveHistory, setAutoSaveHistory] = useState(true);
  const [autoDownloadReport, setAutoDownloadReport] = useState(false);
  const [highContrastMode, setHighContrastMode] = useState(false);
  const [soundEffects, setSoundEffects] = useState(false);
  const [alertVolume, setAlertVolume] = useState(0.5);
  const [lastSavedTime, setLastSavedTime] = useState<string | null>(null);
  const [historyCount, setHistoryCount] = useState(0);

  // User Profile
  const [userEmail, setUserEmail] = useState("");
  const [userName, setUserName] = useState("Investigator");

  // Deletion Modal State
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [isDeleting, setIsDeleting] = useState(false);

  // Clear History Modal State
  const [isClearModalOpen, setIsClearModalOpen] = useState(false);
  const [isClearing, setIsClearing] = useState(false);

  // Load settings & database screening counts
  useEffect(() => {
    if (typeof window !== "undefined") {
      const savedAutoSave = localStorage.getItem("quresight_setting_autosave");
      const savedAutoDl = localStorage.getItem("quresight_setting_autodl");
      const savedHighContrast = localStorage.getItem("quresight_setting_highcontrast");
      const savedAudio = localStorage.getItem("quresight_setting_audio");

      if (savedAutoSave !== null) setAutoSaveHistory(savedAutoSave === "true");
      if (savedAutoDl !== null) setAutoDownloadReport(savedAutoDl === "true");
      if (savedHighContrast !== null) {
        const isHigh = savedHighContrast === "true";
        setHighContrastMode(isHigh);
        applyHighContrast(isHigh);
      }
      if (savedAudio !== null) setSoundEffects(savedAudio === "true");
      const aPrefs = getAudioPreferences();
      setSoundEffects(!aPrefs.muted);
      setAlertVolume(aPrefs.volume);

      const cached = AuthService.getCachedUser();
      if (cached) {
        setUserEmail(cached.email || "");
        setUserName(cached.fullName || cached.username || "Investigator");
      }

      // Fetch real screening count from Supabase
      ScreeningService.getScreenings()
        .then((records) => {
          setHistoryCount(records.length);
        })
        .catch(() => {});
    }
  }, []);

  const applyHighContrast = (enable: boolean) => {
    if (typeof document !== "undefined") {
      if (enable) {
        document.documentElement.classList.add("high-contrast-mode");
      } else {
        document.documentElement.classList.remove("high-contrast-mode");
      }
    }
  };

  const triggerAutoSaveFeedback = (settingName: string, stateText: string) => {
    setLastSavedTime(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
    showToast({
      title: `${settingName} ${stateText}`,
      message: "Preference auto-saved and applied.",
      type: "info",
      duration: 3000,
    });
  };

  const handleToggleAutoSave = (val: boolean) => {
    setAutoSaveHistory(val);
    if (typeof window !== "undefined") {
      localStorage.setItem("quresight_setting_autosave", String(val));
    }
    triggerAutoSaveFeedback("Auto-Save Screenings", val ? "Enabled" : "Disabled");
  };

  const handleToggleAutoDownload = (val: boolean) => {
    setAutoDownloadReport(val);
    if (typeof window !== "undefined") {
      localStorage.setItem("quresight_setting_autodl", String(val));
    }
    triggerAutoSaveFeedback("Auto-Generate Report", val ? "Enabled" : "Disabled");
  };

  const handleToggleHighContrast = (val: boolean) => {
    setHighContrastMode(val);
    applyHighContrast(val);
    if (typeof window !== "undefined") {
      localStorage.setItem("quresight_setting_highcontrast", String(val));
    }
    triggerAutoSaveFeedback("High-Contrast Mode", val ? "Active" : "Standard");
  };

  const handleToggleAudio = (val: boolean) => {
    setSoundEffects(val);
    setAudioPreferences({ muted: !val, volume: alertVolume });
    if (val) playQuantumCompletionSound(true);
    triggerAutoSaveFeedback("Audio Feedback", val ? "Enabled" : "Muted");
  };

  const handleVolumeChange = (val: number) => {
    setAlertVolume(val);
    setSoundEffects(val > 0);
    setAudioPreferences({ volume: val, muted: val === 0 });
  };

  const handleExportAllData = async () => {
    try {
      const records = await ScreeningService.getScreenings();
      const blob = new Blob([JSON.stringify(records, null, 2)], {
        type: "application/json;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `quresight_clinical_audit_${Date.now()}.json`;
      link.click();
      URL.revokeObjectURL(url);
      showToast({
        title: "Audit Export Downloaded",
        message: `${records.length} diagnostic screening records exported to JSON.`,
        type: "success",
      });
    } catch {
      showToast({
        title: "Export Failed",
        message: "Could not export screening history.",
        type: "warning",
      });
    }
  };

  const handleConfirmClearHistory = async () => {
    setIsClearing(true);
    try {
      await ScreeningService.clearAllScreenings();
      setHistoryCount(0);
      setIsClearModalOpen(false);
      showToast({
        title: "History Cleared",
        message: "All patient screening logs deleted from Supabase database.",
        type: "info",
      });
    } catch {
      showToast({
        title: "Clear Failed",
        message: "Error clearing database records.",
        type: "warning",
      });
    } finally {
      setIsClearing(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await AuthService.logout();
      showToast({
        title: "Signed Out",
        message: "Your session has been closed.",
        type: "info",
      });
      router.push("/login");
    } catch {
      router.push("/login");
    }
  };

  const handleConfirmDeleteAccount = async () => {
    if (deleteConfirmText.trim().toUpperCase() !== "DELETE") return;
    setIsDeleting(true);
    try {
      await AuthService.deleteAccount();
      showToast({
        title: "Account Deleted",
        message: "Your user account and associated clinical records have been purged.",
        type: "warning",
      });
      router.push("/register");
    } catch (err: unknown) {
      showToast({
        title: "Deletion Failed",
        message: err instanceof Error ? err.message : "Could not delete account. Please try again.",
        type: "warning",
      });
      setIsDeleting(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.35, ease: "easeOut" }}
      className="space-y-5 pb-12 w-full"
    >
      {/* HEADER SECTION (Matching MedTech Workstation Design) */}
      <div className="rounded-3xl border border-[#DFEBE8] bg-gradient-to-br from-white via-[#FAFDFD] to-[#EBF7F5]/50 p-6 sm:p-7 shadow-[0_4px_24px_-8px_rgba(0,103,102,0.08)] relative overflow-hidden">
        <div className="absolute top-0 right-0 w-80 h-80 bg-gradient-to-bl from-[#00B489]/10 via-[#006766]/5 to-transparent pointer-events-none rounded-full blur-3xl" />

        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 relative z-10">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#E6F7F4] border border-[#00B489]/30 text-xs font-semibold text-[#006766]">
              <span className="w-2 h-2 rounded-full bg-[#00B489] animate-pulse" />
              <span>Preferences &amp; System Configuration</span>
            </div>
            <h1 className="font-sans text-2xl sm:text-3xl font-extrabold text-[#082827] tracking-tight">
              Application Settings
            </h1>
            <p className="text-xs sm:text-sm text-[#5A7470] font-normal leading-relaxed">
              Configure screening automation, diagnostic display preferences, and local data retention.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl bg-white border border-[#DFEBE8] text-[#006766] text-xs font-mono font-semibold shadow-2xs">
              <span className="w-2 h-2 rounded-full bg-[#00B489] animate-pulse" />
              <span>Auto-saving active {lastSavedTime ? `· ${lastSavedTime}` : ""}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Platform Display Language Card */}
      <div className="p-5 rounded-2xl bg-white border border-[#DFEBE8] shadow-[0_4px_20px_-8px_rgba(0,103,102,0.05)] space-y-3">
        <div className="flex items-center justify-between border-b border-[#DFEBE8] pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#E6F7F4] text-[#006766] flex items-center justify-center">
              <Languages size={16} />
            </div>
            <div>
              <h2 className="text-sm font-bold text-[#082827]">Platform Language</h2>
              <p className="text-[11px] text-[#5A7470]">Switch UI across English, Telugu (తెలుగు), and Hindi (हिन्दी) for the entire platform</p>
            </div>
          </div>
        </div>
        <LanguageSwitcher variant="card" />
      </div>

      {/* Grid of Settings Sections */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* 1. Screening Automation */}
        <div className="p-5 rounded-2xl bg-white border border-[#DFEBE8] shadow-[0_4px_20px_-8px_rgba(0,103,102,0.05)] space-y-4">
          <div className="flex items-center gap-2.5 border-b border-[#DFEBE8] pb-3">
            <div className="w-8 h-8 rounded-xl bg-[#E6F7F4] text-[#006766] flex items-center justify-center">
              <Zap size={16} />
            </div>
            <div>
              <h2 className="font-sans text-base font-bold text-[#082827]">Screening Automation</h2>
              <p className="text-[11px] text-[#5A7470]">Control diagnostic test behaviors</p>
            </div>
          </div>

          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between p-3.5 rounded-xl bg-[#F7FAF9] border border-[#DFEBE8]">
              <div className="space-y-0.5 max-w-[280px]">
                <div className="flex items-center gap-1">
                  <span className="font-bold text-[#082827]">Auto-Save Screening Cases</span>
                  <HelpTooltip text="Automatically saves every patient diagnosis directly to the Supabase database." />
                </div>
                <p className="text-[11px] text-[#5A7470] font-normal">
                  Save new test runs automatically to your audit trail.
                </p>
              </div>
              <input
                type="checkbox"
                checked={autoSaveHistory}
                aria-label="Auto-Save Screening Cases"
                onChange={(e) => handleToggleAutoSave(e.target.checked)}
                className="w-4 h-4 accent-[#006766] cursor-pointer rounded"
              />
            </div>

            <div className="flex items-center justify-between p-3.5 rounded-xl bg-[#F7FAF9] border border-[#DFEBE8]">
              <div className="space-y-0.5 max-w-[280px]">
                <div className="flex items-center gap-1">
                  <span className="font-bold text-[#082827]">Auto-Generate Report File</span>
                  <HelpTooltip text="Generates a downloadable summary report immediately when a screening finishes." />
                </div>
                <p className="text-[11px] text-[#5A7470] font-normal">
                  Trigger report download on screening completion.
                </p>
              </div>
              <input
                type="checkbox"
                checked={autoDownloadReport}
                aria-label="Auto-Generate Report File"
                onChange={(e) => handleToggleAutoDownload(e.target.checked)}
                className="w-4 h-4 accent-[#006766] cursor-pointer rounded"
              />
            </div>
          </div>
        </div>

        {/* 2. Display & Interface */}
        <div className="p-5 rounded-2xl bg-white border border-[#DFEBE8] shadow-[0_4px_20px_-8px_rgba(0,103,102,0.05)] space-y-4">
          <div className="flex items-center gap-2.5 border-b border-[#DFEBE8] pb-3">
            <div className="w-8 h-8 rounded-xl bg-[#E6F7F4] text-[#006766] flex items-center justify-center">
              <Sliders size={16} />
            </div>
            <div>
              <h2 className="font-sans text-base font-bold text-[#082827]">Interface &amp; Display</h2>
              <p className="text-[11px] text-[#5A7470]">Visual contrast and ergonomics</p>
            </div>
          </div>

          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between p-3.5 rounded-xl bg-[#F7FAF9] border border-[#DFEBE8]">
              <div className="space-y-0.5 max-w-[280px]">
                <div className="flex items-center gap-1">
                  <span className="font-bold text-[#082827]">High-Contrast Medical Mode</span>
                  <HelpTooltip text="Increases border contrast and darkens text elements for clinical viewing environments." />
                </div>
                <p className="text-[11px] text-[#5A7470] font-normal">
                  Enhanced clarity on bright medical displays.
                </p>
              </div>
              <input
                type="checkbox"
                checked={highContrastMode}
                aria-label="High-Contrast Medical Mode"
                onChange={(e) => handleToggleHighContrast(e.target.checked)}
                className="w-4 h-4 accent-[#006766] cursor-pointer rounded"
              />
            </div>

            <div className="space-y-2 p-3.5 rounded-xl bg-[#F7FAF9] border border-[#DFEBE8]">
              <div className="flex items-center justify-between gap-2">
                <div className="space-y-0.5 max-w-[280px]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-[#082827]">Interactive Audio Feedback</span>
                    <button
                      type="button"
                      onClick={() => playQuantumCompletionSound(true)}
                      title="Test Completion Sound"
                      className="inline-flex items-center gap-1 text-[10px] font-mono text-[#006766] hover:underline cursor-pointer font-bold"
                    >
                      <Volume2 size={11} aria-hidden={true} /> Test Sound
                    </button>
                  </div>
                  <p className="text-[11px] text-[#5A7470] font-normal">
                    Optional audio cue after user interaction. Respects mute and volume.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={soundEffects}
                  aria-label={soundEffects ? tKey("settings.muteAudio") : tKey("settings.unmuteAudio")}
                  onChange={(e) => handleToggleAudio(e.target.checked)}
                  className="w-4 h-4 accent-[#006766] cursor-pointer rounded shrink-0"
                />
              </div>
              <label className="flex items-center gap-3 text-[11px] font-mono text-[#3E5854] pt-1">
                <span>{tKey("settings.volume")}</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.1}
                  value={soundEffects ? alertVolume : 0}
                  onChange={(e) => handleVolumeChange(Number(e.target.value))}
                  aria-label={tKey("settings.volume")}
                  className="flex-1 accent-[#006766] cursor-pointer"
                />
                <span className="w-9 text-right">{Math.round((soundEffects ? alertVolume : 0) * 100)}%</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-xl bg-[#F7FAF9] border border-[#DFEBE8]">
              <div className="space-y-0.5 min-w-0">
                <span className="font-bold text-[#082827] block">{tKey("settings.replayOnboarding")}</span>
                <p className="text-[11px] text-[#5A7470] font-normal">
                  {tKey("settings.replayOnboardingDesc")}
                </p>
              </div>
              <button
                type="button"
                onClick={replayOnboarding}
                data-testid="settings-replay-onboarding-btn"
                className="px-3 py-1.5 rounded-xl bg-[#006766] hover:bg-[#084E4D] text-white text-xs font-semibold cursor-pointer shrink-0"
              >
                {tKey("nav.replayTour")}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Data Management Section */}
      <div className="p-5 rounded-2xl bg-white border border-[#DFEBE8] shadow-[0_4px_20px_-8px_rgba(0,103,102,0.05)] space-y-4">
        <div className="flex items-center justify-between border-b border-[#DFEBE8] pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#E6F7F4] text-[#006766] flex items-center justify-center">
              <ShieldCheck size={16} />
            </div>
            <div>
              <h2 className="font-sans text-base font-bold text-[#082827]">Data Retention &amp; Privacy</h2>
              <p className="text-[11px] text-[#5A7470]">Manage stored records and data exports</p>
            </div>
          </div>
          <span className="text-xs font-mono text-[#5A7470] font-semibold">{historyCount} records stored</span>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <p className="text-[#5A7470] font-normal max-w-md">
            All screening data is stored securely in your database. You can export the raw audit trail or clear records at any time.
          </p>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleExportAllData}
              className="px-4 py-2 rounded-xl bg-[#F2F7F6] hover:bg-[#E6F7F4] border border-[#DFEBE8] text-[#082827] font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Download size={13} /> Export Audit JSON
            </button>
            <button
              type="button"
              onClick={() => setIsClearModalOpen(true)}
              className="px-4 py-2 rounded-xl bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Trash2 size={13} /> Clear Stored History
            </button>
          </div>
        </div>
      </div>

      {/* Session & Authentication Section */}
      <div className="p-5 rounded-2xl bg-white border border-[#DFEBE8] shadow-[0_4px_20px_-8px_rgba(0,103,102,0.05)] space-y-4">
        <div className="flex items-center justify-between border-b border-[#DFEBE8] pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#E6F7F4] text-[#006766] flex items-center justify-center">
              <LogOut size={16} />
            </div>
            <div>
              <h2 className="font-sans text-base font-bold text-[#082827]">Session &amp; Authentication</h2>
              <p className="text-[11px] text-[#5A7470]">Active researcher profile and security credentials</p>
            </div>
          </div>
          <span className="text-[11px] font-mono text-[#006766] bg-[#E6F7F4] px-2.5 py-0.5 rounded-full border border-[#00B489]/30 font-semibold">
            Authenticated
          </span>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div>
            <div className="font-sans text-sm font-bold text-[#082827]">{userName}</div>
            <div className="text-[#5A7470] font-mono text-[11px]">{userEmail || "investigator@quresight.internal"}</div>
          </div>

          <button
            type="button"
            onClick={handleSignOut}
            className="px-4 py-2.5 rounded-xl border border-[#DFEBE8] bg-[#F2F7F6] hover:bg-[#E6F7F4] text-[#082827] font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <LogOut size={13} /> Sign Out of Session
          </button>
        </div>
      </div>

      {/* Danger Zone: Permanent Account Deletion */}
      <div className="p-5 rounded-2xl bg-red-50/50 border border-red-200 shadow-2xs space-y-4">
        <div className="flex items-center justify-between border-b border-red-200 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-red-100 text-red-700 flex items-center justify-center">
              <ShieldAlert size={16} />
            </div>
            <div>
              <h2 className="font-sans text-base font-bold text-red-900">Danger Zone</h2>
              <p className="text-[11px] text-red-700">Permanent account &amp; data deletion</p>
            </div>
          </div>
          <span className="text-[10px] font-mono uppercase tracking-wider text-red-700 bg-red-100 px-2.5 py-0.5 rounded-full font-bold">
            Irreversible
          </span>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <p className="text-red-800 font-normal max-w-lg leading-relaxed">
            Permanently delete your user account, active session tokens, all saved patient screening cases, and notification records from Supabase. This action cannot be recovered.
          </p>

          <button
            type="button"
            onClick={() => {
              setDeleteConfirmText("");
              setIsDeleteModalOpen(true);
            }}
            className="px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-semibold text-xs flex items-center gap-2 transition-all cursor-pointer shadow-xs shrink-0"
          >
            <Trash2 size={13} /> Delete Account Permanently
          </button>
        </div>
      </div>

      {/* MODAL 1: Cross-Confirmation Dialog for Clear History */}
      <AnimatePresence>
        {isClearModalOpen && (
          <div className="fixed inset-0 z-[99999] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => !isClearing && setIsClearModalOpen(false)}
              className="absolute inset-0 bg-black/50 backdrop-blur-xs"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              className="relative w-full max-w-md bg-white rounded-3xl border border-[#DFEBE8] shadow-2xl p-6 space-y-4 overflow-hidden z-10"
            >
              {/* Modal Top Header with Cross X Button */}
              <div className="flex items-center justify-between border-b border-[#DFEBE8] pb-3">
                <div className="flex items-center gap-2 text-red-700">
                  <Trash2 size={18} />
                  <h3 className="font-sans text-base font-bold text-[#082827]">Clear Screening History</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setIsClearModalOpen(false)}
                  disabled={isClearing}
                  aria-label="Cancel"
                  className="p-1.5 rounded-lg hover:bg-[#F2F7F6] text-[#5A7470] hover:text-[#082827] transition-colors cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              <p className="text-xs text-[#5A7470] leading-relaxed">
                Are you sure you want to permanently delete all <strong>{historyCount}</strong> saved patient diagnosis records from the Supabase cloud database?
              </p>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setIsClearModalOpen(false)}
                  disabled={isClearing}
                  className="px-4 py-2 rounded-xl border border-[#DFEBE8] bg-[#F2F7F6] hover:bg-[#E6F7F4] text-xs font-semibold text-[#082827] transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmClearHistory}
                  disabled={isClearing}
                  className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold transition-all shadow-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isClearing ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
                  <span>{isClearing ? "Clearing..." : "Yes, Clear All History"}</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MODAL 2: Strict Cross-Confirmation Dialog for Account Deletion */}
      <AnimatePresence>
        {isDeleteModalOpen && (
          <div className="fixed inset-0 z-[99999] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => !isDeleting && setIsDeleteModalOpen(false)}
              className="absolute inset-0 bg-black/60 backdrop-blur-xs"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              className="relative w-full max-w-lg bg-white rounded-3xl border border-red-200 shadow-2xl p-6 space-y-4 overflow-hidden z-10"
            >
              {/* Header with Close Cross Button */}
              <div className="flex items-center justify-between border-b border-[#DFEBE8] pb-3">
                <div className="flex items-center gap-2 text-red-600">
                  <AlertTriangle size={20} />
                  <h3 className="font-sans text-lg font-bold text-red-950">
                    Delete Account Permanently
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setIsDeleteModalOpen(false)}
                  disabled={isDeleting}
                  aria-label="Close dialog"
                  className="p-1.5 rounded-xl hover:bg-red-100 text-[#5A7470] hover:text-[#082827] transition-colors cursor-pointer group"
                >
                  <X size={17} className="group-hover:rotate-90 transition-transform duration-150" />
                </button>
              </div>

              {/* Warning Content */}
              <div className="space-y-2 text-xs text-[#5A7470] leading-relaxed">
                <p className="text-red-900 font-medium bg-red-50 p-3 rounded-2xl border border-red-200">
                  ⚠️ This action is permanent and cannot be undone. All your login credentials, profile data, patient screenings, feature attributions, and notifications will be wiped from Supabase immediately.
                </p>
                <p>
                  Target Account: <strong className="text-[#082827] font-semibold">{userEmail || userName}</strong>
                </p>
              </div>

              {/* Safety Typing Verification */}
              <div className="space-y-1.5 pt-1">
                <label className="block text-[11px] font-mono uppercase tracking-wider text-[#5A7470] font-bold">
                  Type <span className="text-red-600 font-bold">DELETE</span> to confirm:
                </label>
                <input
                  type="text"
                  value={deleteConfirmText}
                  onChange={(e) => setDeleteConfirmText(e.target.value)}
                  placeholder="DELETE"
                  disabled={isDeleting}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#F7FAF9] border border-red-300 font-mono text-xs text-[#082827] placeholder:text-[#5A7470]/50 focus:outline-none focus:ring-1 focus:ring-red-600 focus:border-red-600 transition-all"
                />
              </div>

              {/* Action Buttons */}
              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#DFEBE8]">
                <button
                  type="button"
                  onClick={() => setIsDeleteModalOpen(false)}
                  disabled={isDeleting}
                  className="px-4 py-2 rounded-xl border border-[#DFEBE8] bg-[#F2F7F6] hover:bg-[#E6F7F4] text-xs font-semibold text-[#082827] transition-colors cursor-pointer"
                >
                  Cancel &amp; Keep Account
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDeleteAccount}
                  disabled={deleteConfirmText.trim().toUpperCase() !== "DELETE" || isDeleting}
                  className="px-5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold transition-all shadow-xs flex items-center gap-2 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {isDeleting ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                  <span>{isDeleting ? "Purging Account..." : "Permanently Delete"}</span>
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
