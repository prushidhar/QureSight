"use client";

import React, { useEffect, useState } from "react";
import { ResearchService, VaultExperiment } from "@/services/research.service";
import { ExperimentRecord } from "@/components/research";
import { VAULT_EXP_PREFIX } from "@/components/research/ExperimentRecord";
import { Archive, RefreshCw, AlertCircle, ArrowRight, Lock, Search } from "lucide-react";
import Link from "next/link";
import { useLanguage } from "@/context/LanguageContext";

export default function ExperimentVaultPage() {
  const { tKey } = useLanguage();
  const [experiments, setExperiments] = useState<VaultExperiment[]>([]);
  const [searchTerm, setSearchTerm] = useState("");
  const [loading, setLoading] = useState(true);
  const [offlineFallback, setOfflineFallback] = useState(false);

  const fetchVault = async () => {
    try {
      setLoading(true);
      setOfflineFallback(false);
      const res = await ResearchService.getVaultExperiments();
      setExperiments(res);
    } catch (err: any) {
      console.error("Failed to load experiment vault:", err);
      setOfflineFallback(true);
      setExperiments([
        {
          id: "EXP-01-WDBC-SCARCE",
          title: "Subsampled Small-Data Fair CV (100%, 50%, 15% Splits)",
          dataset: "WDBC (8 Canonical Features) & UCI Cleveland Heart (4-PCA)",
          date: "2026-12-19",
          hypothesis: "Test whether PennyLane VQC beats Classical baselines on identical features at 15%, 50%, and 100% training data.",
          classical_baseline: "WDBC 15%: LR 93.68% (F1 0.9155, 0.0030s) | 100%: SVM 94.73% (F1 0.9265, 0.0029s)",
          quantum_result: "WDBC 15%: 8Q VQC 90.34% (F1 0.8649, 2.89s) | Heart 100%: 4Q VQC 81.53% (F1 0.7822, 1.39s)",
          advantage_delta: "WDBC Delta=-3.34% at 15% (p=0.030); Heart 4Q VQC beats RF/XGB at 100%/50% but not LogReg/SVM",
          conclusion: "HONEST FINDING: Quantum does NOT beat top linear/kernel classical models on tabular small data and trains 600x-2000x slower; useful only as secondary discordant check.",
          status: "Verified & Reproducible",
        },
        {
          id: "EXP-02-QAS-100",
          title: "Archival Ansatz Topology Notes (No 100-Config Sweep JSON)",
          dataset: "WDBC Latent Manifold",
          date: "2026-09-22",
          hypothesis: "StronglyEntanglingLayers with circular CNOT entanglement was selected as a candidate circuit topology.",
          classical_baseline: "N/A (Quantum Topology Notes)",
          quantum_result: "Unverified historical reference (no full 100-configuration sweep JSON artifact committed)",
          advantage_delta: "N/A (No committed sweep comparison artifact)",
          conclusion: "ARCHIVAL / UNVERIFIED: Retained as circuit design context only; do not cite as measured QAS proof.",
          status: "Archival / Unverified",
        },
        {
          id: "EXP-03-CARDIAC-DUAL",
          title: "Committed Cardiac Artifacts: ECG Image ResNet-18 & R3 MIT-BIH Beat Classifier",
          dataset: "Kaggle ecg-image (n=808 test, n=180 holdout) & PhysioNet mitdb v1.0.0 (19,826 test beats)",
          date: "2026-12-19",
          hypothesis: "Evaluate committed classical cardiac artifacts honestly (no quantum ECG image advantage artifact committed).",
          classical_baseline: "ResNet-18: 100.0% test (leakage unverified) / 66.67% holdout | MIT-BIH hist_gb_k30: 97.09% held-out",
          quantum_result: "No 8-qubit ECG image VQC benchmark JSON committed in this repository.",
          advantage_delta: "N/A (No verified cardiac quantum-advantage artifact)",
          conclusion: "Audited: legacy ResNet-34 96.8% / 8Q VQC 89.2% claims removed. MIT-BIH R3 exceeds 85% target on patient-disjoint holdout.",
          status: "Verified (Committed Artifacts Only)",
        },
        {
          id: "EXP-04-HEPATOLOGY-HCV",
          title: "Multi-Biomarker Hepatology Screening with Adaptive Confidence Arbitration",
          dataset: "UCI HCV Hepatitis C Serum Panel (615 Cases)",
          date: "2026-09-30",
          hypothesis: "Dynamic routing between Classical and Quantum models using predictive confidence reduces clinical false negatives.",
          classical_baseline: "XGBoost + Logistic Regression (archival summary; no paired CV JSON)",
          quantum_result: "4-Qubit Ring-CNOT VQC (archival summary; no paired CV JSON)",
          advantage_delta: "Dispatches to Quantum when Classical confidence falls below boundary threshold",
          conclusion: "Router disambiguates borderline cases; no quantum accuracy advantage claimed.",
          status: "Archival / Unverified",
        },
        {
          id: "EXP-05-CARDIOMEGALY-CXR",
          title: "Cardiomegaly Chest X-Ray 6-Qubit VQC (Single-Model Artifact Only)",
          dataset: "CheXpert Radiography Cohort (n=1,200)",
          date: "2023-07-06",
          hypothesis: "Document single-model committed CXR VQC artifact without claiming unverified baseline superiority.",
          classical_baseline: "No matched classical baseline JSON committed",
          quantum_result: "6-Qubit VQC (cxr/metrics_summary.json): 94.92% accuracy, 0.9892 AUROC",
          advantage_delta: "N/A (No matched classical baseline artifact committed)",
          conclusion: "ARCHIVAL / UNVERIFIED COMPARISON: Prior DenseNet-121 +0.005 AUROC claim removed due to missing baseline JSON.",
          status: "Archival / No Baseline JSON",
        },
        {
          id: "EXP-06-LIVER-ILPD",
          title: "Liver Disease Detection (ILPD) — Artifact Discrepancy Disclosed",
          dataset: "Indian Liver Patient Dataset (n=583 Patients)",
          date: "2026-01-15",
          hypothesis: "Evaluate compact 2-qubit VQC on ILPD without inflating unverified accuracy claims.",
          classical_baseline: "No matched classical ILPD baseline JSON committed",
          quantum_result: "2-Qubit VQC (liver_ilpd/metrics_summary.json): 59.52% accuracy, 0.6837 AUROC",
          advantage_delta: "N/A (Prior parity claim removed; artifact reports 59.52%)",
          conclusion: "DISCREPANCY DISCLOSED: Actual committed artifact reports 59.52% / 0.6837 AUROC, below legacy 73.8% claim.",
          status: "Archival / Discrepancy Disclosed",
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchVault();
  }, []);

  const query = searchTerm.toLowerCase();
  const filtered = experiments.filter((e) => {
    const prefix = VAULT_EXP_PREFIX[e.id];
    const localizedTitle = prefix ? tKey(`${prefix}.title`, undefined, e.title) : e.title;
    const localizedDataset = prefix ? tKey(`${prefix}.dataset`, undefined, e.dataset) : e.dataset;
    return (
      e.title.toLowerCase().includes(query) ||
      e.dataset.toLowerCase().includes(query) ||
      localizedTitle.toLowerCase().includes(query) ||
      localizedDataset.toLowerCase().includes(query) ||
      e.id.toLowerCase().includes(query)
    );
  });

  return (
    <div data-no-translate="true" className="space-y-6 max-w-7xl mx-auto px-4 sm:px-6 py-6 font-sans">
      {/* HEADER SECTION (Matching MedTech Workstation Design) */}
      <div className="rounded-3xl border border-[#DFEBE8] bg-gradient-to-br from-white via-[#FAFDFD] to-[#EBF7F5]/50 p-5 sm:p-7 shadow-[0_4px_24px_-8px_rgba(0,103,102,0.08)] relative overflow-hidden">
        <div className="absolute top-0 right-0 w-80 h-80 bg-gradient-to-bl from-[#00B489]/10 via-[#006766]/5 to-transparent pointer-events-none rounded-full blur-3xl" />

        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 relative z-10">
          <div className="space-y-1.5 min-w-0">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#E6F7F4] border border-[#00B489]/30 text-xs font-semibold text-[#006766]">
              <Archive className="w-3.5 h-3.5 text-[#006766] shrink-0" />
              <span>{tKey("vault.badge")}</span>
            </div>
            <h1 className="font-sans text-2xl sm:text-3xl font-extrabold text-[#082827] tracking-tight">
              {tKey("vault.title")}
            </h1>
            <p className="text-xs sm:text-sm text-[#5A7470] font-normal leading-relaxed">
              {tKey("vault.subtitle")}
            </p>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <Link
              href="/benchmarks"
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl bg-gradient-to-r from-[#006766] to-[#0A4F46] hover:from-[#005756] hover:to-[#083E37] text-white font-semibold text-xs shadow-md shadow-[#006766]/25 transition-all cursor-pointer active:scale-98 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#006766]"
            >
              <span>{tKey("vault.ctaBenchmarks")}</span>
              <ArrowRight className="w-3.5 h-3.5 text-[#9EEAD8] shrink-0" />
            </Link>
          </div>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl border border-[#DFEBE8] bg-white shadow-2xs">
        <div className="relative flex-1 max-w-md w-full">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[#5A7470]" aria-hidden="true" />
          <input
            type="text"
            aria-label={tKey("vault.searchAria")}
            placeholder={tKey("vault.searchPlaceholder")}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#DFEBE8] bg-[#F7FCFB] text-[#082827] text-xs font-mono placeholder:text-[#5A7470] focus:outline-none focus:ring-1 focus:ring-[#006766]"
          />
        </div>

        <div className="flex items-center gap-2 text-xs font-mono text-[#5A7470]">
          <Lock className="w-3.5 h-3.5 text-[#006766]" aria-hidden="true" />
          <span className="font-semibold text-[#082827]">
            {tKey("vault.recordsCount", { count: filtered.length })}
          </span>
        </div>
      </div>

      {offlineFallback && (
        <div role="alert" className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center gap-2 font-mono">
          <AlertCircle className="w-4 h-4 shrink-0 text-amber-700" aria-hidden="true" />
          <span>{tKey("vault.errorOffline")}</span>
        </div>
      )}

      {loading && experiments.length === 0 ? (
        <div role="status" className="p-16 text-center text-xs font-mono text-[#5A7470]">
          <RefreshCw className="w-5 h-5 animate-spin mx-auto text-[#006766] mb-2" aria-hidden="true" />
          {tKey("vault.loading")}
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((exp) => (
            <ExperimentRecord key={exp.id} experiment={exp} />
          ))}

          {filtered.length === 0 && (
            <div className="p-12 text-center text-xs font-mono text-[#5A7470] rounded-xl border border-[#DFEBE8] bg-white">
              {tKey("vault.emptySearch", { query: searchTerm })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
