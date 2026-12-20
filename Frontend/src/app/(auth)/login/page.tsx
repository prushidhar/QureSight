"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "motion/react";
import { Eye, EyeOff, Loader2, X, Sparkles, Stethoscope, FlaskConical, HeartPulse } from "lucide-react";
import { AuthService } from "@/services/auth.service";
import { isFirebaseConfigured } from "@/lib/firebase";
import { useBackendStatus } from "@/services/backend-warmer.service";
import { setTokens, setUserData } from "@/lib/api";
import {
  ROLE_METADATA,
  ROLE_ORDER,
  getDashboardPathForRole,
  type UserRole,
} from "@/lib/roleRouting";
import BrandLogo from "@/components/common/BrandLogo";
import BackendStandbyBanner from "@/components/common/BackendStandbyBanner";

function GoogleIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
      />
    </svg>
  );
}

const easeOut = [0.16, 1, 0.3, 1] as const;

export default function LoginPage() {
  const router = useRouter();
  const { isOnline } = useBackendStatus();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [selectedPortal, setSelectedPortal] = useState<UserRole>("CLINICIAN");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [pendingApprovalMsg, setPendingApprovalMsg] = useState("");
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [waitElapsed, setWaitElapsed] = useState(0);
  const [decodedGoogleProfile, setDecodedGoogleProfile] = useState<{ email: string; name: string; avatar: string | null } | null>(null);

  // In-flight request timer for cold start detection
  useEffect(() => {
    let interval: NodeJS.Timeout | null = null;
    if (isLoading || isGoogleLoading) {
      setWaitElapsed(0);
      interval = setInterval(() => {
        setWaitElapsed((prev) => prev + 1);
      }, 1000);
    } else {
      setWaitElapsed(0);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [isLoading, isGoogleLoading]);

  // Automatically clear standby notification as soon as cloud server is confirmed online
  useEffect(() => {
    if (isOnline && (errorMessage.includes("standby") || errorMessage.includes("waking up"))) {
      setErrorMessage("");
    }
  }, [isOnline, errorMessage]);

  // Auth Check Guard
  useEffect(() => {
    if (AuthService.isAuthenticated()) {
      AuthService.getCurrentUser()
        .then((user) => {
          router.replace(getDashboardPathForRole(user?.role));
        })
        .catch(() => {
          setIsCheckingAuth(false);
        });
    } else {
      setIsCheckingAuth(false);
    }
  }, [router]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage("");

    if (!email || !password) {
      setErrorMessage("Please enter both your email address and password.");
      return;
    }

    setIsLoading(true);

    try {
      const response = isFirebaseConfigured()
        ? await AuthService.firebaseLogin({ email, password, expectedRole: selectedPortal })
        : await AuthService.login({ email, password, expectedRole: selectedPortal });

      if (typeof window !== "undefined") {
        localStorage.setItem("quresight_user_email", response.user.email);
        localStorage.setItem("quresight_user_name", response.user.username);
        if (response.user.profileImageUrl) {
          localStorage.setItem("quresight_user_avatar", response.user.profileImageUrl);
        }
      }

      window.location.href = getDashboardPathForRole(response.user.role);
    } catch (err) {
      const raw = err instanceof Error ? err.message : "Invalid email or password.";
      if (raw === "EMAIL_NOT_VERIFIED") {
        window.location.href = `/verify-email?email=${encodeURIComponent(email.trim())}`;
        return;
      }
      setErrorMessage(raw);
      setIsLoading(false);
    }
  };

  // Safety timeout: if isGoogleLoading stays active for >85s, auto-cancel and alert user
  useEffect(() => {
    if (!isGoogleLoading) return;
    const timeout = setTimeout(() => {
      setIsGoogleLoading(false);
      setErrorMessage("The server took too long to respond. If it was sleeping, please try again now.");
    }, 85000);
    return () => clearTimeout(timeout);
  }, [isGoogleLoading]);

  const completeFirebaseAuth = useCallback((authResponse: Awaited<ReturnType<typeof AuthService.exchangeFirebaseToken>>, fallbackName = "Doctor") => {
    if (authResponse.pendingApproval) {
      setErrorMessage("");
      setPendingApprovalMsg(
        authResponse.message ||
          "Your account presently has no permissions for this portal. Your details have been submitted for Administrator approval — once approved in the Admin Portal, you can sign in."
      );
      setIsGoogleLoading(false);
      return;
    }
    const rawName = authResponse?.user?.fullName || authResponse?.user?.username || fallbackName;
    const displayName = rawName.replace(/_/g, " ").trim() || "Doctor";

    if (typeof window !== "undefined") {
      localStorage.setItem("quresight_user_email", authResponse.user.email);
      localStorage.setItem("quresight_user_name", displayName);
      if (authResponse.user.profileImageUrl) {
        localStorage.setItem("quresight_user_avatar", authResponse.user.profileImageUrl);
      }
    }

    if (authResponse.isNewUser && authResponse.user.role?.toUpperCase() === "CLINICIAN") {
      if (typeof window !== "undefined") {
        localStorage.setItem("quresight_is_new_registration", "true");
      }
      window.location.href = `/welcome?name=${encodeURIComponent(displayName)}`;
    } else {
      window.location.href = getDashboardPathForRole(authResponse.user.role);
    }
  }, []);

  const handleGoogleClick = async () => {
    setErrorMessage("");
    setPendingApprovalMsg("");
    if (!isFirebaseConfigured()) {
      setErrorMessage("Firebase Authentication is not configured yet. Please add NEXT_PUBLIC_FIREBASE_* environment variables.");
      return;
    }

    setIsGoogleLoading(true);
    try {
      const result = await AuthService.firebaseGoogleLogin(selectedPortal);
      if (result.redirecting || !result.authResponse) {
        return;
      }
      setDecodedGoogleProfile({
        email: result.firebaseUser.email,
        name: result.firebaseUser.displayName,
        avatar: result.firebaseUser.photoURL,
      });
      completeFirebaseAuth(result.authResponse, result.firebaseUser.displayName);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Google authentication failed.";
      setErrorMessage(message);
      setIsGoogleLoading(false);
    }
  };

  // Complete Firebase redirect sign-in if popup was blocked
  useEffect(() => {
    let active = true;
    AuthService.checkFirebaseRedirectResult()
      .then((result) => {
        if (!active || !result) return;
        setIsGoogleLoading(true);
        setDecodedGoogleProfile({
          email: result.firebaseUser.email,
          name: result.firebaseUser.displayName,
          avatar: result.firebaseUser.photoURL,
        });
        completeFirebaseAuth(result.authResponse, result.firebaseUser.displayName);
      })
      .catch((err) => {
        if (!active) return;
        const message = err instanceof Error ? err.message : "Google authentication failed.";
        setErrorMessage(message);
        setIsGoogleLoading(false);
      });
    return () => {
      active = false;
    };
  }, [completeFirebaseAuth]);

  const isAnyLoading = isLoading || isGoogleLoading;

  if (isCheckingAuth) {
    return (
      <div className="min-h-screen w-full flex items-center justify-center bg-[#F2F7F6]">
        <div className="w-8 h-8 border-2 border-[#082827] border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <main className="min-h-screen w-full bg-[#F2F7F6] flex items-center justify-center p-4 sm:p-6 md:p-8 py-8 sm:py-12 font-sans selection:bg-[#006766] selection:text-white overflow-y-auto relative">
      {/* Top-Right Cross Button to Landing (Outside Card) */}
      <Link
        href="/"
        aria-label="Back to landing page"
        className="fixed top-6 right-6 z-50 w-10 h-10 rounded-full bg-white/90 hover:bg-white border border-[#DFEBE8] backdrop-blur-md flex items-center justify-center text-[#5A7470] hover:text-[#082827] transition-all hover:scale-105 shadow-sm group cursor-pointer"
      >
        <X size={18} className="group-hover:rotate-90 transition-transform duration-200" />
      </Link>

      {/* Luxury Split Card with Smooth Fade-In */}
      <motion.div 
        initial={{ opacity: 0, scale: 0.97, y: 15 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.6, ease: easeOut }}
        className="w-full max-w-6xl min-h-[720px] bg-white rounded-[2.5rem] border border-[#DFEBE8] shadow-[0_24px_60px_-30px_rgba(0,103,102,0.12)] overflow-hidden grid grid-cols-1 lg:grid-cols-12"
      >
        {/* LEFT COLUMN: Dribbble MedTech AI Diagnostics Presentation Card */}
        <motion.div 
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.7, delay: 0.1, ease: easeOut }}
          className="hidden lg:flex lg:col-span-6 relative bg-gradient-to-br from-[#006766] via-[#084E4D] to-[#033433] p-10 flex-col justify-between overflow-hidden rounded-[2.2rem] m-3 shadow-lg text-white"
        >
          {/* Subtle Diagnostic Pulse Background Ornaments */}
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-96 h-96 rounded-full bg-quantum/15 blur-3xl pointer-events-none" />
          <div className="absolute -bottom-10 -right-10 w-72 h-72 rounded-full bg-white/5 blur-2xl pointer-events-none" />

          {/* Top Label */}
          <div className="relative z-10">
            <div className="flex items-center gap-3">
              <span className="text-[10px] font-mono tracking-[0.25em] uppercase font-bold text-white/90 px-3 py-1 rounded-full bg-white/10 border border-white/20 backdrop-blur-xs">
                QURESIGHT CLINICAL SUITE
              </span>
              <div className="h-[1px] w-12 bg-white/20" />
            </div>
          </div>

          {/* Center: Dribbble High-Impact Medical Stats Cards */}
          <div className="relative z-10 space-y-4 my-auto py-6">
            <h1 className="font-sans text-3xl sm:text-4xl font-bold tracking-tight text-white leading-[1.15]">
              AI-Powered Early <br />
              Disease Detection
            </h1>
            <p className="text-white/80 text-sm font-normal leading-relaxed max-w-md">
              Clinical diagnostic models uncovering early pathology across pulmonary auscultation, cytology, and 12-lead waveforms.
            </p>

            {/* Metric Cards matching Dribbble shot */}
            <div className="grid grid-cols-2 gap-3 pt-4">
              <div className="p-4 rounded-2xl bg-white/10 border border-white/15 backdrop-blur-md space-y-1">
                <span className="font-sans text-3xl font-extrabold text-white tracking-tight">63%</span>
                <p className="text-xs text-white/80 leading-snug">reduction in missed positive clinical diagnoses.</p>
              </div>
              <div className="p-4 rounded-2xl bg-white/10 border border-white/15 backdrop-blur-md space-y-1">
                <span className="font-sans text-3xl font-extrabold text-white tracking-tight">2.7x</span>
                <p className="text-xs text-white/80 leading-snug">more effective than standard symptomatic screening.</p>
              </div>
            </div>
          </div>

          {/* Bottom Device & Calibration Status */}
          <div className="relative z-10 pt-4 border-t border-white/15 flex items-center justify-between text-xs text-white/80 font-mono">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span>Digital Sensor Calibrated</span>
            </div>
            <span className="text-white/60">Ver 2.4.0</span>
          </div>
        </motion.div>

        {/* RIGHT COLUMN: Clean Cream Sign In Form */}
        <motion.div 
          initial={{ opacity: 0, x: 25 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.7, delay: 0.15, ease: easeOut }}
          className="lg:col-span-6 p-8 sm:p-12 md:p-14 flex flex-col justify-between bg-white"
        >
          
          {/* Top Header Row with Logo & Pill Switcher */}
          <div className="flex items-center justify-between pb-4">
            <BrandLogo />

            {/* Pill Switcher */}
            <div className="flex items-center p-1 bg-[#F2F7F6] rounded-full border border-[#DFEBE8] text-xs font-medium">
              <div className="relative px-3.5 py-1.5 text-white rounded-full">
                <motion.div
                  layoutId="auth-tab-pill"
                  className="absolute inset-0 bg-primary rounded-full shadow-xs"
                  transition={{ type: "spring", stiffness: 380, damping: 30 }}
                />
                <span className="relative z-10 font-semibold text-white">Sign In</span>
              </div>
              <Link 
                href="/register" 
                className="relative px-3.5 py-1.5 text-[#5A7470] hover:text-[#082827] transition-colors rounded-full"
              >
                Sign Up
              </Link>
            </div>
          </div>

          {/* Form Content Area with Smooth Fade */}
          <div className="my-auto max-w-md w-full mx-auto py-6">
            <motion.div 
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.2 }}
              className="text-center mb-8"
            >
              <h2 className="font-sans text-3xl sm:text-4xl font-bold text-[#082827] tracking-tight mb-2">
                Welcome Back
              </h2>
              <p className="text-[#5A7470] text-xs sm:text-sm font-normal">
                Enter your credentials to access the diagnostic workbench
              </p>
              <BackendStandbyBanner />
            </motion.div>

            {/* Pending Admin Approval Notice */}
            {pendingApprovalMsg && (
              <div className="mb-6 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-1 text-left">
                <div className="font-bold text-amber-950">Administrator Approval Required</div>
                <p className="leading-relaxed">{pendingApprovalMsg}</p>
              </div>
            )}

            {/* Error Message */}
            <AnimatePresence>
              {errorMessage && (
                <motion.div
                  initial={{ opacity: 0, height: 0, y: -8 }}
                  animate={{ opacity: 1, height: "auto", y: 0 }}
                  exit={{ opacity: 0, height: 0, y: -8 }}
                  className="mb-6 p-3 rounded-xl bg-red-50/90 border border-red-200 text-red-700 text-xs flex items-center gap-2 overflow-hidden text-left"
                >
                  <div className="w-1.5 h-1.5 rounded-full bg-red-500 shrink-0" />
                  <p className="leading-relaxed font-medium">{errorMessage}</p>
                </motion.div>
              )}
            </AnimatePresence>

            <form onSubmit={handleLogin} className="space-y-4">
              {/* Server-Verified Role Portal Selector */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-semibold text-[#082827]">
                    Select Access Portal
                  </label>
                  <span className="text-[10px] font-mono text-[#5A7470] uppercase tracking-wider">
                    Verified by Server
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {ROLE_ORDER.filter((roleKey) => roleKey !== "ADMIN").map((roleKey) => {
                    const meta = ROLE_METADATA[roleKey];
                    const isSelected = selectedPortal === roleKey;
                    const PortalIcon =
                      roleKey === "CLINICIAN"
                        ? Stethoscope
                        : roleKey === "LAB_TECH"
                        ? FlaskConical
                        : HeartPulse;
                    return (
                      <button
                        key={roleKey}
                        type="button"
                        onClick={() => {
                          setSelectedPortal(roleKey);
                          setErrorMessage("");
                        }}
                        className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                          isSelected
                            ? meta.activeCardClass
                            : "border-[#DFEBE8] bg-[#F7FAF9] text-[#3E5955] hover:bg-white hover:text-[#082827]"
                        }`}
                      >
                        <div className="flex items-center gap-1.5">
                          <PortalIcon size={14} className="shrink-0" />
                          <span className="text-[11px] font-bold leading-tight truncate">{meta.label}</span>
                        </div>
                        <span className="block text-[10px] font-mono mt-0.5 truncate">
                          {meta.dashboardPath}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="p-2.5 rounded-xl bg-[#F7FAF9] border border-[#DFEBE8] text-[11px] text-[#5A7470] space-y-1">
                  <div className="font-semibold text-[#082827]">
                    {ROLE_METADATA[selectedPortal].label}:{" "}
                    <span className="font-normal text-[#5A7470]">
                      {ROLE_METADATA[selectedPortal].tagline}
                    </span>
                  </div>
                  <div className="text-[10px] text-emerald-700">
                    Allowed: {ROLE_METADATA[selectedPortal].allowedSummary}
                  </div>
                  <div className="text-[10px] text-amber-800">
                    Blocked: {ROLE_METADATA[selectedPortal].restrictedSummary}
                  </div>
                </div>
              </div>

              {/* Email */}
              <div className="space-y-1.5">
                <label htmlFor="login-email" className="block text-xs font-semibold text-[#082827]">
                  Email Address
                </label>
                <input
                  id="login-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Enter your email"
                  className="w-full h-12 px-4 rounded-xl bg-[#F7FAF9] border border-[#DFEBE8] text-sm text-[#082827] placeholder:text-muted-foreground/50 focus:outline-none focus:border-primary focus:bg-white transition-all shadow-2xs font-sans"
                  required
                />
              </div>

              {/* Password */}
              <div className="space-y-1.5">
                <label htmlFor="login-password" className="block text-xs font-semibold text-[#082827]">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="login-password"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    maxLength={72}
                    placeholder="Enter your password"
                    className="w-full h-12 pl-4 pr-11 rounded-xl bg-[#F7FAF9] border border-[#DFEBE8] text-sm text-[#082827] placeholder:text-muted-foreground/50 focus:outline-none focus:border-primary focus:bg-white transition-all shadow-2xs font-sans"
                    required
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-[#082827] cursor-pointer"
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              {/* Remember & Forgot */}
              <div className="flex items-center justify-between pt-1 text-xs">
                <div 
                  onClick={() => setRememberMe(!rememberMe)}
                  className="flex items-center gap-2.5 cursor-pointer select-none"
                >
                  <div className={`w-9 h-5 flex items-center rounded-full p-0.5 transition-colors duration-300 ${
                    rememberMe ? "bg-primary" : "bg-hairline"
                  }`}>
                    <motion.div 
                      layout
                      transition={{ type: "spring", stiffness: 500, damping: 30 }}
                      className={`w-4 h-4 rounded-full bg-white shadow-xs ${
                        rememberMe ? "ml-auto" : "mr-auto"
                      }`} 
                    />
                  </div>
                  <span className="text-[#5A7470] font-medium">Remember me</span>
                </div>

                <Link
                  href="/forgot-password"
                  className="font-semibold text-primary hover:underline transition-colors"
                >
                  Forgot Password?
                </Link>
              </div>

              {/* Primary Sign In Button */}
              <motion.button
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                type="submit"
                disabled={isAnyLoading}
                className="w-full h-12 mt-2 rounded-xl bg-primary hover:bg-primary/90 text-white font-semibold text-sm transition-all flex items-center justify-center gap-2 shadow-xs disabled:opacity-50 cursor-pointer"
              >
                {isLoading ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    <span>{waitElapsed > 3 ? `Connecting to server (${waitElapsed}s)...` : "Signing In..."}</span>
                  </>
                ) : (
                  <span>Sign In to {ROLE_METADATA[selectedPortal].label} Portal</span>
                )}
              </motion.button>

              {/* Divider */}
              <div className="relative my-3 flex items-center justify-center">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-[#DFEBE8]" />
                </div>
                <span className="relative bg-white px-3 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
                  or continue with
                </span>
              </div>

              {/* Google Button (Firebase Auth) */}
              <div className="relative w-full min-h-[48px] flex items-center justify-center">
                <motion.button
                  whileHover={{ scale: 1.01 }}
                  whileTap={{ scale: 0.98 }}
                  type="button"
                  onClick={handleGoogleClick}
                  disabled={isAnyLoading}
                  className="w-full h-12 rounded-xl border border-[#DFEBE8] bg-[#F7FAF9] hover:bg-[#F2F7F6] text-[#082827] font-semibold text-sm transition-all flex items-center justify-center gap-3 shadow-2xs cursor-pointer disabled:opacity-50"
                >
                  {isGoogleLoading ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      <span>Connecting with Google...</span>
                    </>
                  ) : (
                    <>
                      <GoogleIcon className="h-4 w-4 shrink-0" />
                      <span>Sign in with Google</span>
                    </>
                  )}
                </motion.button>
              </div>
            </form>
          </div>

          {/* Google Authentication in-flight overlay */}
          <AnimatePresence>
            {isGoogleLoading && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="absolute inset-0 bg-white/95 backdrop-blur-xs z-50 flex flex-col items-center justify-center p-6 text-center rounded-[2.5rem]"
              >
                <Loader2 size={36} className="animate-spin text-primary mb-3" />
                <h3 className="font-sans text-lg font-bold text-[#082827]">Signing in...</h3>
                <p className="text-xs text-[#5A7470] mt-1">Verifying Google identity & establishing secure tokens...</p>
                {waitElapsed > 2 && (
                  <div className="mt-3 flex flex-col items-center gap-2 max-w-xs w-full">
                    <p className="text-[11px] text-amber-700 bg-amber-50/90 px-3 py-1.5 rounded-lg border border-amber-200/80 w-full animate-pulse">
                      {isOnline ? "Server connected! Verifying session credentials..." : `Server warming up (${waitElapsed}s). Verifying authentication...`}
                    </p>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setIsGoogleLoading(false);
                    setErrorMessage("Google sign-in was cancelled.");
                  }}
                  className="mt-4 px-4 py-2 rounded-xl border border-[#DFEBE8] bg-[#F7FAF9] hover:bg-[#F2F7F6] text-xs font-semibold text-[#5A7470] hover:text-[#082827] transition-all cursor-pointer shadow-2xs hover:scale-105"
                >
                  Cancel & Return to Form
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Bottom Footer Switcher */}
          <div className="text-center text-xs text-[#5A7470] pt-4">
            Don't have an account?{" "}
            <Link href="/register" className="font-semibold text-primary hover:underline">
              Sign Up
            </Link>
          </div>

        </motion.div>

      </motion.div>
    </main>
  );
}
