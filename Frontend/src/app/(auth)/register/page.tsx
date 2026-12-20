"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "motion/react";
import { Eye, EyeOff, Loader2, Check, X, Sparkles } from "lucide-react";
import { AuthService } from "@/services/auth.service";
import { isFirebaseConfigured } from "@/lib/firebase";
import { useBackendStatus } from "@/services/backend-warmer.service";
import { setTokens, setUserData } from "@/lib/api";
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

export default function RegisterPage() {
  useRouter();
  const { isOnline } = useBackendStatus();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [agreeTerms, setAgreeTerms] = useState(true);
  const [requestedRole, setRequestedRole] = useState<"PATIENT" | "CLINICIAN" | "LAB_TECH">("PATIENT");
  const [professionalLicense, setProfessionalLicense] = useState("");
  const [department, setDepartment] = useState("");
  const [pendingApprovalMsg, setPendingApprovalMsg] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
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

  // Strength Criteria Calculation
  const hasMinLength = password.length >= 8;
  const hasUppercase = /[A-Z]/.test(password);
  const hasNumber = /[0-9]/.test(password);
  const hasSpecial = /[^A-Za-z0-9]/.test(password);

  const criteria = [
    { label: "8+ Characters", met: hasMinLength },
    { label: "Uppercase (A-Z)", met: hasUppercase },
    { label: "Number (0-9)", met: hasNumber },
    { label: "Symbol (@#$)", met: hasSpecial },
  ];

  const strengthScore = criteria.filter((c) => c.met).length;

  const getStrengthMeta = () => {
    switch (strengthScore) {
      case 1:
        return { label: "Basic", color: "bg-red-500", text: "text-red-700", border: "border-red-200", badgeBg: "bg-red-50/80" };
      case 2:
        return { label: "Moderate", color: "bg-amber-500", text: "text-amber-700", border: "border-amber-200", badgeBg: "bg-amber-50/80" };
      case 3:
        return { label: "Robust", color: "bg-teal-500", text: "text-teal-700", border: "border-teal-200", badgeBg: "bg-teal-50/80" };
      case 4:
        return { label: "Excellent", color: "bg-quantum", text: "text-quantum", border: "border-quantum/30", badgeBg: "bg-quantum/10" };
      default:
        return { label: "Required", color: "bg-[#082827]/10", text: "text-muted-foreground", border: "border-[#DFEBE8]", badgeBg: "bg-[#F2F7F6]" };
    }
  };

  const strengthMeta = getStrengthMeta();

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage("");

    if (!fullName.trim() || !email.trim() || !password) {
      setErrorMessage("Please complete all required fields.");
      return;
    }

    if (password.length > 72) {
      setErrorMessage("Password cannot be longer than 72 characters.");
      return;
    }

    if (password !== confirmPassword) {
      setErrorMessage("Passwords do not match.");
      return;
    }

    if (!agreeTerms) {
      setErrorMessage("Please accept the Terms of Service to continue.");
      return;
    }

    setIsLoading(true);

    try {
      const authResponse = isFirebaseConfigured()
        ? await AuthService.firebaseRegister({
            fullName: fullName.trim(),
            email: email.trim(),
            password,
            requestedRole,
            professionalLicense: professionalLicense.trim() || undefined,
            department: department.trim() || undefined,
          })
        : await AuthService.register({
            email: email.trim(),
            username: fullName.trim(),
            fullName: fullName.trim(),
            password,
            requestedRole,
            professionalLicense: professionalLicense.trim() || undefined,
            department: department.trim() || undefined,
          });

      if (authResponse.pendingApproval) {
        setPendingApprovalMsg(
          authResponse.message ||
            "Your Doctor / Lab Technician registration has been submitted and is awaiting Administrator approval."
        );
        setIsLoading(false);
        return;
      }

      const displayName = fullName.trim() || authResponse?.user?.fullName || authResponse?.user?.username || "Doctor";

      if (typeof window !== "undefined") {
        localStorage.setItem("quresight_user_email", authResponse.user.email);
        localStorage.setItem("quresight_user_name", displayName);
        localStorage.setItem("quresight_is_new_registration", "true");
        if (authResponse.user.profileImageUrl) {
          localStorage.setItem("quresight_user_avatar", authResponse.user.profileImageUrl);
        }
      }

      window.location.href = `/welcome?name=${encodeURIComponent(displayName)}`;
    } catch (err) {
      const raw = err instanceof Error ? err.message : "Unable to create account.";
      const cleanMessage = raw.includes("not defined") || raw.includes("ReferenceError")
        ? "Something went wrong while setting up your workspace. Please try again."
        : raw;
      setErrorMessage(cleanMessage);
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

  const completeFirebaseRegistration = useCallback((authResponse: Awaited<ReturnType<typeof AuthService.exchangeFirebaseToken>>, fallbackName = "Doctor") => {
    if (authResponse.pendingApproval) {
      setErrorMessage("");
      setPendingApprovalMsg(
        authResponse.message ||
          "Your account presently has no Doctor / Lab Technician permissions. An administrator must approve your account before you can open the portal."
      );
      setIsGoogleLoading(false);
      return;
    }
    const rawName = authResponse?.user?.fullName || authResponse?.user?.username || fallbackName;
    const displayName = rawName.replace(/_/g, " ").trim() || "Doctor";

    if (typeof window !== "undefined") {
      localStorage.setItem("quresight_user_email", authResponse.user.email);
      localStorage.setItem("quresight_user_name", displayName);
      localStorage.setItem("quresight_is_new_registration", "true");
      if (authResponse.user.profileImageUrl) {
        localStorage.setItem("quresight_user_avatar", authResponse.user.profileImageUrl);
      }
    }

    window.location.href = `/welcome?name=${encodeURIComponent(displayName)}`;
  }, []);

  const handleGoogleClick = async () => {
    setErrorMessage("");
    if (!isFirebaseConfigured()) {
      setErrorMessage("Firebase Authentication is not configured yet. Please add NEXT_PUBLIC_FIREBASE_* environment variables.");
      return;
    }

    setIsGoogleLoading(true);
    try {
      const result = await AuthService.firebaseGoogleLogin(undefined, {
        requestedRole,
        professionalLicense: professionalLicense.trim() || undefined,
        department: department.trim() || undefined,
      });
      if (result.redirecting || !result.authResponse) {
        return;
      }
      setDecodedGoogleProfile({
        email: result.firebaseUser.email,
        name: result.firebaseUser.displayName,
        avatar: result.firebaseUser.photoURL,
      });
      completeFirebaseRegistration(result.authResponse, result.firebaseUser.displayName);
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
        completeFirebaseRegistration(result.authResponse, result.firebaseUser.displayName);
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
  }, [completeFirebaseRegistration]);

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

      {/* Luxury Split Card with Opposite Layout (Form on Left, Image on Right) */}
      <motion.div 
        initial={{ opacity: 0, scale: 0.97, y: 15 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.6, ease: easeOut }}
        className="w-full max-w-6xl min-h-[740px] bg-white rounded-[2.5rem] border border-[#DFEBE8] shadow-[0_24px_60px_-30px_rgba(0,103,102,0.12)] overflow-hidden grid grid-cols-1 lg:grid-cols-12"
      >
        {/* LEFT COLUMN: Clean Cream Sign Up Form */}
        <motion.div 
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.7, delay: 0.15, ease: easeOut }}
          className="lg:col-span-6 p-8 sm:p-12 md:p-14 flex flex-col justify-between bg-white relative"
        >
          
          {/* Top Header Row with Logo & Pill Switcher */}
          <div className="flex items-center justify-between pb-2">
            <BrandLogo />

            {/* Pill Switcher */}
            <div className="flex items-center p-1 bg-[#F2F7F6] rounded-full border border-[#DFEBE8] text-xs font-medium">
              <Link 
                href="/login" 
                className="relative px-3.5 py-1.5 text-[#5A7470] hover:text-[#082827] transition-colors rounded-full font-medium"
              >
                Sign In
              </Link>
              <div className="relative px-3.5 py-1.5 text-white rounded-full">
                <motion.div
                  layoutId="auth-tab-pill"
                  className="absolute inset-0 bg-primary rounded-full shadow-xs"
                  transition={{ type: "spring", stiffness: 380, damping: 30 }}
                />
                <span className="relative z-10 font-semibold text-white">Sign Up</span>
              </div>
            </div>
          </div>

          {/* Form Content Area with Smooth Fade */}
          <div className="my-auto max-w-md w-full mx-auto py-3">
            <motion.div 
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.2 }}
              className="text-center mb-5"
            >
              <h2 className="font-sans text-3xl sm:text-4xl font-bold text-[#082827] tracking-tight mb-1">
                Create Account
              </h2>
              <p className="text-[#5A7470] text-xs sm:text-sm font-normal">
                Register clinical credentials to access screening suites
              </p>
              <BackendStandbyBanner />
            </motion.div>

            {/* Pending Approval Message */}
            {pendingApprovalMsg && (
              <div className="mb-4 p-4 rounded-2xl bg-amber-50/90 border border-amber-200 text-amber-900 text-xs space-y-2 text-left">
                <div className="font-bold text-sm text-amber-950">Registration Pending Admin Approval</div>
                <p className="leading-relaxed">{pendingApprovalMsg}</p>
                <p className="text-[11px] text-amber-800">
                  Once an administrator reviews and approves your credentials in the Admin Portal, you can sign in on the Login page.
                </p>
                <Link
                  href="/login"
                  className="inline-flex items-center gap-1.5 font-semibold text-[#006766] hover:underline pt-1"
                >
                  Return to Sign In →
                </Link>
              </div>
            )}

            {/* Error Message */}
            <AnimatePresence>
              {errorMessage && (
                <motion.div
                  initial={{ opacity: 0, height: 0, y: -8 }}
                  animate={{ opacity: 1, height: "auto", y: 0 }}
                  exit={{ opacity: 0, height: 0, y: -8 }}
                  className="mb-4 p-3 rounded-xl bg-red-50/90 border border-red-200 text-red-700 text-xs flex items-center gap-2 overflow-hidden text-left"
                >
                  <div className="w-1.5 h-1.5 rounded-full bg-red-500 shrink-0" />
                  <p className="leading-relaxed font-medium">{errorMessage}</p>
                </motion.div>
              )}
            </AnimatePresence>

            <form onSubmit={handleRegister} className="space-y-3">
              {/* Role Request Selector */}
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-[#082827]">
                  Account Type
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { value: "PATIENT" as const, label: "Patient" },
                    { value: "CLINICIAN" as const, label: "Doctor" },
                    { value: "LAB_TECH" as const, label: "Lab Tech" },
                  ].map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setRequestedRole(opt.value)}
                      className={`h-9 rounded-xl border text-xs font-semibold transition-all cursor-pointer ${
                        requestedRole === opt.value
                          ? "border-[#006766] bg-[#006766] text-white shadow-xs"
                          : "border-[#DFEBE8] bg-[#F7FAF9] text-[#5A7470] hover:text-[#082827]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {requestedRole !== "PATIENT" && (
                  <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 mt-1">
                    {requestedRole === "CLINICIAN" ? "Doctor" : "Lab Technician"} registrations require Administrator approval before sign-in and module access.
                  </p>
                )}
              </div>

              {requestedRole !== "PATIENT" && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-[#082827]">
                      License / Credential ID
                    </label>
                    <input
                      type="text"
                      value={professionalLicense}
                      onChange={(e) => setProfessionalLicense(e.target.value)}
                      placeholder={requestedRole === "CLINICIAN" ? "e.g. MD-48291" : "e.g. MLT-1042"}
                      className="w-full h-10 px-3 rounded-xl bg-[#F7FAF9] border border-[#DFEBE8] text-xs text-[#082827] focus:outline-none focus:border-primary focus:bg-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-[#082827]">
                      Department / Lab
                    </label>
                    <input
                      type="text"
                      value={department}
                      onChange={(e) => setDepartment(e.target.value)}
                      placeholder={requestedRole === "CLINICIAN" ? "e.g. Cardiology" : "e.g. Hematology Lab"}
                      className="w-full h-10 px-3 rounded-xl bg-[#F7FAF9] border border-[#DFEBE8] text-xs text-[#082827] focus:outline-none focus:border-primary focus:bg-white"
                    />
                  </div>
                </div>
              )}

              {/* Full Name */}
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-[#082827]">
                  Full Name
                </label>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Enter your full name"
                  className="w-full h-11 px-4 rounded-xl bg-[#F7FAF9] border border-[#DFEBE8] text-sm text-[#082827] placeholder:text-muted-foreground/50 focus:outline-none focus:border-primary focus:bg-white transition-all shadow-2xs font-sans"
                  required
                />
              </div>

              {/* Email */}
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-[#082827]">
                  Email Address
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Enter your email"
                  className="w-full h-11 px-4 rounded-xl bg-[#F7FAF9] border border-[#DFEBE8] text-sm text-[#082827] placeholder:text-muted-foreground/50 focus:outline-none focus:border-primary focus:bg-white transition-all shadow-2xs font-sans"
                  required
                />
              </div>

              {/* Password & Segmented Strength Bar */}
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-semibold text-[#082827]">
                    Password
                  </label>
                  {password.length > 0 && (
                    <div className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${strengthMeta.badgeBg} ${strengthMeta.border} ${strengthMeta.text}`}>
                      <span className={`w-1.5 h-1.5 rounded-full ${strengthMeta.color}`} />
                      <span>{strengthMeta.label}</span>
                    </div>
                  )}
                </div>

                <div className="relative">
                  <input
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    maxLength={72}
                    placeholder="Enter your password"
                    className="w-full h-11 pl-4 pr-11 rounded-xl bg-[#F7FAF9] border border-[#DFEBE8] text-sm text-[#082827] placeholder:text-muted-foreground/50 focus:outline-none focus:border-primary focus:bg-white transition-all shadow-2xs font-sans"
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

                {/* 4-Segment Strength Bar */}
                {password.length > 0 && (
                  <div className="pt-1 space-y-1.5">
                    <div className="grid grid-cols-4 gap-1.5">
                      {[1, 2, 3, 4].map((step) => (
                        <div key={step} className="h-1.5 rounded-full bg-hairline overflow-hidden">
                          <div
                            className={`h-full transition-all duration-300 ${
                              step <= strengthScore
                                ? strengthScore === 4
                                  ? "bg-primary w-full"
                                  : strengthScore === 3
                                  ? "bg-teal-600 w-full"
                                  : strengthScore === 2
                                  ? "bg-amber-500 w-full"
                                  : "bg-red-400 w-full"
                                : "w-0"
                            }`}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Confirm Password */}
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-[#082827]">
                  Confirm Password
                </label>
                <div className="relative">
                  <input
                    type={showConfirmPassword ? "text" : "password"}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    maxLength={72}
                    placeholder="Confirm your password"
                    className="w-full h-11 pl-4 pr-11 rounded-xl bg-[#F7FAF9] border border-[#DFEBE8] text-sm text-[#082827] placeholder:text-muted-foreground/50 focus:outline-none focus:border-primary focus:bg-white transition-all shadow-2xs font-sans"
                    required
                  />
                  <button
                    type="button"
                    aria-label={showConfirmPassword ? "Hide confirm password" : "Show confirm password"}
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className="absolute right-3.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-[#082827] cursor-pointer"
                  >
                    {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              {/* Terms Switch */}
              <div 
                onClick={() => setAgreeTerms(!agreeTerms)}
                className="flex items-center justify-between p-2 rounded-xl bg-[#F2F7F6] border border-[#DFEBE8] cursor-pointer select-none"
              >
                <span className="text-[11px] text-[#5A7470] pr-2 font-medium">
                  I agree to the <span className="font-semibold text-primary underline">Terms</span> & <span className="font-semibold text-primary underline">Privacy Policy</span>
                </span>
                <div className={`w-8 h-4.5 flex items-center rounded-full p-0.5 transition-colors shrink-0 ${
                  agreeTerms ? "bg-primary" : "bg-hairline"
                }`}>
                  <motion.div 
                    layout
                    transition={{ type: "spring", stiffness: 500, damping: 30 }}
                    className={`w-3.5 h-3.5 rounded-full bg-white shadow-xs ${agreeTerms ? "ml-auto" : "mr-auto"}`}
                  />
                </div>
              </div>

              {/* Primary Create Account Button */}
              <motion.button
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                type="submit"
                disabled={isLoading || isGoogleLoading}
                className="w-full h-11 rounded-xl bg-primary hover:bg-primary/90 text-white font-semibold text-sm transition-all flex items-center justify-center gap-2 shadow-xs disabled:opacity-50 cursor-pointer"
              >
                {isLoading ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    <span>{waitElapsed > 3 ? `Connecting to server (${waitElapsed}s)...` : "Creating Account..."}</span>
                  </>
                ) : (
                  <span>Create Account</span>
                )}
              </motion.button>

              {/* Divider */}
              <div className="relative my-2 flex items-center justify-center">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-[#DFEBE8]" />
                </div>
                <span className="relative bg-white px-2.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
                  or continue with
                </span>
              </div>

              {/* Google Button (Firebase Auth) */}
              <div className="relative w-full min-h-[44px] flex items-center justify-center">
                <motion.button
                  whileHover={{ scale: 1.01 }}
                  whileTap={{ scale: 0.98 }}
                  type="button"
                  onClick={handleGoogleClick}
                  disabled={isLoading || isGoogleLoading}
                  className="w-full h-11 rounded-xl border border-[#DFEBE8] bg-[#F7FAF9] hover:bg-[#F2F7F6] text-[#082827] font-semibold text-sm transition-all flex items-center justify-center gap-3 shadow-2xs cursor-pointer disabled:opacity-50"
                >
                  {isGoogleLoading ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      <span>Connecting with Google...</span>
                    </>
                  ) : (
                    <>
                      <GoogleIcon className="h-4 w-4 shrink-0" />
                      <span>Sign up with Google</span>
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
                <h3 className="font-sans text-lg font-bold text-[#082827]">Creating your account...</h3>
                <p className="text-xs text-[#5A7470] mt-1">Verifying Google identity & establishing workspace credentials...</p>
                {waitElapsed > 2 && (
                  <div className="mt-3 flex flex-col items-center gap-2 max-w-xs w-full">
                    <p className="text-[11px] text-amber-700 bg-amber-50/90 px-3 py-1.5 rounded-lg border border-amber-200/80 w-full animate-pulse">
                      {isOnline ? "Server connected! Verifying session credentials..." : `Server warming up (${waitElapsed}s). Verifying registration...`}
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
          <div className="text-center text-xs text-[#5A7470] pt-2">
            Already have an account?{" "}
            <Link href="/login" className="font-semibold text-primary hover:underline">
              Sign In
            </Link>
          </div>

        </motion.div>

        {/* RIGHT COLUMN: Dribbble MedTech Presentation Card */}
        <motion.div 
          initial={{ opacity: 0, x: 25 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.7, delay: 0.1, ease: easeOut }}
          className="hidden lg:flex lg:col-span-6 relative bg-gradient-to-br from-[#006766] via-[#084E4D] to-[#033433] p-10 flex-col justify-between overflow-hidden rounded-[2.2rem] m-3 shadow-lg text-white"
        >
          {/* Diagnostic Pulse Background Ornaments */}
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-96 h-96 rounded-full bg-quantum/15 blur-3xl pointer-events-none" />
          <div className="absolute -bottom-10 -left-10 w-72 h-72 rounded-full bg-white/5 blur-2xl pointer-events-none" />

          {/* Top Label */}
          <div className="relative z-10">
            <div className="flex items-center gap-3">
              <span className="text-[10px] font-mono tracking-[0.25em] uppercase font-bold text-white/90 px-3 py-1 rounded-full bg-white/10 border border-white/20 backdrop-blur-xs">
                CLINICAL PLATFORM
              </span>
              <div className="h-[1px] w-12 bg-white/20" />
            </div>
          </div>

          {/* Bottom Content Area */}
          <div className="relative z-10 space-y-4 my-auto py-6">
            <h1 className="font-sans text-3xl sm:text-4xl font-bold tracking-tight text-white leading-[1.15]">
              High-Precision <br />
              Screening Technology
            </h1>
            <p className="text-white/80 text-sm font-normal leading-relaxed max-w-md">
              Combining multi-modal physiological acoustic data and biomarkers with validated consensus pipelines.
            </p>

            {/* Dribbble stats pills */}
            <div className="grid grid-cols-2 gap-3 pt-4">
              <div className="p-4 rounded-2xl bg-white/10 border border-white/15 backdrop-blur-md space-y-1">
                <span className="font-sans text-3xl font-extrabold text-white tracking-tight">100%</span>
                <p className="text-xs text-white/80 leading-snug">auditable explainability for every patient case.</p>
              </div>
              <div className="p-4 rounded-2xl bg-white/10 border border-white/15 backdrop-blur-md space-y-1">
                <span className="font-sans text-3xl font-extrabold text-white tracking-tight">&lt; 3s</span>
                <p className="text-xs text-white/80 leading-snug">rapid point-of-care screening inference.</p>
              </div>
            </div>
          </div>

          {/* Bottom Accreditation */}
          <div className="relative z-10 pt-4 border-t border-white/15 flex items-center justify-between text-xs text-white/80 font-mono">
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span>Diagnostic Core Online</span>
            </div>
            <span className="text-white/60">Peer-Reviewed Models</span>
          </div>
        </motion.div>

      </motion.div>
    </main>
  );
}
