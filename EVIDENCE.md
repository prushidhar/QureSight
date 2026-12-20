# QureSight — Requirement-to-Evidence Map (`EVIDENCE.md`)

> **Blind Evaluation Notice:** This file contains **zero** team names, member names, college names, or local user paths. All results come from real code executions on public, de-identified datasets (UCI WDBC, UCI CKD, UCI Cleveland Heart, PhysioNet MIT-BIH `mitdb v1.0.0`). Outputs are research/decision-support indicators — **not a medical diagnosis**.

- **Submission Package Artifacts** (Team Code: **`HWA26-5DKC`**):
  - **Repository Tag:** `phase2-final` (full commit history preserved)
  - **Documentation + Screenshots PDF:** `HWA26-5DKC_docs.pdf` (11 A4 pages, 2.19 MB, real embedded screenshots, inline SVG architecture diagram, zero PHI)
  - **Narrated Demo Video (4–6 min):** `HWA26-5DKC_demo.mp4` (**`04:23` / `263.13 s`**, 1280×720 H.264 + AAC, 5.90 MB)
  - **Code Archive:** `HWA26-5DKC_code.zip` (includes `.git/` history; excludes `node_modules`, `.venv`, `.next*`, `.env*`, `quresight.db*`, `Backend/data`, keys)
- **Quick Reference Docs:** [README.md](./README.md) · [docs/ARCHITECTURE_ONE_PAGE.md](./docs/ARCHITECTURE_ONE_PAGE.md) · [results/demo/nfr-test-suite.log](./results/demo/nfr-test-suite.log)

---

## Video Chapter Index (`HWA26-5DKC_demo.mp4`, Total `04:23`)

| # | Timestamp | Segment | Covers |
|---|-----------|---------|--------|
| 1 | `00:00–00:15` | Overview & Project Scope | Public data, open-source stack, non-diagnosis notice |
| 2 | `00:15–00:36` | System Architecture & Data Flow | Next.js 16 + FastAPI + CPU ML/QML + local-only AI/i18n |
| 3 | `00:36–00:53` | R1: CKD & Workspace Flow | CKD form/CSV, KDIGO/eGFR, 42× HTTP 422, 1-page PDF |
| 4 | `00:53–01:07` | R1: WDBC Breast Cancer Flow | 8-feature WDBC screening, drivers, collision-safe history |
| 5 | `01:07–01:26` | R2: 5-Fold Quantum vs Classical Table | 100% / 50% / 15% CV, honest classical lead & speedup |
| 6 | `01:26–01:45` | R2: Live Dual-Model Predictions | Real `cx_01` vs `transfinite_1` on identical WDBC row #0 |
| 7 | `01:45–02:09` | R3: MIT-BIH Highlighted Beats Plot | Record #233 crimson QRS segments, 97.09% held-out acc |
| 8 | `02:09–02:25` | R3: Beat Table, Metrics & PDF | Beat-by-beat table, 19/19 `.atr`, single-model PDF |
| 9 | `02:25–02:40` | R4: Wrong-Role 403 Enforcement | 4-role RBAC matrix, Clinician denied `/admin/*` |
| 10 | `02:40–02:50` | R4: Admin Account Approval Queue | Self-registered Doctor/Lab Tech `PENDING` → `403` until approved |
| 11 | `02:50–03:00` | R4: Live Zero-PHI Patient Registry | Metadata counts only, instant revoke → `403` |
| 12 | `03:00–03:14` | R4: Rate Limiting (HTTP 429) | `429` + `Retry-After`, bcrypt, `.env`-only, local-only AI |
| 13 | `03:14–03:23` | R4: Append-Only Audit Trail | DB triggers block `UPDATE`/`DELETE`, `phi_leaked: false` |
| 14 | `03:23–03:43` | R5: Telugu, 360px Mobile & Onboarding | 614 keys, 0px overflow, `axe=100%`, honest `te-IN` fallback |
| 15 | `03:43–04:04` | NFR: Performance & Automated Tests | 198.98 ms first req, 9.71 s batch-100, 93/93 (69.34% cov) |
| 16 | `04:04–04:23` | NFR: One-Command Setup & Caveats | `start-local.ps1`, Docker VT-x blocker, blind hygiene |

---

## R1 — Core Disease Modules & One-Page Clinician Report

| ID | Criterion | Status | Implementation File(s) | Automated Test(s) | Screenshot / Artifact | Video Time |
|----|-----------|--------|------------------------|-------------------|-----------------------|------------|
| R1.1 | CKD & WDBC Breast Cancer input form + CSV upload end-to-end | PASS | `Frontend/src/app/(app)/predict/chronic-kidney/page.tsx`, `Frontend/src/app/(app)/predict/breast-cancer/page.tsx`, `Backend/models_v1/ckd_pipeline.py`, `Backend/models_v1/cx_01_pipeline.py` | `Backend/tests/test_pipelines.py` (12/12) | [r1-ckd-dual-engine-result.png](./results/demo/r1-ckd-dual-engine-result.png), [r1-wdbc-dual-engine-result.png](./results/demo/r1-wdbc-dual-engine-result.png), [r1-clinician-workspace.png](./results/demo/r1-clinician-workspace.png) | `00:36–01:07` |
| R1.2 | Physiological range validation (≥10 invalid-range inputs rejected safely) | PASS | `Backend/app/api/routes/inference.py`, `Backend/app/schemas/screening.py` | `Backend/tests/test_mc2_validation.py` (**42/42** HTTP 422 rejections incl. 10 CKD + 10 WDBC + invalid ages) | [nfr-test-suite.log](./results/demo/nfr-test-suite.log) | `00:36–00:53` |
| R1.3 | Risk outputs, top contributing features & collision-safe history persistence | PASS | `Frontend/src/services/screening.service.ts`, `Frontend/src/app/(app)/doctor/page.tsx`, `Frontend/src/app/(app)/history/page.tsx`, `Backend/app/api/routes/screenings.py` | `Backend/tests/test_r4_security.py` (11/11); live two-clinician persistence check (`doc_a=2, doc_b=1`) | [r4-doctor-dashboard-history.png](./results/demo/r4-doctor-dashboard-history.png) | `00:53–01:07` |
| R1.4 | Shared 1-page clinician PDF download incorporating CKD, WDBC, and R3 ECG with non-diagnosis disclaimer | PASS | `Frontend/src/lib/pdfReportGenerator.ts` | Verified rendered PDFs on disk | [r1-ckd-clinician-report.pdf](./results/demo/r1-ckd-clinician-report.pdf), [r1-wdbc-clinician-report.pdf](./results/demo/r1-wdbc-clinician-report.pdf), [r3-ecg-clinician-report.pdf](./results/demo/r3-ecg-clinician-report.pdf) | `00:36–01:07`, `02:09–02:25` |

---

## R2 — Fair Quantum vs. Classical Small-Data Benchmark

| ID | Criterion | Status | Implementation File(s) | Automated Test(s) | Screenshot / Artifact | Video Time |
|----|-----------|--------|------------------------|-------------------|-----------------------|------------|
| R2.1 | Real PennyLane VQC simulator trained on identical feature set as classical baselines | PASS | `Backend/scripts/benchmark_small_data_cv.py`, `Backend/models_v1/transfinite_1_pipeline.py` | `Backend/tests/test_r2_small_data_benchmark.py` (5/5) | [small_data_cv_benchmark.json](./Backend/models_v1/artifacts_v1/small_data_cv_benchmark.json) | `01:07–01:26` |
| R2.2 | Leakage-safe 5-fold CV at 100%, 50%, 15% reporting accuracy, F1, and train time | PASS | `Backend/app/api/routes/benchmarks.py`, `Frontend/src/app/(app)/benchmarks/page.tsx` | `test_r2_small_data_benchmark.py::test_r2_cv_artifact_fairness_and_metrics` | [r2-cross-validation-table.png](./results/demo/r2-cross-validation-table.png) | `01:07–01:26` |
| R2.3 | Honest conclusion where quantum helps vs does not + stale-claim regression guards | PASS | `Backend/app/api/routes/benchmarks.py`, `Backend/app/api/routes/research.py`, `README.md` | `test_readme_no_unverified_qpu_or_stale_claims` (PASS) | [r2-cross-validation-table.png](./results/demo/r2-cross-validation-table.png) | `01:07–01:26` |
| R2.4 | Live classical vs VQC inference on identical input (real disagreement, zero mocks) | PASS | `Frontend/src/app/(app)/benchmarks/page.tsx` (`cx_01` vs `transfinite_1` on WDBC row #0) | `test_r2_live_classical_and_vqc_same_input` | [r2-live-model-predictions.png](./results/demo/r2-live-model-predictions.png) | `01:26–01:45` |

- **Measured Summary (`small_data_cv_benchmark.json`):** Classical leads mean accuracy and F1 on **all 6 splits** across WDBC (`8` canonical features, `N=569`) and Cleveland Heart (`4` shared PCA components, `N=303`). Winning classical baselines train **107×–2,010× faster** (`537×–2,010×` vs LogReg/SVM). On 4-PCA Cleveland Heart, the 4Q VQC exceeded tree baselines (RF/XGB) at 100% and 50% only. Simulator-only (`PennyLane default.qubit`); **no physical QPU job receipt claimed**.

---

## R3 — Public-Data PhysioNet MIT-BIH ECG Signal Module

| ID | Criterion | Status | Implementation File(s) | Automated Test(s) | Screenshot / Artifact | Video Time |
|----|-----------|--------|------------------------|-------------------|-----------------------|------------|
| R3.1 | Load real PhysioNet `mitdb v1.0.0` (360 Hz, ODC-By 1.0) records & `.atr` annotations via `wfdb` | PASS | `Backend/models_v1/ecg_signal/mitdb_loader.py`, `Backend/app/api/routes/ecg.py` | `Backend/tests/test_r3_ecg_signal.py` (7/7) incl. real record loader | [evaluation_report.json](./Backend/models_v1/artifacts_v1/ecg_mitdb/evaluation_report.json) | `01:45–02:09` |
| R3.2 | Beat detection (`NeuroKit2`) + patient-disjoint Normal-vs-Arrhythmia ≥85% held-out accuracy | PASS | `Backend/models_v1/ecg_signal/ecg_signal_pipeline.py` (`mitdb-rf-v1.0.0`, `hist_gb_k30`, seed `42`) | `test_r3_ecg_signal.py` (7/7); **97.09%** acc, `macro_f1=0.9223`, `roc_auc=0.9708`, CM `[[17470, 107], [469, 1780]]` | [r3-ecg-classification-report.png](./results/demo/r3-ecg-classification-report.png) | `01:45–02:25` |
| R3.3 | Interactive ECG plot highlighting abnormal beats distinctly from `.atr` reference track | PASS | `Frontend/src/components/predict/MitbihEcgSignalPanel.tsx`, `Frontend/src/app/(app)/predict/heart-disease/page.tsx` | Verified `19/19 (100%)` match vs `.atr` on Record #233 (`±100 ms`), `360px` `axe=100%` | [r3-ecg-abnormal-beats.png](./results/demo/r3-ecg-abnormal-beats.png) | `01:45–02:09` |
| R3.4 | Plugs into the same 1-page clinician PDF (single honest classical model, no fake QML) | PASS | `Frontend/src/components/predict/MitbihEcgSignalPanel.tsx`, `Frontend/src/app/(app)/history/page.tsx`, `Frontend/src/lib/pdfReportGenerator.ts` | `test_api_ecg_real_record_analyze_save_and_report_integration` | [r3-ecg-clinician-report.pdf](./results/demo/r3-ecg-clinician-report.pdf) | `02:09–02:25` |

- **Split & Provenance:** 24 cached non-paced `mitdb v1.0.0` records (paced `102, 104, 107, 217` excluded per AAMI EC57): **16 train records** (`37,272` beats) vs **8 unseen held-out test records** (`19,826` beats: `103, 116, 117, 202, 213, 223, 233, 234`). `RobustScaler` + `SelectKBest(30)` fit strictly inside training folds. Single-lead `MLII` beat classifier only — not an acute STEMI or 12-lead diagnostic device.

---

## R4 — 4-Role Access Control, Validation, Rate Limiting & Audit Trail

| ID | Criterion | Status | Implementation File(s) | Automated Test(s) | Screenshot / Artifact | Video Time |
|----|-----------|--------|------------------------|-------------------|-----------------------|------------|
| R4.1 | Server-side login & 4-role RBAC (`CLINICIAN`, `LAB_TECH`, `PATIENT`, `ADMIN`); wrong role → `403`; staff approval queue | PASS | `Backend/app/core/rbac.py`, `Backend/app/api/routes/auth.py`, `Backend/app/api/routes/admin.py`, `Frontend/src/app/admin/page.tsx`, `Frontend/src/app/(app)/lab/page.tsx`, `Frontend/src/app/(app)/patient/page.tsx` | `test_four_role_rbac_full.py` (6/6), `test_r4_rbac_security.py` (5/5), `test_r4_security.py` (11/11), `test_auth_security.py` (1/1) | [r4-clinician-admin-denied.png](./results/demo/r4-clinician-admin-denied.png), [r4-admin-account-approval.png](./results/demo/r4-admin-account-approval.png), [r4-admin-patient-registry.png](./results/demo/r4-admin-patient-registry.png) | `02:25–03:00` |
| R4.2 | Input validation (`422`/`400`/`413`) & live endpoint rate limiting returning `429` + `Retry-After` without crashing | PASS | `Backend/app/core/rate_limiter.py`, `Frontend/src/app/api/ai/*/route.ts`, `Frontend/src/app/api/chat/route.ts` | `test_r4_security.py` (`429` + malformed inputs), `test-r5-logic.mjs` (11/11 Next `/api/ai` guards) | [r4-rate-limit-429.png](./results/demo/r4-rate-limit-429.png) | `03:00–03:14` |
| R4.3 | `bcrypt` password hashing, `.env`-only secrets, zero PHI in APIs/logs, local-only AI & translation | PASS | `Backend/app/core/security.py`, `Backend/app/core/config.py`, `Frontend/src/contexts/LanguageContext.tsx`, `.env.example` | `test-r5-logic.mjs` (canary privacy tests); `git grep` blind/secret scan (`0` matches) | [nfr-test-suite.log](./results/demo/nfr-test-suite.log) | `03:00–03:14` |
| R4.4 | Append-only audit table (`audit_logs` + `admin_activity_logs`) with user, UTC time, action; admin-only view | PASS | `Backend/app/models/audit_log.py`, `Backend/app/models/admin_activity_log.py`, `Backend/app/services/audit_service.py`, `Backend/scripts/demo_r4_security.py` | `test_r4_rbac_security.py`, `test_r4_security.py` (`phi_leaked: false`, DB triggers block `UPDATE`/`DELETE`) | [r4-admin-audit-trail.png](./results/demo/r4-admin-audit-trail.png), [r4-admin-audit-event.png](./results/demo/r4-admin-audit-event.png) | `03:14–03:23` |

---

## R5 — English / Telugu / Hindi Accessibility, Voice, 360px Mobile & Onboarding

| ID | Criterion | Status | Implementation File(s) | Automated Test(s) | Screenshot / Artifact | Video Time |
|----|-----------|--------|------------------------|-------------------|-----------------------|------------|
| R5.1 | EN / TE / HI language switch with persistence, zero missing keys on main workflows | PARTIAL* | `Frontend/src/lib/i18n/translations.ts` (**614 keys**, 393 static `tKey()` refs), `Frontend/src/contexts/LanguageContext.tsx` | `npm run check:i18n` (**0 missing / 0 empty / 0 placeholder mismatch**) | [r5-telugu-result-and-voice-mobile-360px.png](./results/demo/r5-telugu-result-and-voice-mobile-360px.png) | `03:23–03:43` |
| R5.2 | Icon + text + screen-reader alerts; privacy-safe `te-IN`/`hi-IN` Web Speech API & user-gated buzzer | PARTIAL* | `Frontend/src/lib/i18n/voice.ts`, `Frontend/src/lib/sound.ts` | `Frontend/scripts/test-r5-logic.mjs` (11/11) | [r5-telugu-result-and-voice-mobile-360px.png](./results/demo/r5-telugu-result-and-voice-mobile-360px.png) | `03:23–03:43` |
| R5.3 | Usable at `360×800` with `0 px` horizontal overflow & accessibility score ≥90 (`0` critical/serious) | PASS* | `Frontend/src/app/**` responsive layouts | `results/e2e_a11y_report.json` (17 routes, `0 px` overflow, **`axe=100%`**, `0` critical/serious) + `/admin` 5 tabs + R3 ECG tab | [e2e_a11y_report.json](./results/e2e_a11y_report.json), [r5-telugu-onboarding-mobile-360px.png](./results/demo/r5-telugu-onboarding-mobile-360px.png) | `03:23–03:43` |
| R5.4 | First-run onboarding ≤5 localized steps, replayable anytime on `360px` | PASS | Onboarding tour component + Header **Guide** button | `test-r5-logic.mjs` (`<=5` steps, replayable) | [r5-telugu-onboarding-mobile-360px.png](./results/demo/r5-telugu-onboarding-mobile-360px.png), [r5-onboarding-replay-mobile-360px.png](./results/demo/r5-onboarding-replay-mobile-360px.png) | `03:23–03:43` |

---

## NFR — Performance, Automated Testing & One-Command Setup

| ID | Criterion | Status | Implementation File(s) | Measured Result / Evidence | Artifact | Video Time |
|----|-----------|--------|------------------------|----------------------------|----------|------------|
| NFR.1 | `< 2 s` per patient & `< 30 s` batch of 100 on real models | PASS | `Backend/scripts/benchmark_performance.py`, `Backend/app/main.py` (lifespan warm-up `3.28 s` + throttled `gc.collect()` every 20 requests) | Worst first request: **`198.98 ms`** · Worst steady-state p95: **`309.55 ms`** · Batch-100 (`c=4`): **`9.7139 s`** (`10.29 req/s`, `0` failures) · RSS `107.5→354.7→377.6 MB` | [performance_benchmark.json](./results/performance_benchmark.json), [nfr-performance-run.log](./results/demo/nfr-performance-run.log) | `03:43–04:04` |
| NFR.2 | Automated tests ≥60% coverage, single run command | PASS | `scripts/run-tests.ps1`, `Backend/pytest.ini`, `Backend/tests/*` | **`93 passed, 0 failed`** · **`69.34%` coverage** (`7,483` stmts) · `check:i18n` `614/393` · `test:unit` `11/11` · `tsc` `0` errors | [nfr-test-suite.log](./results/demo/nfr-test-suite.log) | `03:43–04:04` |
| NFR.3 | ≥1 end-to-end / integration test covering main flow | PASS | `Backend/tests/test_four_role_rbac_full.py`, `Backend/tests/test_r3_ecg_signal.py`, `Frontend/scripts/` E2E runner | Full lab→doctor→patient isolation + real MIT-BIH analyze/save/report + 17-route `360px` E2E | [e2e_a11y_report.json](./results/e2e_a11y_report.json), [nfr-test-suite.log](./results/demo/nfr-test-suite.log) | `03:43–04:04` |
| NFR.4 | One-command setup, `.env.example`, README run/env/test docs | PASS* | `scripts/start-local.ps1`, `docker-compose.yml`, `.env.example`, `README.md` | Native `start-local.ps1 -InitEnv -Install` clean-clone PASS; `docker compose config --quiet` PASS | [nfr-clean-start.log](./results/demo/nfr-clean-start.log), [README.md](./README.md) | `04:04–04:23` |

---

## Exact Measured Data Tables (Verbatim from Committed JSON Artifacts)

### R2 — 5-Fold Cross-Validation Results (`small_data_cv_benchmark.json`)

**WDBC Breast Cancer (8 canonical features, `N = 569`, PennyLane `default.qubit`):**

| Split | Model | Accuracy (%) | F1-Score | Train Time / Fold |
|-------|-------|--------------|----------|-------------------|
| 100% | Logistic Regression | 94.20 ± 1.59% | 0.9199 | 0.0045 s |
| 100% | SVM (RBF Kernel) | **94.73 ± 2.40%** | **0.9265** | **0.0029 s** |
| 100% | Random Forest | 93.85 ± 1.23% | 0.9170 | 0.1189 s |
| 100% | XGBoost | 93.85 ± 1.85% | 0.9171 | 0.0436 s |
| 100% | 8-Qubit PennyLane VQC (ZZ + Rot) | 92.80 ± 2.58% | 0.9008 | 5.8302 s |
| 50% | Logistic Regression | 93.85 ± 1.74% | 0.9148 | 0.0041 s |
| 50% | SVM (RBF Kernel) | 93.33 ± 2.94% | 0.9068 | 0.0016 s |
| 50% | Random Forest | 92.98 ± 2.14% | 0.9032 | 0.1149 s |
| 50% | XGBoost | **94.21 ± 1.91%** | **0.9206** | **0.0388 s** |
| 50% | 8-Qubit PennyLane VQC (ZZ + Rot) | 92.98 ± 2.69% | 0.9004 | 4.1379 s |
| 15% | Logistic Regression | **93.68 ± 2.58%** | **0.9155** | **0.0030 s** |
| 15% | SVM (RBF Kernel) | 92.45 ± 3.07% | 0.8951 | 0.0010 s |
| 15% | Random Forest | 91.92 ± 3.18% | 0.8892 | 0.1041 s |
| 15% | XGBoost | 90.52 ± 3.46% | 0.8691 | 0.0265 s |
| 15% | 8-Qubit PennyLane VQC (ZZ + Rot) | 90.34 ± 2.46% | 0.8649 | 2.8943 s |

**UCI Cleveland Heart Disease (4 shared PCA components, `N = 303`, PennyLane `default.qubit`):**

| Split | Model | Accuracy (%) | F1-Score | Train Time / Fold |
|-------|-------|--------------|----------|-------------------|
| 100% | Logistic Regression | **82.52 ± 8.06%** | **0.7946** | **0.0020 s** |
| 100% | SVM (RBF Kernel) | 80.52 ± 6.93% | 0.7629 | 0.0018 s |
| 100% | Random Forest | 78.53 ± 5.88% | 0.7315 | 0.1026 s |
| 100% | XGBoost | 78.87 ± 4.42% | 0.7562 | 0.0380 s |
| 100% | 4-Qubit PennyLane VQC (Angle + StronglyEntangling) | 81.53 ± 7.61% | 0.7822 | 1.3945 s |
| 50% | Logistic Regression | **83.84 ± 5.93%** | **0.8123** | **0.0025 s** |
| 50% | SVM (RBF Kernel) | 80.86 ± 7.37% | 0.7639 | 0.0012 s |
| 50% | Random Forest | 79.19 ± 5.10% | 0.7526 | 0.1053 s |
| 50% | XGBoost | 76.23 ± 5.92% | 0.7246 | 0.0338 s |
| 50% | 4-Qubit PennyLane VQC (Angle + StronglyEntangling) | 80.54 ± 7.17% | 0.7722 | 1.3429 s |
| 15% | Logistic Regression | 79.86 ± 9.62% | **0.7656** | 0.0021 s |
| 15% | SVM (RBF Kernel) | **80.19 ± 5.59%** | 0.7583 | **0.0010 s** |
| 15% | Random Forest | 80.17 ± 8.09% | 0.7526 | 0.0892 s |
| 15% | XGBoost | 76.54 ± 7.76% | 0.7169 | 0.0263 s |
| 15% | 4-Qubit PennyLane VQC (Angle + StronglyEntangling) | 78.55 ± 8.36% | 0.7427 | 1.2648 s |

### R3 — MIT-BIH Held-Out Metrics (`evaluation_report.json`, Seed `42`)

- **Per-Class Metrics (`19,826` unseen beats across `8` test records):**
  - `Normal (0)`: Precision `0.9739`, Recall `0.9939`, F1 `0.9838`, Support `17,577`
  - `Arrhythmia (1)`: Precision `0.9433`, Recall `0.7915`, F1 `0.8607`, Support `2,249`
  - Overall: **Accuracy `97.09%`**, Macro-F1 `0.9223`, Weighted-F1 `0.9698`, ROC-AUC `0.9708`, CM `[[17470, 107], [469, 1780]]`

| Held-Out Record | Total Beats | Normal Beats | Arrhythmia Beats | Accuracy (%) |
|-----------------|-------------|--------------|------------------|--------------|
| `#103` | 2,084 | 2,082 | 2 | 99.90% |
| `#116` | 2,396 | 2,287 | 109 | 99.62% |
| `#117` | 1,534 | 1,533 | 1 | 100.00% |
| `#202` | 2,135 | 2,061 | 74 | 96.25% |
| `#213` | 3,247 | 2,639 | 608 | 90.70% |
| `#223` | 2,605 | 2,045 | 560 | 95.59% |
| `#233` | 3,072 | 2,230 | 842 | 98.96% |
| `#234` | 2,753 | 2,700 | 53 | 98.69% |

### R5 — 17 Audited `360×800` Routes (`results/e2e_a11y_report.json`)

All **17/17 routes** scored **`axeRuleScorePct = 100`**, **`overflowPx = 0`**, **`criticalOrSeriousCount = 0`**, `hasMain = true`, `hasH1 = true`:
`/`, `/login`, `/register`, `/home`, `/doctor`, `/lab`, `/patient`, `/admin`, `/predict`, `/predict/chronic-kidney`, `/predict/breast-cancer`, `/predict/heart-disease`, `/benchmarks`, `/evidence-matrix`, `/vault`, `/history`, `/settings`.

### NFR — Latency, Warm-Up, Batch-100 & Memory (`results/performance_benchmark.json`)

- **Environment:** Windows 11, Python `3.14.3`, `12` CPUs, `15.67 GB` RAM · RSS: `107.5 MB` start → `354.7 MB` post warm-up → `377.6 MB` end
- **Startup Warm-Up:** `3,282.83 ms` total (`breast_cancer_cx_01`: `1,738.74 ms`, `breast_cancer_transfinite_1`: `1,184.90 ms`, `chronic_kidney`: `45.31 ms`, `cardiac_ecg_onnx_load`: `229.26 ms`, `0` errors)
- **Cold Unwarmed (pre-warm-up diagnostic):** Breast Cancer `cx_01` `1,868.14 ms`, CKD `1,255.42 ms`, Cardiac ECG ONNX `540.31 ms`
- **First Production Request (post warm-up):** Breast Cancer `cx_01` `79.70 ms`, `transfinite_1` **`198.98 ms`**, CKD `69.19 ms`, Cardiac ECG ONNX `127.49 ms` (all `< 2,000 ms`)

| Workload | n | Failures | p50 (ms) | p95 (ms) | Max (ms) | Throughput / Wall |
|----------|---|----------|----------|----------|----------|-------------------|
| Breast Cancer (`cx_01` + `transfinite_1`) | 20 | 0 | 105.16 | 213.40 | 338.52 | 8.95 req/s |
| Chronic Kidney Disease (Cls + 4Q VQC) | 20 | 0 | 57.52 | 115.23 | 239.86 | 14.11 req/s |
| 12-Lead ECG ONNX INT8 + 8Q VQC | 10 | 0 | 190.44 | 309.55 | 370.88 | 4.83 req/s |
| **Batch of 100 Mixed Patients (`c=4`)** | **100** | **0** | **361.42** | **509.92** | **618.14** | **`9.7139 s` (`10.29 req/s`)** |

---

## Honest Limitations & Environment Caveats (`*`)

| Area | Limitation | Mitigation / Disclosure |
|------|------------|-------------------------|
| **Quantum Hardware** | No physical IBM QPU job receipt is committed in this repository. | All committed QML metrics are local CPU `PennyLane default.qubit` simulations; IBM bridge is documented as optional/unverified. |
| **Docker Daemon** | Reference Windows host returns `"Virtualization support not detected"` when starting Docker Desktop. | `docker compose config --quiet` passes; Windows-native `scripts/start-local.ps1` provides verified clean-clone startup and stop cleanup. |
| **Telugu / Hindi TTS** | Reference Windows host ships `en-US` / `en-IN` TTS voices only (no `te-IN` / `hi-IN` pack). | App displays the honest localized text fallback instead of faking speech; Android Chrome/Edge or OS TTS packs speak natively. |
| **R5 Sub-Pages** | Secondary/legacy routes outside the core `tKey()` list rely on local allowlisted catalog lookup only. | Core routes (`/doctor`, `/lab`, `/patient`, `/predict`, `/predict/chronic-kidney`, `/history`, `/evidence-matrix`, `/vault`, `/settings`) use direct `tKey()`. |
| **Accessibility Tool** | Lighthouse CLI is not installed on the reference host. | Verified with `axe-core` WCAG 2.1 A/AA (`100%`, `0` critical/serious across 17 routes + `/admin` tabs + R3 ECG at `360×800`). |
| **npm Audit** | 4 high findings remain inside transitive `firebase@11.6.0 → @grpc/grpc-js`. | Zero Firestore/gRPC imports exist under `Frontend/src/`; non-breaking upgrades already reduced findings from 21 → 4. |
| **Git History Authorship** | Most commits on `main` were integrated through one primary account alongside contributor merges; commit author metadata is untouched to preserve full history. | Tracked files, `README.md`, `EVIDENCE.md`, `HWA26-5DKC_docs.pdf`, and `HWA26-5DKC_demo.mp4` are scrubbed of team, member, and college identifiers. |
