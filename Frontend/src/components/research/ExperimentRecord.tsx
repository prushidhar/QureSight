"use client";

import React, { useState } from "react";
import { VaultExperiment } from "@/services/research.service";
import { Lock, ChevronDown, ChevronUp } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";

interface ExperimentRecordProps {
  experiment: VaultExperiment;
}

export const VAULT_STATUS_KEYS: Record<string, string> = {
  "Verified & Reproducible": "vault.status.verifiedRepro",
  "Archival / Unverified": "vault.status.archivalUnverified",
  "Verified (Committed Artifacts Only)": "vault.status.verifiedCommitted",
  "Archival / No Baseline JSON": "vault.status.archivalNoBaseline",
  "Archival / Discrepancy Disclosed": "vault.status.archivalDiscrepancy",
};

export const VAULT_EXP_PREFIX: Record<string, string> = {
  "EXP-01-WDBC-SCARCE": "vault.exp1",
  "EXP-02-QAS-100": "vault.exp2",
  "EXP-03-CARDIAC-DUAL": "vault.exp3",
  "EXP-04-HEPATOLOGY-HCV": "vault.exp4",
  "EXP-05-CARDIOMEGALY-CXR": "vault.exp5",
  "EXP-06-LIVER-ILPD": "vault.exp6",
};

export default function ExperimentRecord({ experiment }: ExperimentRecordProps) {
  const { tKey } = useLanguage();
  const [expanded, setExpanded] = useState(false);

  const prefix = VAULT_EXP_PREFIX[experiment.id];
  const localizedStatus = VAULT_STATUS_KEYS[experiment.status]
    ? tKey(VAULT_STATUS_KEYS[experiment.status])
    : experiment.status;
  const localizedTitle = prefix ? tKey(`${prefix}.title`, undefined, experiment.title) : experiment.title;
  const localizedDataset = prefix ? tKey(`${prefix}.dataset`, undefined, experiment.dataset) : experiment.dataset;
  const localizedClassical = prefix
    ? tKey(`${prefix}.classical`, undefined, experiment.classical_baseline)
    : experiment.classical_baseline;
  const localizedQuantum = prefix
    ? tKey(`${prefix}.quantum`, undefined, experiment.quantum_result)
    : experiment.quantum_result;
  const localizedDelta = prefix
    ? tKey(`${prefix}.delta`, undefined, experiment.advantage_delta)
    : experiment.advantage_delta;
  const localizedHypothesis = prefix
    ? tKey(`${prefix}.hypothesis`, undefined, experiment.hypothesis)
    : experiment.hypothesis;
  const localizedConclusion = prefix
    ? tKey(`${prefix}.conclusion`, undefined, experiment.conclusion)
    : experiment.conclusion;

  return (
    <div className="rounded-2xl border border-[#DFEBE8] bg-white p-4 sm:p-6 transition-all hover:border-[#006766]/30 shadow-2xs font-sans">
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs font-bold px-2.5 py-0.5 rounded-full bg-[#F2F7F6] border border-[#DFEBE8] text-[#082827]">
              {experiment.id}
            </span>
            <span className="inline-flex items-center gap-1 font-mono text-[11px] font-bold text-[#006766] bg-[#E6F7F4] px-2.5 py-0.5 rounded-full border border-[#00B489]/30">
              <Lock className="w-3 h-3 text-[#006766] shrink-0" />
              {localizedStatus}
            </span>
            <span className="text-xs font-mono text-[#5A7470]">{experiment.date}</span>
          </div>

          <h2 className="text-base font-bold text-[#082827] pt-1 break-words">
            {localizedTitle}
          </h2>
          <div className="text-xs text-[#5A7470] break-words">
            {tKey("vault.record.cohort")} <strong className="text-[#082827]">{localizedDataset}</strong>
          </div>
        </div>

        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-mono font-bold text-[#082827] bg-[#F8FBFA] hover:bg-[#E6F7F4] border border-[#DFEBE8] transition-colors self-start shrink-0 cursor-pointer shadow-2xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#006766]"
        >
          <span>{expanded ? tKey("vault.record.collapse") : tKey("vault.record.expand")}</span>
          {expanded ? <ChevronUp className="w-3.5 h-3.5 text-[#006766]" /> : <ChevronDown className="w-3.5 h-3.5 text-[#006766]" />}
        </button>
      </div>

      {/* Summary Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 my-3.5 p-3.5 rounded-xl bg-[#FAFDFD] border border-[#DFEBE8] text-xs font-mono shadow-2xs">
        <div className="min-w-0 break-words">
          <span className="text-[#5A7470]">{tKey("vault.record.classicalBaseline")}</span>
          <div className="font-bold text-[#082827] mt-0.5">{localizedClassical}</div>
        </div>
        <div className="min-w-0 break-words">
          <span className="text-[#006766] font-semibold">{tKey("vault.record.quantumResult")}</span>
          <div className="font-bold text-[#006766] mt-0.5">{localizedQuantum}</div>
        </div>
        <div className="min-w-0 break-words">
          <span className="text-[#006766] font-semibold">{tKey("vault.record.advantageDelta")}</span>
          <div className="font-bold text-[#006766] mt-0.5">{localizedDelta}</div>
        </div>
      </div>

      {/* Expanded Details */}
      {expanded && (
        <div className="mt-4 pt-4 border-t border-[#DFEBE8] space-y-3 text-xs font-sans">
          <div className="p-4 rounded-xl bg-[#F8FBFA] border border-[#DFEBE8] space-y-1 shadow-2xs">
            <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-[#5A7470]">
              {tKey("vault.record.hypothesis")}
            </span>
            <p className="text-[#082827] leading-relaxed">{localizedHypothesis}</p>
          </div>

          <div className="p-4 rounded-xl bg-[#E6F7F4]/40 border border-[#00B489]/30 space-y-1 shadow-2xs">
            <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-[#006766]">
              {tKey("vault.record.conclusion")}
            </span>
            <p className="text-[#082827] font-medium leading-relaxed">{localizedConclusion}</p>
          </div>
        </div>
      )}
    </div>
  );
}
