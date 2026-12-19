"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { motion, AnimatePresence } from "motion/react";
import {
  LayoutDashboard,
  Stethoscope,
  History,
  Activity,
  Cpu,
  Zap,
  LogOut,
  ChevronRight,
  Menu,
  X,
  User,
  Bell,
  Camera,
  Check,
  CheckCircle2,
  Sparkles,
  HelpCircle,
  Settings,
  TrendingUp,
  Lock,
  Compass,
  Database,
  Gauge,
  Archive,
  ShieldCheck,
  FlaskConical,
  HeartPulse,
} from "lucide-react";
import BrandLogo from "@/components/common/BrandLogo";
import { AuthService } from "@/services/auth.service";
import { ROLE_METADATA, normalizeUserRole, type UserRole } from "@/lib/roleRouting";
import { NotificationService, type NotificationItem } from "@/services/notification.service";
import { useQuantumBackend } from "@/hooks/useQuantumBackend";
import QuantumChatbot from "@/components/chat/QuantumChatbot";
import WelcomeModal from "@/components/common/WelcomeModal";
import OnboardingTour, { replayOnboarding } from "@/components/common/OnboardingTour";
import ToastContainer, { showToast } from "@/components/common/ToastNotification";
import LanguageSwitcher from "@/components/common/LanguageSwitcher";
import { useLanguage } from "@/context/LanguageContext";

interface AppLayoutProps {
  children: React.ReactNode;
}

interface NavSection {
  title: string;
  roles?: UserRole[];
  items: {
    label: string;
    href: string;
    icon: any;
    description: string;
    roles?: UserRole[];
  }[];
}

const NAV_SECTIONS: NavSection[] = [
  {
    title: "Governance & Audit",
    roles: ["ADMIN"],
    items: [
      {
        label: "Admin & Audit Console",
        href: "/admin",
        icon: ShieldCheck,
        description: "Server-enforced role management, assignments & append-only audit log",
        roles: ["ADMIN"],
      },
    ],
  },
  {
    title: "Patient Portal",
    roles: ["PATIENT"],
    items: [
      {
        label: "My Health Reports",
        href: "/patient",
        icon: HeartPulse,
        description: "Read-only view of your linked screening results & downloadable reports",
        roles: ["PATIENT"],
      },
    ],
  },
  {
    title: "Lab Operations",
    roles: ["LAB_TECH"],
    items: [
      {
        label: "Lab & ECG Intake",
        href: "/lab",
        icon: FlaskConical,
        description: "CSV lab dataset upload, validation & sample intake console",
        roles: ["LAB_TECH"],
      },
      {
        label: "ECG Signal Studio",
        href: "/predict/heart-disease",
        icon: Activity,
        description: "Upload ECG scans or 1D traces for intake verification",
        roles: ["LAB_TECH"],
      },
    ],
  },
  {
    title: "Clinical Core",
    roles: ["CLINICIAN"],
    items: [
      {
        label: "Doctor Dashboard",
        href: "/doctor",
        icon: Stethoscope,
        description: "Role-scoped clinical overview, assigned cases & quick suite launch",
        roles: ["CLINICIAN"],
      },
      {
        label: "Clinical Workstation",
        href: "/home",
        icon: LayoutDashboard,
        description: "Specialty terminal launcher & triage overview",
        roles: ["CLINICIAN"],
      },
      {
        label: "Patient Intake Hub",
        href: "/predict",
        icon: Stethoscope,
        description: "Point-of-care patient intake & diagnostic screening",
        roles: ["CLINICIAN"],
      },
      {
        label: "Patient Case History",
        href: "/history",
        icon: History,
        description: "Certified patient records & diagnostic reports",
        roles: ["CLINICIAN"],
      },
    ],
  },
  {
    title: "Intelligence & Compute",
    roles: ["CLINICIAN", "LAB_TECH"],
    items: [
      {
        label: "Model Benchmarks",
        href: "/benchmarks",
        icon: Gauge,
        description: "Cross-validated runs & hardware execution telemetry",
        roles: ["CLINICIAN", "LAB_TECH"],
      },
      {
        label: "Performance Tracking",
        href: "/analysis",
        icon: Activity,
        description: "Live model accuracy & clinical concordance metrics",
        roles: ["CLINICIAN"],
      },
      {
        label: "Dataset Explorer",
        href: "/observatory",
        icon: Database,
        description: "Clinical cohorts, distributions & biomarker panel",
        roles: ["CLINICIAN"],
      },
      {
        label: "Compute & Hardware",
        href: "/hardware",
        icon: Cpu,
        description: "Quantum processor status & simulator backends",
        roles: ["CLINICIAN"],
      },
    ],
  },
];

export default function AppLayout({ children }: AppLayoutProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { tKey } = useLanguage();

  // Sidebar toggle state (persisted across refreshes)
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [showAlephCard, setShowAlephCard] = useState(false);

  // Distinct open vs close transitions
  const sidebarTransition = sidebarOpen
    ? {
      type: "spring" as const,
      stiffness: 280,
      damping: 26,
      mass: 0.8,
    } // OPEN ANIMATION: Smooth, elastic spring expansion
    : {
      duration: 0.2,
      ease: [0.4, 0, 0.2, 1] as const,
    }; // CLOSE ANIMATION: Crisp, rapid cubic-bezier collapse

  const toggleSidebar = () => {
    setSidebarOpen((prev) => {
      const next = !prev;
      if (typeof window !== "undefined") {
        localStorage.setItem("quresight_sidebar_open", String(next));
      }
      return next;
    });
  };

  // User state & session verification (100% Real Live Auth)
  const [userName, setUserName] = useState<string>("");
  const [userEmail, setUserEmail] = useState<string>("");
  const [userRole, setUserRole] = useState<UserRole>("CLINICIAN");
  const [userAvatar, setUserAvatar] = useState<string | null>(null);
  const [isAuthChecking, setIsAuthChecking] = useState<boolean>(true);

  // Hardware Selector with Global Synchronization
  const { backend: quantumBackend, setBackend: handleBackendChange } = useQuantumBackend();

  // Notifications and Account Modals
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  // File upload input ref
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastActiveRef = useRef<number>(Date.now());

  // Bootstrap session and setup sliding activity keep-alive
  useEffect(() => {
    let isMounted = true;

    // Check cached user synchronously to immediately display real logged-in name
    const cachedUser = AuthService.getCachedUser();
    if (cachedUser) {
      setUserName(cachedUser.fullName || cachedUser.username || "");
      setUserEmail(cachedUser.email || "");
      setUserRole(normalizeUserRole(cachedUser.role));
      if (cachedUser.profileImageUrl) {
        setUserAvatar(cachedUser.profileImageUrl);
      }
      setIsAuthChecking(false);
    }

    async function verifyAndLoadSession() {
      try {
        const user = await AuthService.bootstrapSession();
        if (!isMounted) return;

        if (user) {
          setUserName(user.fullName || user.username || "");
          setUserEmail(user.email || "");
          setUserRole(normalizeUserRole(user.role));
          if (user.profileImageUrl) {
            setUserAvatar(user.profileImageUrl);
          }
          setIsAuthChecking(false);
        } else if (!cachedUser) {
          // If completely unauthenticated, redirect to login
          setIsAuthChecking(false);
          router.replace(`/login?redirect=${encodeURIComponent(pathname)}`);
        }
      } catch (err) {
        if (!isMounted) return;
        if (!cachedUser) {
          setIsAuthChecking(false);
          router.replace(`/login?redirect=${encodeURIComponent(pathname)}`);
        }
      }
    }

    verifyAndLoadSession();

    if (typeof window !== "undefined") {
      const storedSidebar = localStorage.getItem("quresight_sidebar_open");
      if (storedSidebar !== null) {
        setSidebarOpen(storedSidebar === "true");
      }

      // Fetch real notifications from Supabase
      NotificationService.getNotifications()
        .then((notifs) => {
          setNotifications(notifs || []);
        })
        .catch(() => {});
    }

    // Keep session active with 7-day sliding window on user interaction (throttled to 5 mins)
    const handleUserActivity = () => {
      const now = Date.now();
      const FIVE_MINUTES_MS = 5 * 60 * 1000;
      if (now - lastActiveRef.current > FIVE_MINUTES_MS) {
        lastActiveRef.current = now;
        AuthService.getCurrentUser().catch(() => { });
      }
    };

    window.addEventListener("click", handleUserActivity, { passive: true });
    window.addEventListener("keydown", handleUserActivity, { passive: true });

    return () => {
      isMounted = false;
      window.removeEventListener("click", handleUserActivity);
      window.removeEventListener("keydown", handleUserActivity);
    };
  }, [pathname, router]);

  const handleLogout = async () => {
    await AuthService.logout();
    router.push("/login");
  };

  // Image Upload Handler
  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        const base64 = reader.result as string;
        setUserAvatar(base64);
        if (typeof window !== "undefined") {
          localStorage.setItem("quresight_user_avatar", base64);
        }
      };
      reader.readAsDataURL(file);
    }
  };

  const markAllNotificationsAsRead = async () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    await NotificationService.markAllAsRead();
  };

  const handleToggleNotifications = async () => {
    const nextState = !notificationsOpen;
    setNotificationsOpen(nextState);
    setAccountModalOpen(false);
    if (nextState) {
      try {
        const fresh = await NotificationService.getNotifications();
        if (fresh && fresh.length > 0) {
          setNotifications(fresh);
        }
      } catch {}
    }
  };

  const unreadCount = notifications.filter((n) => !n.read).length;

  return (
    <div className="min-h-screen w-full bg-[#F2F7F6] text-[#082827] font-sans selection:bg-[#006766] selection:text-white flex flex-col">
      {/* Skip Link for Keyboard / Screen-Reader Accessibility */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[100000] focus:px-4 focus:py-2 focus:rounded-xl focus:bg-[#006766] focus:text-white focus:text-xs focus:font-semibold focus:shadow-lg"
      >
        {tKey("nav.skipToMain")}
      </a>
      {/* Hidden File Input for Avatar Upload */}
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleImageUpload}
        accept="image/*"
        className="hidden"
      />

      {/* ========================================================================= */}
      {/* FIXED TOP HEADER */}
      {/* ========================================================================= */}
      <header className="fixed top-0 left-0 right-0 h-14 z-50 bg-white/90 backdrop-blur-md border-b border-[#DFEBE8] px-3 sm:px-6 lg:px-8">
        {/* --------------------------------------------------------------------- */}
        {/* DESKTOP HEADER (MD AND ABOVE - 100% UNTOUCHED PC EXPERIENCE) */}
        {/* --------------------------------------------------------------------- */}
        <div className="hidden md:flex items-center justify-between w-full h-full">
          {/* Left: 3-Line Toggle + Brand */}
          <div className="flex items-center gap-3">
            {/* 3-Line Hamburger Button */}
            <motion.button
              whileTap={{ scale: 0.92 }}
              type="button"
              onClick={toggleSidebar}
              aria-label="Toggle navigation sidebar"
              title="Toggle Sidebar Menu"
              className="w-8 h-8 rounded-xl bg-white hover:bg-slate-50 border border-[#DFEBE8] flex items-center justify-center text-[#5A7470] hover:text-[#082827] cursor-pointer transition-colors shadow-2xs"
            >
              <Menu size={16} />
            </motion.button>

            <Link href="/home" className="cursor-pointer hover:opacity-85 transition-opacity flex items-center gap-3">
              <BrandLogo href={false} />
              <div className="h-4 w-[1px] bg-[#DFEBE8]" />
              <span className="text-xs font-sans tracking-tight text-[#5A7470] font-semibold">
                Clinical Intelligence Suite
              </span>
            </Link>
          </div>

          {/* Right: Quantum System Selector + Notification Icon + Account Icon */}
          <div className="flex items-center gap-2 sm:gap-3">
            {/* Quantum Processing System Selector (Active Simulator + Locked Hardware) */}
            <div className="flex items-center p-0.5 bg-[#FAFDFD] rounded-2xl border border-[#DFEBE8] text-xs font-sans shadow-2xs">
              <button
                type="button"
                onClick={() => handleBackendChange("gpu_simulator")}
                className="px-3 py-1.5 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer text-[11px] font-semibold bg-white text-[#006766] shadow-xs border border-[#00B489]/30"
                title="PennyLane Statevector Simulator — Verified & Active"
              >
                <Sparkles size={12} className="text-[#00B489]" />
                <span>Quantum Simulator</span>
                <span className="text-[9px] font-mono px-1.5 py-0.5 rounded-full bg-[#E6F7F4] text-[#006766] border border-[#00B489]/30 font-bold">
                  Active
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  showToast({
                    title: "Hardware QPU Access Locked",
                    message: "IBM Quantum QPU hardware execution is locked. Live QPU runtime requires authenticated IBM Quantum API credentials in Settings. Defaulting to Quantum Simulator.",
                    type: "warning",
                  });
                }}
                className="px-2.5 py-1.5 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer text-[#5A7470] hover:text-[#082827] opacity-80 hover:opacity-100"
                title="IBM Quantum (QPU) — Hardware Locked (API Token Required)"
              >
                <Cpu size={12} className="text-amber-500" />
                <span className="hidden sm:inline">IBM Quantum (QPU)</span>
                <span className="sm:hidden">IBM QPU</span>
                <span className="text-[9px] font-mono px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-300 font-semibold flex items-center gap-0.5">
                  <Lock size={8} />
                  Locked
                </span>
              </button>
            </div>

            {/* Global Language Switcher (English · Telugu · Hindi) */}
            <LanguageSwitcher variant="header" />

            {/* Replay Onboarding Guide Button */}
            <button
              type="button"
              onClick={replayOnboarding}
              data-testid="header-replay-onboarding-btn"
              aria-label={tKey("nav.replayTour")}
              title={tKey("nav.replayTour")}
              className="h-8 px-2.5 rounded-xl bg-white hover:bg-[#E6F7F4] border border-[#CBE0DC] flex items-center gap-1 text-[#006766] text-xs font-semibold cursor-pointer transition-colors shadow-2xs focus-visible:outline-2 focus-visible:outline-[#006766]"
            >
              <HelpCircle size={14} aria-hidden={true} />
              <span className="hidden xl:inline">{tKey("nav.guide")}</span>
            </button>

            {/* Notification Icon (Left of Account) */}
            <div className="relative">
              <motion.button
                whileTap={{ scale: 0.95 }}
                type="button"
                onClick={handleToggleNotifications}
                aria-label="Notifications"
                title="Notifications"
                className="w-8 h-8 rounded-full bg-white hover:bg-slate-50 border border-[#DFEBE8] flex items-center justify-center text-[#5A7470] hover:text-[#082827] cursor-pointer transition-colors relative shadow-2xs"
              >
                <Bell size={14} />
                {unreadCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 w-4 h-4 bg-[#006766] text-white rounded-full text-[9px] font-mono flex items-center justify-center font-bold shadow-xs">
                    {unreadCount}
                  </span>
                )}
              </motion.button>

              {/* Notification Dropdown */}
              <AnimatePresence>
                {notificationsOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-40"
                      onClick={() => setNotificationsOpen(false)}
                    />
                    <motion.div
                      initial={{ opacity: 0, y: 8, scale: 0.96 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 8, scale: 0.96 }}
                      transition={{ duration: 0.2 }}
                      className="absolute right-0 top-10 w-80 bg-white rounded-3xl border border-[#DFEBE8] shadow-2xl z-50 p-4 space-y-3"
                    >
                      <div className="flex items-center justify-between border-b border-[#DFEBE8] pb-2.5">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-[#082827]">Notifications</span>
                          {notifications.length > 0 && (
                            <span className="text-[10px] font-mono text-[#5A7470]">({notifications.length})</span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          {unreadCount > 0 ? (
                            <button
                              type="button"
                              onClick={markAllNotificationsAsRead}
                              className="text-[10px] text-[#006766] hover:underline cursor-pointer font-bold"
                            >
                              Mark all read
                            </button>
                          ) : (
                            <span className="text-[9px] font-mono text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                              All Read
                            </span>
                          )}
                          <Link
                            href="/notifications"
                            onClick={() => setNotificationsOpen(false)}
                            className="text-[10px] text-[#5A7470] hover:text-[#082827] hover:underline cursor-pointer font-medium"
                          >
                            View all
                          </Link>
                        </div>
                      </div>

                      <div className="space-y-1.5 max-h-64 overflow-y-auto">
                        {unreadCount === 0 ? (
                          <div className="py-6 text-center text-xs text-[#5A7470] space-y-1">
                            <p className="font-bold text-[#082827]">No unread notifications</p>
                            <p className="text-[10px] text-[#5A7470]">You are all caught up. Patient reports will appear here.</p>
                          </div>
                        ) : (
                          notifications
                            .filter((n) => !n.read)
                            .map((n) => (
                              <Link
                                key={n.id}
                                href={n.actionUrl || "/notifications"}
                                onClick={() => {
                                  NotificationService.markAsRead(n.id);
                                  setNotifications((prev) =>
                                    prev.map((item) => (item.id === n.id ? { ...item, read: true } : item))
                                  );
                                  setNotificationsOpen(false);
                                }}
                                className="block p-2.5 rounded-xl text-xs space-y-0.5 transition-colors cursor-pointer bg-[#E6F7F4] border border-[#00B489]/30 shadow-2xs hover:bg-[#d8f4ee]"
                              >
                                <div className="flex items-center justify-between">
                                  <span className="text-[11px] font-bold text-[#082827] flex items-center gap-1.5">
                                    <span className="w-1.5 h-1.5 rounded-full bg-[#00B489] shrink-0" />
                                    {n.title}
                                  </span>
                                  <span className="text-[9px] text-[#5A7470] font-mono">{n.time}</span>
                                </div>
                                <p className="text-[11px] text-[#5A7470] font-normal leading-snug">{n.message}</p>
                              </Link>
                            ))
                        )}
                      </div>

                      <div className="pt-2 border-t border-[#DFEBE8] text-center">
                        <Link
                          href="/notifications"
                          onClick={() => setNotificationsOpen(false)}
                          className="text-xs font-semibold text-[#006766] hover:text-[#084E4D] hover:underline"
                        >
                          Open Notification Center →
                        </Link>
                      </div>
                    </motion.div>
                  </>
                )}
              </AnimatePresence>
            </div>

            {/* Active Role Portal Badge */}
            <Link
              href={ROLE_METADATA[userRole].dashboardPath}
              title={`Active server-verified role: ${ROLE_METADATA[userRole].label}`}
              className={`hidden sm:inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-mono font-bold whitespace-nowrap ${ROLE_METADATA[userRole].badgeClass}`}
            >
              {ROLE_METADATA[userRole].label}
            </Link>

            {/* Account Icon in Header (Routes to /account) */}
            <Link
              href="/account"
              aria-label="User Account Settings"
              title={`Account Settings: ${userName} (${userRole})`}
              className="w-8 h-8 rounded-full bg-[#006766] text-white border border-[#00B489]/40 flex items-center justify-center cursor-pointer overflow-hidden shadow-xs hover:ring-2 hover:ring-[#00B489]/40 transition-all shrink-0"
            >
              {userAvatar ? (
                <img src={userAvatar} alt={userName} className="w-full h-full object-cover" />
              ) : (
                <span className="font-sans font-bold text-xs">
                  {userName.charAt(0).toUpperCase() || "U"}
                </span>
              )}
            </Link>
          </div>
        </div>

        {/* --------------------------------------------------------------------- */}
        {/* DEDICATED SEPARATE MOBILE HEADER (< MD) */}
        {/* --------------------------------------------------------------------- */}
        <div className="flex md:hidden items-center justify-between w-full h-full">
          {/* Left: Mobile 3-Line Menu + Clean Brand */}
          <div className="flex items-center gap-2">
            <motion.button
              whileTap={{ scale: 0.92 }}
              type="button"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              aria-label="Toggle navigation sidebar"
              title="Toggle Menu"
              className="w-8 h-8 rounded-xl bg-white hover:bg-[#E6F7F4] border border-[#DFEBE8] flex items-center justify-center text-[#5A7470] hover:text-[#006766] cursor-pointer transition-colors shrink-0 shadow-2xs"
            >
              <Menu size={16} />
            </motion.button>

            <Link href="/home" className="flex items-center cursor-pointer">
              <BrandLogo href={false} />
            </Link>
          </div>

          {/* Right: Language Switcher + Guide + Notifications + Account (fits 360px cleanly) */}
          <div className="flex items-center gap-1.5 min-w-0">
            {/* Compact Mobile Language Switcher */}
            <LanguageSwitcher variant="compact" />

            {/* Replay Onboarding Guide Button (Mobile) */}
            <button
              type="button"
              onClick={replayOnboarding}
              data-testid="mobile-replay-onboarding-btn"
              aria-label={tKey("nav.replayTour")}
              title={tKey("nav.replayTour")}
              className="w-8 h-8 rounded-full bg-white hover:bg-[#E6F7F4] border border-[#CBE0DC] flex items-center justify-center text-[#006766] cursor-pointer transition-colors shrink-0 shadow-2xs focus-visible:outline-2 focus-visible:outline-[#006766]"
            >
              <HelpCircle size={14} aria-hidden={true} />
            </button>

            {/* Mobile Notification Bell */}
            <div className="relative">
              <motion.button
                whileTap={{ scale: 0.95 }}
                type="button"
                onClick={handleToggleNotifications}
                aria-label="Notifications"
                title="Notifications"
                className="w-8 h-8 rounded-full bg-white hover:bg-[#E6F7F4] border border-[#DFEBE8] flex items-center justify-center text-[#5A7470] hover:text-[#006766] cursor-pointer transition-colors relative shrink-0 shadow-2xs"
              >
                <Bell size={14} />
                {unreadCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 w-3.5 h-3.5 bg-[#006766] text-white rounded-full text-[8px] font-mono flex items-center justify-center font-bold">
                    {unreadCount}
                  </span>
                )}
              </motion.button>

              {/* Mobile Notifications Dropdown (Responsive width to prevent screen edge overflow) */}
              <AnimatePresence>
                {notificationsOpen && (
                  <>
                    <div
                      className="fixed inset-0 z-40"
                      onClick={() => setNotificationsOpen(false)}
                    />
                    <motion.div
                      initial={{ opacity: 0, y: 8, scale: 0.96 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 8, scale: 0.96 }}
                      transition={{ duration: 0.2 }}
                      className="absolute right-0 top-11 w-72 max-w-[calc(100vw-1.5rem)] bg-white rounded-2xl border border-[#DFEBE8] shadow-xl z-50 p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between border-b border-[#DFEBE8] pb-2">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-sans font-bold text-[#082827]">Notifications</span>
                          {notifications.length > 0 && (
                            <span className="text-[10px] font-mono text-[#5A7470]">({notifications.length})</span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          {unreadCount > 0 ? (
                            <button
                              type="button"
                              onClick={markAllNotificationsAsRead}
                              className="text-[10px] text-[#006766] hover:underline cursor-pointer font-semibold"
                            >
                              Mark all read
                            </button>
                          ) : (
                            <span className="text-[9px] font-mono text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                              All Read
                            </span>
                          )}
                          <Link
                            href="/notifications"
                            onClick={() => setNotificationsOpen(false)}
                            className="text-[10px] text-[#082827] hover:underline cursor-pointer font-medium"
                          >
                            View all
                          </Link>
                        </div>
                      </div>

                      <div className="space-y-1.5 max-h-56 overflow-y-auto">
                        {unreadCount === 0 ? (
                          <div className="py-6 text-center text-xs text-[#5A7470] space-y-1">
                            <p className="font-bold text-[#082827]">No unread notifications</p>
                            <p className="text-[10px] text-[#5A7470]">You are all caught up. Patient reports will appear here.</p>
                          </div>
                        ) : (
                          notifications
                            .filter((n) => !n.read)
                            .map((n) => (
                              <Link
                                key={n.id}
                                href={n.actionUrl || "/notifications"}
                                onClick={() => {
                                  NotificationService.markAsRead(n.id);
                                  setNotifications((prev) =>
                                    prev.map((item) => (item.id === n.id ? { ...item, read: true } : item))
                                  );
                                  setNotificationsOpen(false);
                                }}
                                className="block p-2 rounded-xl text-xs space-y-0.5 transition-colors cursor-pointer bg-[#E6F7F4] border border-[#00B489]/30 shadow-2xs hover:bg-[#d8f4ee]"
                              >
                                <div className="flex items-center justify-between">
                                  <span className="text-[11px] font-bold text-[#082827] flex items-center gap-1.5">
                                    <span className="w-1.5 h-1.5 rounded-full bg-[#00B489] shrink-0" />
                                    {n.title}
                                  </span>
                                  <span className="text-[9px] text-[#5A7470] font-mono">{n.time}</span>
                                </div>
                                <p className="text-[10px] text-[#5A7470] font-normal leading-snug">{n.message}</p>
                              </Link>
                            ))
                        )}
                      </div>

                      <div className="pt-2 border-t border-[#DFEBE8] text-center">
                        <Link
                          href="/notifications"
                          onClick={() => setNotificationsOpen(false)}
                          className="text-xs font-semibold text-[#006766] hover:text-[#084E4D] hover:underline"
                        >
                          Open Notification Center →
                        </Link>
                      </div>
                    </motion.div>
                  </>
                )}
              </AnimatePresence>
            </div>

            {/* Mobile Account Avatar */}
            <Link
              href="/account"
              aria-label="User Account Settings"
              title={`Account: ${userName}`}
              className="w-8 h-8 rounded-full bg-[#006766] text-white border border-[#00B489]/40 flex items-center justify-center cursor-pointer overflow-hidden shadow-2xs hover:ring-2 hover:ring-[#00B489]/40 transition-all shrink-0"
            >
              {userAvatar ? (
                <img src={userAvatar} alt={userName || "Account"} className="w-full h-full object-cover" />
              ) : (
                <span className="font-sans font-bold text-xs">
                  {(userName || "U").charAt(0).toUpperCase()}
                </span>
              )}
            </Link>
          </div>
        </div>
      </header>

      {/* ========================================================================= */}
      {/* BODY WITH FIXED SIDEBAR AND SCROLLABLE CONTENT */}
      {/* ========================================================================= */}
      <div className="flex flex-1 pt-14 relative min-w-0 max-w-full overflow-x-hidden">
        {/* FIXED DESKTOP SIDEBAR */}
        <motion.aside
          initial={false}
          animate={{ width: sidebarOpen ? 240 : 64 }}
          transition={sidebarTransition}
          className="hidden md:flex flex-col fixed top-14 bottom-0 left-0 bg-white/90 backdrop-blur-md border-r border-[#DFEBE8] z-40 p-3 justify-between overflow-hidden"
        >
          {/* Top Nav Sections */}
          <div className="space-y-4 overflow-y-auto no-scrollbar">
            {(() => {
              let itemCounter = 0;
              const visibleSections = NAV_SECTIONS
                .filter((sec) => !sec.roles || sec.roles.includes(userRole))
                .map((sec) => ({
                  ...sec,
                  items: sec.items.filter((it) => !it.roles || it.roles.includes(userRole)),
                }))
                .filter((sec) => sec.items.length > 0);
              return visibleSections.map((section, sIdx) => (
                <div key={sIdx} className="space-y-1">
                  <AnimatePresence>
                    {sidebarOpen && (
                      <motion.div
                        initial={{ opacity: 0, x: -6 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0, x: -6 }}
                        transition={{ duration: 0.2, delay: sIdx * 0.12, ease: "easeOut" }}
                        className="px-3 py-1"
                      >
                        <span className="text-[9px] font-mono uppercase tracking-wider text-[#5A7470] font-bold">
                          {section.title}
                        </span>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {section.items.map((item) => {
                    const isActive = pathname === item.href || pathname.startsWith(item.href + "/");
                    const Icon = item.icon;
                    const animDelay = itemCounter++ * 0.05;

                    return (
                      <motion.div
                        key={item.href}
                        initial={{ opacity: 0, y: -10 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.28, delay: animDelay, ease: "easeOut" }}
                      >
                        <Link
                          href={item.href}
                          title={!sidebarOpen ? item.label : undefined}
                          className={`group flex items-center ${
                            sidebarOpen ? "justify-between px-3 py-2.5" : "justify-center p-2.5"
                          } rounded-xl text-xs transition-all ${
                            isActive
                              ? "bg-gradient-to-r from-[#006766] to-[#0A4F46] text-white shadow-xs font-semibold"
                              : "text-[#5A7470] hover:text-[#006766] hover:bg-[#E6F7F4]/60 font-medium"
                          }`}
                        >
                          <div className="flex items-center gap-2.5">
                            <div className="relative flex items-center justify-center shrink-0">
                              <div className={`relative flex items-center justify-center ${isActive ? "w-6 h-6 rounded-lg bg-white/15" : ""}`}>
                                <Icon
                                  size={15}
                                  className={isActive ? "text-white" : "text-[#5A7470] group-hover:text-[#006766]"}
                                />
                              </div>
                            </div>
                            {sidebarOpen && (
                              <span className="truncate font-medium">
                                {item.label}
                              </span>
                            )}
                          </div>
                          {isActive && sidebarOpen && (
                            <span className="w-1.5 h-1.5 rounded-full bg-[#00B489]" />
                          )}
                        </Link>
                      </motion.div>
                    );
                  })}
                </div>
              ));
            })()}
          </div>

          {/* Bottom Sidebar: Clean borderless Account row + Settings + Red Sign Out row */}
          <div className="space-y-1 pt-2 border-t border-[#DFEBE8]">
            {/* Account Row (Unbordered, sleek) */}
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, delay: 0.32, ease: "easeOut" }}
            >
              <Link
                href="/account"
                title={!sidebarOpen ? `Account: ${userName}` : undefined}
                className={`w-full flex items-center ${sidebarOpen ? "justify-start gap-2.5 px-3 py-2" : "justify-center p-2.5"
                  } rounded-xl text-xs font-medium ${pathname === "/account"
                    ? "bg-gradient-to-r from-[#006766] to-[#0A4F46] text-white shadow-xs font-semibold"
                    : "text-[#082827] hover:bg-slate-50"
                  } transition-all cursor-pointer`}
              >
                <div className="relative flex items-center justify-center shrink-0">
                  <div className="relative w-6 h-6 rounded-full bg-white text-[#006766] flex items-center justify-center font-sans font-bold text-[10px] overflow-hidden shrink-0 border border-[#DFEBE8]">
                    {userAvatar ? (
                      <img src={userAvatar} alt={userName} className="w-full h-full object-cover" />
                    ) : (
                      userName.charAt(0).toUpperCase()
                    )}
                  </div>
                </div>
                <AnimatePresence>
                  {sidebarOpen && (
                    <motion.div
                      initial={{ opacity: 0, x: -8 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: -8 }}
                      transition={{ duration: 0.22, delay: 0.35, ease: "easeOut" }}
                      className="flex flex-col text-left overflow-hidden"
                    >
                      <span
                        className={`text-xs font-semibold leading-tight truncate ${pathname === "/account" ? "text-white" : "text-[#082827]"
                          }`}
                      >
                        {userName}
                      </span>
                      <span
                        className={`text-[10px] truncate ${pathname === "/account" ? "text-white/80 font-light" : "text-[#5A7470]"
                          }`}
                      >
                        {userEmail} · <strong className="font-mono uppercase">{userRole}</strong>
                      </span>
                    </motion.div>
                  )}
                </AnimatePresence>
              </Link>
            </motion.div>

            {/* Settings Row (In between User and Sign Out) */}
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, delay: 0.37, ease: "easeOut" }}
            >
              <Link
                href="/settings"
                title={!sidebarOpen ? "Settings" : undefined}
                className={`w-full flex items-center ${sidebarOpen ? "justify-start gap-2.5 px-3 py-2" : "justify-center p-2.5"
                  } rounded-xl text-xs font-medium ${pathname === "/settings"
                    ? "bg-gradient-to-r from-[#006766] to-[#0A4F46] text-white shadow-xs font-semibold"
                    : "text-[#5A7470] hover:text-[#082827] hover:bg-slate-50"
                  } transition-all cursor-pointer`}
              >
                <div className="relative flex items-center justify-center shrink-0">
                  <div className={`relative flex items-center justify-center ${pathname === "/settings" ? "w-6 h-6 rounded-lg bg-white/15" : ""}`}>
                    <Settings
                      size={15}
                      className={pathname === "/settings" ? "text-white" : "text-[#5A7470] shrink-0"}
                    />
                  </div>
                </div>
                <AnimatePresence>
                  {sidebarOpen && (
                    <motion.span
                      initial={{ opacity: 0, x: -8 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: -8 }}
                      transition={{ duration: 0.22, delay: 0.4, ease: "easeOut" }}
                      className={pathname === "/settings" ? "text-white font-semibold" : "text-[#082827]"}
                    >
                      Settings
                    </motion.span>
                  )}
                </AnimatePresence>
              </Link>
            </motion.div>

            {/* Red Sign Out Row (Unbordered, clean red text) */}
            <motion.div
              initial={{ opacity: 0, y: -10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.28, delay: 0.42, ease: "easeOut" }}
            >
              <button
                type="button"
                onClick={handleLogout}
                title={!sidebarOpen ? "Sign Out" : undefined}
                className={`w-full flex items-center ${sidebarOpen ? "justify-start gap-2.5 px-3 py-2" : "justify-center p-2.5"
                  } rounded-xl text-xs font-medium text-red-600 hover:text-red-700 hover:bg-red-50/70 transition-all cursor-pointer`}
              >
                <LogOut size={14} className="shrink-0 text-red-600" />
                <AnimatePresence>
                  {sidebarOpen && (
                    <motion.span
                      initial={{ opacity: 0, x: -8 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: -8 }}
                      transition={{ duration: 0.22, delay: 0.45, ease: "easeOut" }}
                      className="font-semibold"
                    >
                      Sign Out
                    </motion.span>
                  )}
                </AnimatePresence>
              </button>
            </motion.div>
          </div>
        </motion.aside>

        {/* MOBILE DRAWER SIDEBAR */}
        <AnimatePresence>
          {mobileMenuOpen && (
            <>
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setMobileMenuOpen(false)}
                className="fixed inset-0 bg-[#082827]/40 backdrop-blur-xs z-40 md:hidden"
              />

              <motion.aside
                initial={{ x: -280 }}
                animate={{ x: 0 }}
                exit={{ x: -280 }}
                transition={{ duration: 0.25, ease: "easeOut" }}
                className="fixed top-14 bottom-0 left-0 w-64 bg-white border-r border-[#DFEBE8] z-50 p-4 flex flex-col justify-between md:hidden shadow-2xl"
              >
                <div className="space-y-4 overflow-y-auto">
                  {NAV_SECTIONS
                    .filter((sec) => !sec.roles || sec.roles.includes(userRole))
                    .map((sec) => ({
                      ...sec,
                      items: sec.items.filter((it) => !it.roles || it.roles.includes(userRole)),
                    }))
                    .filter((sec) => sec.items.length > 0)
                    .map((section, sIdx) => (
                    <div key={sIdx} className="space-y-1">
                      <div className="px-3 py-1">
                        <span className="text-[9px] font-mono uppercase tracking-wider text-[#5A7470] font-bold">
                          {section.title}
                        </span>
                      </div>

                      {section.items.map((item) => {
                        const isActive = pathname === item.href || pathname.startsWith(item.href + "/");
                        const Icon = item.icon;

                        return (
                          <Link
                            key={item.href}
                            href={item.href}
                            onClick={() => setMobileMenuOpen(false)}
                            className={`flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-medium transition-all ${isActive
                              ? "bg-gradient-to-r from-[#006766] to-[#0A4F46] text-white shadow-xs font-semibold"
                              : "text-[#5A7470] hover:text-[#082827] hover:bg-[#F2F7F6]"
                              }`}
                          >
                            <div className="flex items-center gap-3">
                              <div className={`relative flex items-center justify-center shrink-0 ${isActive ? "w-6 h-6 rounded-lg bg-white/20" : ""}`}>
                                <Icon size={15} className={isActive ? "text-white" : "text-[#5A7470]"} />
                              </div>
                              <span>{item.label}</span>
                            </div>
                            {isActive && <ChevronRight size={14} className="text-[#00B489]" />}
                          </Link>
                        );
                      })}
                    </div>
                  ))}
                </div>

                {/* Mobile Bottom: Clean Account & Settings & Red Sign Out */}
                <div className="space-y-1 pt-3 border-t border-[#DFEBE8]">
                  <Link
                    href="/account"
                    onClick={() => setMobileMenuOpen(false)}
                    className={`p-2.5 rounded-xl flex items-center gap-2.5 cursor-pointer transition-colors ${pathname === "/account"
                      ? "bg-gradient-to-r from-[#006766] to-[#0A4F46] text-white shadow-xs font-semibold"
                      : "hover:bg-[#F2F7F6] text-[#082827]"
                      }`}
                  >
                    <div className="relative flex items-center justify-center shrink-0">
                      <div className="relative w-8 h-8 rounded-full bg-[#E6F7F4] text-[#006766] flex items-center justify-center font-sans font-bold text-xs overflow-hidden shrink-0 border border-[#00B489]/30">
                        {userAvatar ? (
                          <img src={userAvatar} alt={userName} className="w-full h-full object-cover" />
                        ) : (
                          userName.charAt(0).toUpperCase()
                        )}
                      </div>
                    </div>
                    <div className="overflow-hidden">
                      <span
                        className={`text-xs font-semibold block truncate ${pathname === "/account" ? "text-white" : "text-[#082827]"
                          }`}
                      >
                        {userName}
                      </span>
                      <span
                        className={`text-[10px] block truncate ${pathname === "/account" ? "text-white/80" : "text-[#5A7470]"
                          }`}
                      >
                        {userEmail}
                      </span>
                    </div>
                  </Link>

                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      replayOnboarding();
                    }}
                    className="w-full flex items-center justify-start gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-[#006766] hover:bg-[#E6F7F4] transition-colors cursor-pointer"
                  >
                    <HelpCircle size={15} aria-hidden={true} />
                    <span>{tKey("nav.replayTour")}</span>
                  </button>

                  <Link
                    href="/settings"
                    onClick={() => setMobileMenuOpen(false)}
                    className={`flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors ${pathname === "/settings"
                      ? "bg-gradient-to-r from-[#006766] to-[#0A4F46] text-white shadow-xs font-semibold"
                      : "text-[#5A7470] hover:text-[#082827] hover:bg-[#F2F7F6]"
                      }`}
                  >
                    <div className="relative flex items-center justify-center shrink-0">
                      <div className={`relative flex items-center justify-center ${pathname === "/settings" ? "w-6 h-6 rounded-lg bg-white/20" : ""}`}>
                        <Settings size={15} className={pathname === "/settings" ? "text-white" : "text-[#5A7470]"} />
                      </div>
                    </div>
                    <span>Settings</span>
                  </Link>

                  <button
                    type="button"
                    onClick={handleLogout}
                    className="w-full flex items-center justify-start gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-red-600 hover:text-red-700 hover:bg-red-50/70 transition-colors cursor-pointer"
                  >
                    <LogOut size={14} />
                    <span className="font-semibold">Sign Out</span>
                  </button>
                </div>
              </motion.aside>
            </>
          )}
        </AnimatePresence>

        {/* MAIN CONTENT CANVAS (Smooth margin offset) */}
        <motion.main
          id="main-content"
          tabIndex={-1}
          initial={false}
          animate={{ marginLeft: sidebarOpen ? 240 : 64 }}
          transition={sidebarTransition}
          className="flex-1 min-w-0 max-w-full min-h-[calc(100vh-3.5rem)] px-3 sm:px-6 lg:px-8 py-5 max-md:!ml-0 overflow-x-clip focus:outline-none"
        >
          {children}
        </motion.main>
      </div>

      {/* ========================================================================= */}
      {/* ACCOUNT & PHOTO UPLOAD MODAL */}
      {/* ========================================================================= */}
      <AnimatePresence>
        {accountModalOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setAccountModalOpen(false)}
              className="fixed inset-0 bg-[#082827]/40 backdrop-blur-md z-50"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              transition={{ duration: 0.25, ease: "easeOut" }}
              className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-full max-w-md bg-white rounded-3xl border border-[#DFEBE8] shadow-[0_24px_60px_-12px_rgba(0,103,102,0.25)] z-50 p-6 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-[#DFEBE8] pb-3.5">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-[#E6F7F4] border border-[#00B489]/30 flex items-center justify-center text-[#006766]">
                    <User size={16} />
                  </div>
                  <h3 className="font-sans text-lg font-bold text-[#082827]">User Account</h3>
                </div>
                <button
                  type="button"
                  onClick={() => setAccountModalOpen(false)}
                  className="w-7 h-7 rounded-full bg-[#F2F7F6] hover:bg-[#E6F7F4] border border-[#DFEBE8] flex items-center justify-center text-[#5A7470] hover:text-[#082827] cursor-pointer transition-colors"
                >
                  <X size={14} />
                </button>
              </div>

              <div className="space-y-4 text-xs">
                {/* Avatar with Click to Upload Image */}
                <div className="flex items-center gap-4 p-3.5 rounded-2xl bg-[#F7FAF9] border border-[#DFEBE8]">
                  <div className="relative group">
                    <div className="w-14 h-14 rounded-full bg-[#006766] text-white flex items-center justify-center font-sans text-xl font-bold shrink-0 overflow-hidden shadow-xs border-2 border-[#00B489]/40">
                      {userAvatar ? (
                        <img src={userAvatar} alt={userName} className="w-full h-full object-cover" />
                      ) : (
                        userName.charAt(0).toUpperCase()
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      title="Upload Profile Picture"
                      className="absolute inset-0 bg-[#082827]/70 rounded-full flex items-center justify-center text-white opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                    >
                      <Camera size={16} />
                    </button>
                  </div>

                  <div className="space-y-1 overflow-hidden flex-1">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-[#082827] text-sm block truncate">{userName}</span>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="text-[10px] text-[#006766] font-semibold hover:underline cursor-pointer flex items-center gap-1"
                      >
                        <Camera size={11} /> Upload Photo
                      </button>
                    </div>
                    <span className="text-[#5A7470] block truncate">{userEmail}</span>
                    <span className="text-[10px] font-mono text-emerald-700 font-bold flex items-center gap-1">
                      <CheckCircle2 size={11} className="text-[#00B489]" /> Active Account
                    </span>
                  </div>
                </div>

                {/* Account Details Form */}
                <div className="space-y-1.5">
                  <label className="text-[11px] font-semibold text-[#5A7470]">Display Name</label>
                  <input
                    type="text"
                    value={userName}
                    onChange={(e) => {
                      setUserName(e.target.value);
                      if (typeof window !== "undefined") {
                        localStorage.setItem("quresight_user_name", e.target.value);
                      }
                    }}
                    placeholder="Enter your name"
                    className="w-full h-9.5 px-3 rounded-xl bg-white border border-[#DFEBE8] text-xs text-[#082827] focus:outline-none focus:border-[#006766] font-sans shadow-2xs"
                  />
                </div>

                <div className="p-3.5 rounded-2xl bg-[#F7FAF9] border border-[#DFEBE8] space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between items-center">
                    <span className="text-[#5A7470]">Processing Mode:</span>
                    <span className="text-[#006766] font-bold">
                      {quantumBackend === "ibmq_eagle" ? "IBM Quantum Cloud" : "GPU Simulator"}
                    </span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-[#5A7470]">Server Role:</span>
                    <span className="text-[#006766] font-bold font-mono">{userRole}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-[#5A7470]">Access Status:</span>
                    <span className="text-emerald-700 font-bold">
                      {ROLE_METADATA[userRole].label} Portal
                    </span>
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-[#DFEBE8] flex items-center justify-between">
                <button
                  type="button"
                  onClick={handleLogout}
                  className="px-3.5 py-2 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <LogOut size={13} /> Sign Out
                </button>
                <button
                  type="button"
                  onClick={() => setAccountModalOpen(false)}
                  className="px-5 py-2 rounded-xl bg-gradient-to-r from-[#006766] to-[#0A4F46] hover:from-[#005756] hover:to-[#083E37] text-white text-xs font-semibold transition-all shadow-md shadow-[#006766]/20 cursor-pointer active:scale-98"
                >
                  Save &amp; Close
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* ========================================================================= */}
      {/* IBM QUANTUM HARDWARE CENTER CARD MODAL (WHITE) */}
      {/* ========================================================================= */}
      <AnimatePresence>
        {showAlephCard && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowAlephCard(false)}
              className="fixed inset-0 bg-[#082827]/40 backdrop-blur-md z-50"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 15 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 15 }}
              transition={{ duration: 0.22, ease: "easeOut" }}
              className="fixed top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-full max-w-lg bg-white rounded-3xl border border-[#DFEBE8] shadow-[0_24px_60px_-12px_rgba(0,103,102,0.25)] z-50 p-6 space-y-4"
            >
              {/* Header */}
              <div className="flex items-start justify-between border-b border-[#DFEBE8] pb-4">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-amber-500/10 text-amber-600 border border-amber-200/60 flex items-center justify-center shrink-0">
                    <Cpu size={20} />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-sans text-lg font-bold text-[#082827]">IBM Quantum Eagle QPU</h3>
                      <span className="text-[10px] font-mono text-amber-800 bg-amber-100/80 px-2 py-0.5 rounded-full border border-amber-300 font-bold">
                        Physical Hardware
                      </span>
                    </div>
                    <p className="text-xs text-[#5A7470]">
                      127-Qubit Eagle r3 Superconducting Transmon Processor
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAlephCard(false)}
                  className="w-8 h-8 rounded-full bg-[#F2F7F6] hover:bg-[#E6F7F4] border border-[#DFEBE8] flex items-center justify-center text-[#5A7470] hover:text-[#082827] transition-colors cursor-pointer"
                  aria-label="Close"
                >
                  <X size={15} />
                </button>
              </div>

              {/* Hardware KPI Badges */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-3 rounded-2xl bg-[#F7FAF9] border border-[#DFEBE8] text-center space-y-1 shadow-2xs">
                  <span className="text-[10px] font-mono uppercase text-[#5A7470] block font-bold">Qubits</span>
                  <span className="font-sans text-xl font-bold text-[#082827]">127</span>
                  <span className="text-[9px] font-mono text-[#5A7470] block">Eagle r3 Transmon</span>
                </div>
                <div className="p-3 rounded-2xl bg-[#F7FAF9] border border-[#DFEBE8] text-center space-y-1 shadow-2xs">
                  <span className="text-[10px] font-mono uppercase text-[#5A7470] block font-bold">Cryo Temp</span>
                  <span className="font-sans text-xl font-bold text-[#082827]">15 mK</span>
                  <span className="text-[9px] font-mono text-[#5A7470] block">Dilution Cryostat</span>
                </div>
                <div className="p-3 rounded-2xl bg-[#F7FAF9] border border-[#DFEBE8] text-center space-y-1 shadow-2xs">
                  <span className="text-[10px] font-mono uppercase text-[#5A7470] block font-bold">Gate Fidelity</span>
                  <span className="font-sans text-xl font-bold text-emerald-700">99.1%</span>
                  <span className="text-[9px] font-mono text-[#5A7470] block">T1 ≈ 300 μs</span>
                </div>
                <div className="p-3 rounded-2xl bg-[#F7FAF9] border border-[#DFEBE8] text-center space-y-1 shadow-2xs">
                  <span className="text-[10px] font-mono uppercase text-[#5A7470] block font-bold">Mitigation</span>
                  <span className="font-sans text-sm font-bold text-[#006766]">ZNE + M3</span>
                  <span className="text-[9px] font-mono text-[#5A7470] block">Qiskit Runtime</span>
                </div>
              </div>

              {/* Technical Architecture Details */}
              <div className="p-4 rounded-2xl bg-[#F7FAF9] border border-[#DFEBE8] space-y-2 text-xs text-[#5A7470] leading-relaxed shadow-2xs">
                <p>
                  <strong className="text-[#082827] font-semibold">Physical System Architecture:</strong> Real superconducting circuits housed inside a Bluefors LD400 dilution refrigerator at IBM Quantum datacenter. Supports parameterized quantum circuits (PQC) executed via IBM Qiskit Runtime Sampler &amp; Estimator primitives.
                </p>
                <p>
                  <strong className="text-[#082827] font-semibold">Active Noise Suppression:</strong> Quantum circuits employ Matrix-free Measurement Mitigation (M3) for readout calibration, Zero-Noise Extrapolation (ZNE) for unitary gate error scaling, and Dynamical Decoupling (DD) pulse sequences during idle qubit delays.
                </p>
              </div>

              {/* Clinical Deployment Status Notice */}
              <div className="p-4 rounded-2xl bg-[#E6F7F4] border border-[#00B489]/30 flex items-start gap-3 text-xs shadow-2xs">
                <Sparkles size={16} className="text-[#00B489] shrink-0 mt-0.5" />
                <div className="space-y-1 text-[#082827]">
                  <p className="font-bold text-[#006766]">
                    Physical Quantum Hardware Execution Ready
                  </p>
                  <p className="text-[11px] text-[#5A7470] leading-relaxed">
                    Physical IBM Quantum Eagle superconducting circuit execution is active. Patient screenings executed under physical QPU generate cryptographic hardware receipts, calibration telemetry, and zero-noise extrapolation (ZNE) error mitigation.
                  </p>
                </div>
              </div>

              {/* Footer */}
              <div className="pt-3 flex items-center justify-between gap-3 border-t border-[#DFEBE8]">
                <span className="text-[11px] text-[#5A7470] font-mono">
                  IBM Qiskit Runtime Service • 127-Qubit Eagle
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAlephCard(false)}
                    className="px-4 py-2 rounded-xl bg-[#F2F7F6] hover:bg-[#E6F7F4] border border-[#DFEBE8] font-semibold text-xs transition-colors cursor-pointer text-[#082827]"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleBackendChange("ibmq_eagle");
                      setShowAlephCard(false);
                    }}
                    className="px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs transition-colors cursor-pointer flex items-center gap-1.5 shadow-xs"
                  >
                    <Cpu size={13} />
                    <span>Select IBM Quantum QPU</span>
                  </button>
                </div>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Floating AI Clinical Assistant Chatbot */}
      <QuantumChatbot />

      {/* New User Registration & Onboarding Welcome Modal */}
      <WelcomeModal />

      {/* First-Run Localized 5-Step Onboarding Tour (Replayable via Guide button) */}
      <OnboardingTour />

      {/* Top-Right Floating Popup Toast Notifications */}
      <ToastContainer />
    </div>
  );
}
