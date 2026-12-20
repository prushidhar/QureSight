# QureSight (SIH26139) — One-Page System Architecture

> **Clinical Safety & Scope Notice:** QureSight is a **free, open-source research and clinical decision-support prototype** evaluated exclusively on **public, de-identified datasets**. It is **not** a certified medical device (SaMD), does **not** issue a medical diagnosis, and requires **no** paid APIs or proprietary cloud keys to run locally.

---

## High-Level System Architecture

```mermaid
flowchart LR
    subgraph PublicData["Public Biomedical Data (Zero PHI)"]
        WDBC["WDBC Breast Cancer\n(N=569, 8 Features)"]
        CKD["UCI CKD Renal Panel\n(KDIGO / eGFR)"]
        Heart["UCI Cleveland Heart\n(N=303, 4 PCA)"]
        MITDB["PhysioNet MIT-BIH\nmitdb v1.0.0 (360 Hz, ODC-By 1.0)"]
    end

    subgraph Client["Next.js 16.5.3 Frontend (App Router, Port 3000)"]
        UI["Clinical Studios (R1/R3)\nBenchmarks (R2) • Role Portals (R4)"]
        I18N["Local-Only EN/TE/HI Catalog\n614 Keys • 5-Step Tour • 360px A11y"]
        PDF["One-Page Clinician PDF\n(jsPDF + Top Features + R3 ECG)"]
        NextAPI["Guarded Next.js API Routes\n/api/ai/* • /api/chat • /api/inference/*\n(Auth + Zod + Byte Limit + 20/min 429)"]
    end

    subgraph Backend["FastAPI Backend (Python 3.12, Port 8000)"]
        Sec["R4 Security & Middleware\nJWT + bcrypt • 4-Role RBAC\nRate Limiter (429) • AuditLog Triggers"]
        Val["Clinical Validation\n42 Range/Age Checks (HTTP 422)"]
        Warm["Lifespan Warm-Up\n(< 316 ms First Request)"]
        DB[("SQLite / PostgreSQL\nUsers • Screenings\nAppend-Only audit_logs +\nadmin_activity_logs")]
    end

    subgraph Engines["ML, Signal & Quantum Simulation Layer (Local CPU)"]
        Cls["Classical Baselines\nSVM-RBF • XGBoost • RF • LogReg\nONNX INT8 (Cardiac ECG)"]
        QML["PennyLane default.qubit\n8Q / 4Q VQC Simulator\n(Noiseless CPU — No QPU Receipt)"]
        ECG["R3 Signal Pipeline\nButterworth 0.5-40 Hz → NeuroKit2\nHistGB (97.09% Held-Out Acc)"]
    end

    OptQPU["Optional IBM Quantum Cloud Bridge\n(Unverified — User Token Only)"]

    PublicData --> UI
    PublicData --> Engines
    UI --> I18N
    UI --> PDF
    UI <--> NextAPI
    NextAPI <--> Sec
    UI <--> Sec
    Sec --> Val --> Warm
    Sec <--> DB
    Val --> Cls
    Val --> QML
    Val --> ECG
    QML -. "Optional, no committed receipt" .-> OptQPU
```

---

## Layer Responsibilities

| Layer | Key Files & Endpoints | Primary Guarantee |
| --- | --- | --- |
| **R1 Disease Intake & Report** | `/predict/chronic-kidney`, `/predict/breast-cancer`, `Frontend/src/lib/pdfReportGenerator.ts` (`downloadOnePageClinicianReport`) | Form + CSV upload, `42` automated HTTP `422` range/age rejections, dual-engine risk stratification, and **single-page clinician PDF** with top contributing features and `"Not a clinical diagnosis"` notice. |
| **R2 Quantum vs Classical** | `Backend/scripts/benchmark_small_data_cv.py`, `small_data_cv_benchmark.json`, `/benchmarks`, `GET /benchmarks/small-data-cv` | Zero-leakage 5-fold CV on identical features at `100%` / `50%` / `15%` training splits. **Honest result:** classical models lead on mean accuracy/F1 across both datasets and train `537×–2010×` faster; PennyLane `default.qubit` simulator only. |
| **R3 PhysioNet ECG Module** | `Backend/models_v1/ecg_signal/`, `MitbihEcgSignalPanel.tsx`, `GET /screenings/{id}/report` | Real `mitdb v1.0.0` `360 Hz` MLII recordings (paced records excluded per AAMI EC57). Record-disjoint `16` train / `8` held-out test patients (`19,826` beats): **`97.09%` accuracy** (`Macro-F1 0.9223`). Embeds into the **same** one-page clinician PDF via `ecgSignalContext`. |
| **R4 RBAC, Validation & Privacy** | `Backend/app/api/dependencies.py`, `routes/admin.py`, `core/rate_limiter.py`, `models/audit_log.py`, `models/admin_activity_log.py`, `Frontend/src/lib/nextApiGuards.ts` | Server-verified 4-role RBAC (`CLINICIAN`, `LAB_TECH`, `PATIENT`, `ADMIN`), staff **Account Approval queue** (`/admin/approvals`), **live zero-PHI Patient Registry** (`/admin/patient-registry`), ownership scoping, `bcrypt`, append-only `audit_logs` & `admin_activity_logs` (DB triggers, zero PHI), HTTP `429` + `Retry-After`, local-only AI/translation (zero outbound Gemini/Google Translate calls). |
| **R5 i18n, Voice & Mobile** | `Frontend/src/lib/i18n/translations.ts`, `voiceAndAudio.ts`, `OnboardingTour.tsx` | `614` EN/TE/HI catalog keys (`393` static `tKey()` refs), direct localization on `/predict/chronic-kidney`, `/predict`, `/history`, `/doctor`, `/lab`, `/patient`, `/evidence-matrix`, `/vault`, `/settings`; missing Indic voices show a localized text fallback rather than claiming speech played. Verified `0px` overflow and `axe=100%` at `360×800` across core & `/admin` views, with replayable 5-step tour. |
| **NFR Runtime & Setup** | `scripts/start-local.ps1`, `scripts/run-tests.ps1`, `docker-compose.yml`, `results/performance_benchmark.json` | Latest run (`4ddaa09`, `2026-12-20T05:18:16Z`) measured first-request worst at **`198.98 ms`**, worst p95 at **`309.55 ms`**, and batch-100 at **`9.7139 s`** (`<30 s` target, `0` failures). Unified suite verifies `92+` backend tests (`>=60%` coverage), `11` unit tests, `614` i18n keys, and `tsc`; production build compiles all `63` routes. |

### Recorded Demo Evidence

The 51.7-second production-build walkthrough and its screenshots were captured from local isolated demo accounts using public WDBC data and de-identified MIT-BIH record 233. It shows R1 reports, R2 metrics and live predictions, R3 highlighted beats, R4 authorization/rate limiting/audit, and the R5 Telugu mobile flow. The recording is silent: the reference host lacks `te-IN`/`hi-IN` speech voices, and the R5 screen shows the honest localized fallback.

- [Phase-2 demo video](../results/demo/phase2-demo.mp4)
- [R1 CKD result/report](../results/demo/r1-ckd-dual-engine-result.png) · [WDBC result/report](../results/demo/r1-wdbc-dual-engine-result.png)
- [R2 comparison table](../results/demo/r2-cross-validation-table.png) · [live predictions](../results/demo/r2-live-model-predictions.png)
- [R3 ECG overlay](../results/demo/r3-ecg-abnormal-beats.png) · [clinician report](../results/demo/r3-ecg-clinician-report.pdf)
- [R4 clinician denial](../results/demo/r4-clinician-admin-denied.png) · [429 response](../results/demo/r4-rate-limit-429.png) · [audit evidence](../results/demo/r4-admin-audit-trail.png)
- [R5 Telugu 360px result and voice fallback](../results/demo/r5-telugu-result-and-voice-mobile-360px.png)
- [NFR test output](../results/demo/nfr-test-suite.log) · [performance results](../results/demo/nfr-performance-benchmark.json) · [one-command startup checks](../results/demo/nfr-clean-start.log)
- [Capture metadata](../results/demo/capture-metadata.json) · [Capture script](../scripts/capture_phase2_demo.mjs)

---

## Essential Commands & Environment Variables

```powershell
# Pre-flight check (no secrets printed) & Docker-free native startup
powershell.exe -ExecutionPolicy Bypass -File .\scripts\start-local.ps1 -CheckOnly
powershell.exe -ExecutionPolicy Bypass -File .\scripts\start-local.ps1 -InitEnv -Install
powershell.exe -ExecutionPolicy Bypass -File .\scripts\start-local.ps1 -Stop

# Unified verification suite (backend pytest + >=60% coverage + i18n + unit + tsc)
powershell.exe -ExecutionPolicy Bypass -File .\scripts\run-tests.ps1

# Reproducible benchmarks & isolated R4 two-role demo
cd Backend
.\.venv\Scripts\python.exe scripts/benchmark_small_data_cv.py
.\.venv\Scripts\python.exe scripts/benchmark_performance.py --warmup 3 --samples 20 --concurrency 4 --output ../results/performance_benchmark.json
.\.venv\Scripts\python.exe scripts/demo_r4_security.py
```

- **Templates (placeholders only, never commit real `.env`):** `.env.example`, `Backend/.env.example`, `Frontend/.env.example` (`JWT_SECRET_KEY`, `DATABASE_URL`, `APP_ENV`, `ENABLE_STARTUP_WARMUP`, `RATE_LIMIT_INFERENCE_PER_MIN`, `NEXT_PUBLIC_API_URL`, optional `BOOTSTRAP_ADMIN_*`, optional `IBM_QUANTUM_TOKEN`).

---

## Known Limitations & Process Transparency

- **Execution Hardware:** All committed quantum metrics come from local CPU **PennyLane `default.qubit` statevector simulation**. No physical IBM QPU receipt or ZNE run is committed.
- **Host Blockers (Windows reference host):** Docker Desktop fails (`Virtualization support not detected`; `docker compose config --quiet` passes). Windows TTS provides `en-US`/`en-IN` voices only (no `te-IN`/`hi-IN` audio pack installed; localized text fallback verified).
- **Security Note:** `npm audit` retains `4` unreachable high findings (`firebase@11.6.0` → `@grpc/grpc-js`; no Firestore/gRPC imports in `Frontend/src/`). Next.js `/api/ai/*` rate limiting is in-memory per runtime instance.
- **Git Authorship Disclosure (Anonymized for Blind Evaluation):** Commit history on `main` is concentrated primarily in one contributor account (`>90%` of commits), with smaller merge/feature contributions from additional team accounts. No team-member names or fabricated commits are included.
