"use client";

import React from "react";
import { MotionConfig } from "motion/react";
import { LanguageProvider } from "@/context/LanguageContext";

export default function AppProviders({ children }: { children: React.ReactNode }) {
  return (
    <MotionConfig reducedMotion="user">
      <LanguageProvider>{children}</LanguageProvider>
    </MotionConfig>
  );
}
