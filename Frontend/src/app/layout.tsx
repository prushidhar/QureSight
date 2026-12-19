import type { Metadata, Viewport } from "next";
import { Newsreader, Geist, Geist_Mono } from "next/font/google";
import BackendWarmer from "@/components/common/BackendWarmer";
import { LanguageProvider } from "@/context/LanguageContext";
import LanguageSwitcher from "@/components/common/LanguageSwitcher";
import "./globals.css";
import "katex/dist/katex.min.css";

const newsreader = Newsreader({
  subsets: ["latin"],
  variable: "--font-serif",
  display: "swap",
});

const geist = Geist({
  subsets: ["latin"],
  variable: "--font-sans",
  display: "swap",
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://quresight.vercel.app";

export const viewport: Viewport = {
  themeColor: "#006766",
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
};

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: "QureSight — Hybrid Quantum-Classical ML for Early Disease Detection",
    template: "%s | QureSight",
  },
  description:
    "QureSight applies hybrid quantum-classical machine learning to biomedical and multi-omics data, featuring geometric advantage pre-screening (s_K), variational quantum classifiers, and gate-level causal explainability.",
  keywords: [
    "Quantum Machine Learning",
    "Hybrid Quantum-Classical ML",
    "Variational Quantum Circuit",
    "VQC",
    "Early Disease Detection",
    "Breast Cancer Cytology",
    "WDBC Dataset",
    "Quantum Advantage Screening",
    "PennyLane",
    "Qiskit",
    "Explainable AI",
    "QureExplain",
    "Gate Ablation Saliency",
    "Biomedical AI Diagnostics",
    "SIH26139",
  ],
  authors: [{ name: "QureSight Engineering & Research Team" }],
  creator: "QureSight",
  publisher: "QureSight",
  applicationName: "QureSight Diagnostic Platform",
  category: "Healthcare & Artificial Intelligence",
  alternates: {
    canonical: "/",
  },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "32x32" },
      { url: "/images/quresight-emblem.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [
      { url: "/images/quresight-emblem.png", sizes: "180x180", type: "image/png" },
    ],
  },
  openGraph: {
    title: "QureSight — Hybrid Quantum-Classical ML for Early Disease Detection",
    description:
      "Enterprise hybrid quantum-classical diagnostic platform evaluating 8-qubit VQCs against XGBoost and SVM baselines on identical patient splits.",
    url: siteUrl,
    siteName: "QureSight Platform",
    images: [
      {
        url: "/assets/dashboard.jpg",
        width: 1200,
        height: 630,
        alt: "QureSight Clinical Diagnostic Dashboard",
      },
    ],
    locale: "en_US",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "QureSight — Hybrid Quantum-Classical ML for Early Disease Detection",
    description:
      "Enterprise hybrid quantum-classical diagnostic platform with geometric advantage pre-screening and gate ablation explainability.",
    images: ["/assets/dashboard.jpg"],
    creator: "@QureSight_AI",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
};

const jsonLdSchema = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "SoftwareApplication",
      "name": "QureSight",
      "applicationCategory": "HealthApplication",
      "operatingSystem": "Web Browser",
      "url": siteUrl,
      "description":
        "QureSight applies hybrid quantum-classical machine learning to biomedical and multi-omics data for high-confidence early disease detection.",
      "offers": {
        "@type": "Offer",
        "price": "0",
        "priceCurrency": "USD",
      },
      "featureList": [
        "Geometric Advantage Pre-Screening (s_K score calculation)",
        "8-Qubit Variational Quantum Circuit (VQC) with Data Re-Uploading",
        "Dual-Path Hybrid Optimization (PyTorch Autograd & Parameter-Shift)",
        "Tri-Model Benchmark Verification Protocol (BVP)",
        "Gate-Level Quantum Causal Saliency (QureExplain)",
        "Cryptographically Signed Quantum Diagnostic Receipts",
      ],
    },
    {
      "@type": "MedicalWebPage",
      "name": "QureSight Early Disease Detection Platform",
      "url": siteUrl,
      "description":
        "Research and clinical benchmarking platform combining classical ensemble baselines with parameterized quantum circuits on biomedical datasets.",
      "aspect": ["diagnosis", "prediction", "explainability"],
    },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <head>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLdSchema) }}
        />
      </head>
      <body
        className={`${geist.variable} ${newsreader.variable} ${geistMono.variable} antialiased`}
      >
        <LanguageProvider>
          <BackendWarmer />
          {children}
          <LanguageSwitcher variant="floating" />
        </LanguageProvider>
      </body>
    </html>
  );
}
