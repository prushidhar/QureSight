"use client";

import React from "react";
import { EvidenceMatrixRow } from "@/services/research.service";
import { useLanguage } from "@/context/LanguageContext";

interface EvidenceMatrixTableProps {
  matrix: EvidenceMatrixRow[];
  protocol: string;
  provenance: string;
}

const EVIDENCE_TEXT_KEYS: Record<string, string> = {
  "QureSight Benchmark (N=569)": "evidence.protocolFallback",
  "QureSight Multicriteria Evidence Protocol (N=569)": "evidence.protocolFull",
  "Based on verified benchmark runs.": "evidence.provenanceFallback",
  "Verified from physical benchmark artifacts and MLflow experiment runs.": "evidence.provenanceFull",
  "Accuracy (Full Data)": "evidence.dim.accuracyFull",
  "Diagnostic Sensitivity": "evidence.dim.sensitivity",
  "Diagnostic Specificity": "evidence.dim.specificity",
  "15% Scarce-Data CV (Same 8 Features)": "evidence.dim.scarce15",
  "Inference Latency (Measured Local CPU)": "evidence.dim.latency",
  "Resource Footprint": "evidence.dim.footprint",
  "Robustness to Noise": "evidence.dim.noiseRobustness",
  "Explainability Mechanism": "evidence.dim.explainability",
  "Percentage (%)": "evidence.unit.percentage",
  "5-Fold CV Accuracy / F1": "evidence.unit.cvAccF1",
  "Milliseconds (ms)": "evidence.unit.milliseconds",
  "Parameters / Qubits": "evidence.unit.paramsQubits",
  Qualitative: "evidence.unit.qualitative",
  "Attribution Mode": "evidence.unit.attributionMode",
  "Classical (SVM-RBF)": "evidence.lead.classicalSvm",
  "Classical (Logistic Regression)": "evidence.lead.classicalLr",
  "Classical (cx_01)": "evidence.lead.classicalCx01",
  Classical: "evidence.lead.classical",
  "Dual Concordance": "evidence.lead.dualConcordance",
  "N/A (see CV train time)": "evidence.val.naSeeCv",
  "High (Deterministic)": "evidence.val.highDeterministic",
  "Noiseless simulator only (no QPU receipt committed)": "evidence.val.simOnlyNoQpu",
  Coefficients: "evidence.val.coefficients",
  "Gradient-based attribution": "evidence.val.gradAttribution",
  "Analytic Parameter Gradients": "evidence.val.analyticGradients",
  "164.33 ms first req (cx_01)": "evidence.val.firstReqCx01",
  "239.05 ms first req / 306.79 ms p95 (Sim; no QPU receipt)": "evidence.val.firstReqQvqc",
  "8 Qubits • 48 Gates": "evidence.val.qubitsGates",
};

export default function EvidenceMatrixTable({
  matrix,
  protocol,
  provenance,
}: EvidenceMatrixTableProps) {
  const { tKey } = useLanguage();

  const localize = (value: string) => {
    const key = EVIDENCE_TEXT_KEYS[value];
    return key ? tKey(key) : value;
  };

  return (
    <div className="rounded-2xl border border-[#DFEBE8] bg-white p-4 sm:p-6 shadow-2xs overflow-hidden font-sans">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
        <div>
          <span className="text-[10px] font-mono uppercase font-bold tracking-widest text-[#5A7470]">
            {tKey("evidence.table.eyebrow")}
          </span>
          <h2 className="text-base font-bold text-[#082827] mt-0.5">
            {tKey("evidence.table.title")}
          </h2>
        </div>
        <div className="text-xs font-mono text-[#5A7470]">
          {localize(protocol)}
        </div>
      </div>

      <div
        className="overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#006766] rounded-lg"
        tabIndex={0}
        role="region"
        aria-label={tKey("evidence.table.scrollAria")}
      >
        <table className="w-full min-w-[640px] text-xs text-left border-collapse">
          <thead className="bg-[#F8FBFA] text-[#082827] font-mono uppercase text-[10px] font-bold tracking-wider border-b border-[#DFEBE8]">
            <tr>
              <th className="py-3 px-3">{tKey("evidence.table.colAxis")}</th>
              <th className="py-3 px-3 font-semibold text-[#082827]">{tKey("evidence.table.colLr")}</th>
              <th className="py-3 px-3 font-semibold text-[#082827]">{tKey("evidence.table.colRf")}</th>
              <th className="py-3 px-3 font-semibold text-[#082827]">{tKey("evidence.table.colXgb")}</th>
              <th className="py-3 px-3 font-bold text-[#082827]">{tKey("evidence.table.colSvm")}</th>
              <th className="py-3 px-3 font-bold text-[#006766]">{tKey("evidence.table.colQvqc")}</th>
              <th className="py-3 px-3 text-right">{tKey("evidence.table.colLeader")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DFEBE8] font-mono text-[#082827]">
            {matrix.map((row) => {
              const isQuantumLeader = row.leading_family.includes("Quantum");
              const isClassicalLeader = row.leading_family.includes("Classical");

              return (
                <tr key={row.dimension} className="hover:bg-[#E6F7F4]/20 transition-colors">
                  <td className="py-3 px-3 font-medium font-sans text-[#082827]">
                    <div className="font-bold text-xs">{localize(row.dimension)}</div>
                    <div className="text-[10px] text-[#5A7470] font-mono">{localize(row.unit)}</div>
                  </td>
                  <td className="py-3 px-3 text-[#5A7470]">{localize(row.lr)}</td>
                  <td className="py-3 px-3 text-[#5A7470]">{localize(row.rf)}</td>
                  <td className="py-3 px-3 text-[#5A7470]">{localize(row.xgb)}</td>
                  <td className="py-3 px-3 font-bold text-[#082827]">{localize(row.svm)}</td>
                  <td className="py-3 px-3 font-bold text-[#006766]">{localize(row.q_vqc)}</td>
                  <td className="py-3 px-3 text-right">
                    <span
                      className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-mono font-bold ${
                        isQuantumLeader
                          ? "bg-[#E6F7F4] text-[#006766] border border-[#00B489]/30"
                          : isClassicalLeader
                          ? "bg-[#F2F7F6] text-[#082827] border border-[#DFEBE8]"
                          : "bg-emerald-50 text-emerald-800 border border-emerald-200"
                      }`}
                    >
                      {localize(row.leading_family)}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="mt-4 pt-3 border-t border-[#DFEBE8] flex flex-col sm:flex-row items-start sm:items-center justify-between text-xs text-[#5A7470] gap-2">
        <span>{tKey("research.provenancePrefix")} {localize(provenance)}</span>
        <span className="font-mono text-[10.5px] font-bold text-[#006766] bg-[#E6F7F4] px-2 py-0.5 rounded-full border border-[#00B489]/20">
          {tKey("evidence.table.verifiedBadge")}
        </span>
      </div>
    </div>
  );
}
