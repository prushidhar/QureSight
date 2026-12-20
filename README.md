# SIH26139

<div align="center">

# QureSight (SIH26139)

**A hybrid quantum–classical machine learning platform for early disease detection.**

Pioneering the intersection of Quantum Computing and Healthcare to deliver high-precision, explainable diagnostics.

[![Team Code](https://img.shields.io/badge/team%20code-HWA26--5DKC-006766)]()
[![Release Tag](https://img.shields.io/badge/tag-phase2--final-00B489)](./EVIDENCE.md)
[![Deployment](https://img.shields.io/badge/deployed_on-Vercel-black?logo=vercel)](https://quresight.vercel.app)
[![Python](https://img.shields.io/badge/backend-Python%203.12%2B-3776AB?logo=python&logoColor=white)]()
[![Next.js](https://img.shields.io/badge/frontend-Next.js%2016.5.3-black?logo=next.js&logoColor=white)]()
[![Qiskit](https://img.shields.io/badge/quantum-Qiskit%20%7C%20PennyLane-6929C4)]()
[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg)](LICENSE)

</div>

> **Grand Finale Blind Submission (`HWA26-5DKC` · tag `phase2-final`)** — Start with **[EVIDENCE.md](./EVIDENCE.md)** for the complete requirement-to-file/test/screenshot/video-timestamp map, **[docs/ARCHITECTURE_ONE_PAGE.md](./docs/ARCHITECTURE_ONE_PAGE.md)** for the architecture overview, **[SETUP.md](./SETUP.md)** for setup details, and the **[Acceptance Audit Matrix](#acceptance-audit-matrix-r2--r3--r4--r5--nfr)** below. Research decision-support prototype on public datasets only — **not a medical diagnosis**.
>
> **One-Command Run (Windows):** `powershell -ExecutionPolicy Bypass -File .\scripts\start-local.ps1 -InitEnv -Install` · **One-Command Test & Coverage:** `powershell -ExecutionPolicy Bypass -File .\scripts\run-tests.ps1` (`93/93` pytest, **`69.34%`** cov, `614` EN/TE/HI keys, `11/11` unit, `tsc` `0` errors) · **Docker Compose:** `cp .env.example .env && docker compose up --build` (config validated; see [Docker host caveat](#acceptance-audit-matrix-r2--r3--r4--r5--nfr)).

---

## Table of Contents

- [What is QureSight?](#what-is-quresight)
- [Blind Evaluation Evidence Map (`EVIDENCE.md`)](./EVIDENCE.md)
- [The Problem We're Solving](#the-problem-were-solving)
- [Our Approach](#our-approach)
- [Architecture](#architecture)
- [Tech Stack](#tech-stack)
- [Real Quantum Hardware — Our Strategy](#real-quantum-hardware--our-strategy)
- [Repository Structure](#repository-structure)
- [Getting Started](#getting-started)
- [Documentation Map](#documentation-map)
- [Problem Statement Reference](#problem-statement-reference)
- [Roadmap](#roadmap)
- [License](#license)
- [Acknowledgements](#acknowledgements)

---

## What is QureSight?

QureSight is a **research-grade software platform** that applies hybrid quantum-classical machine learning to the early detection of disease from biomedical data — starting with structured data such as genomic panels, electronic health records, and clinical tabular datasets, with a path toward imaging and multi-modal data as the platform matures.

Classical ML already does well on many diagnostic tasks. Where it struggles is high-dimensional, noisy, non-linear biomedical data — the kind where feature *interactions* matter as much as the features themselves. Quantum machine learning (QML) offers a theoretically interesting way to represent those interactions, through superposition and entanglement, but it's an open research question whether that theoretical promise translates into a practical diagnostic edge on real-world data with today's hardware.

**QureSight doesn't assume the answer. It's built to find it out, honestly, and to be useful either way.**

Rather than a single notebook that trains one quantum model on one dataset and reports one accuracy number, QureSight is a platform: a repeatable pipeline that ingests biomedical data, trains classical baselines and hybrid quantum-classical models side by side under identical conditions, benchmarks them with proper statistical rigor, and explains *why* each model made the prediction it made — for clinicians, judges, and future contributors alike.

## The Problem We're Solving

Classical machine learning models have achieved notable success in medical diagnosis, but they face real limitations on high-dimensional, noisy, complex biomedical data — genomics, medical imaging, electronic health records. Quantum machine learning offers a theoretically different way to represent that complexity via superposition and entanglement. Given current hardware constraints, a **hybrid quantum-classical approach** is the practical way to explore that potential while remaining runnable on today's simulators and near-term quantum devices.

That framing — direct from the SIH26139 problem statement — is also the honest research consensus: on standard tabular medical benchmarks, well-tuned classical models (XGBoost, tuned SVMs, deep nets) are hard to beat, and a fair few published QML results underperform their classical baselines. **The teams that pretend otherwise are the ones judges will see through first.** QureSight's differentiator is treating "does quantum help, and where?" as the actual research question the platform is built to answer — with instrumentation, not assertion.

## Our Approach

At a conceptual level, the platform is organized around five stages. These are the **design intent**, not a locked implementation — see [`docs/`](./docs) for the architecture and verification guides.

1. **Data ingestion & quantum-aware preprocessing** — load biomedical data, clean it, and prepare it for quantum encoding without destroying the non-linear structure quantum models are meant to exploit.
2. **Quantum representation selection** — rather than bolting on a fixed textbook circuit, evaluate how well a quantum feature space actually differs from the best classical kernel *before* committing compute to training one. If quantum and classical kernels are functionally equivalent on a given dataset, the platform should say so, not paper over it.
3. **Parallel hybrid training** — classical baselines (SVM, Random Forest, XGBoost, a feed-forward net) and quantum-enhanced models (quantum kernel SVM, variational quantum classifier, hybrid CNN→quantum head) trained on identical data splits, so comparisons are apples-to-apples.
4. **Explainability, for both sides** — standard SHAP/LIME for the classical models, plus quantum-native interpretability (which gates/qubits/feature-interactions actually drove a prediction) for the quantum models, shown side by side.
5. **Rigorous, honest benchmarking** — accuracy, sensitivity, specificity, AUC-ROC, and friends, with statistical significance testing (not "94.2% vs 93.8%, we win") and a plain report of where quantum helped, where it didn't, and why.

## Architecture

```mermaid
flowchart TB
    subgraph Client["Frontend — Next.js"]
        UI[Dashboard UI]
        Viz[Model & Explainability Views]
    end

    subgraph API["Backend — Python / FastAPI"]
        Ingest[Data Ingestion & Preprocessing]
        Screen[Quantum-Classical Kernel Screening]
        Train[Hybrid Training Engine]
        Explain[Explainability Engine]
        Bench[Benchmarking & Reporting]
    end

    subgraph Quantum["Quantum Execution Layer"]
        Sim["Simulators — PennyLane default.qubit (Verified), Qiskit Aer (Optional)"]
        HW["Optional IBM Quantum Cloud Bridge (Unverified — No Job Receipt)"]
    end

    subgraph Classical["Classical ML"]
        SK[scikit-learn / XGBoost]
        Torch[PyTorch]
    end

    Data[(Public Biomedical Datasets)] --> Ingest
    UI <--> API
    Viz <--> API
    Ingest --> Screen --> Train
    Train --> Sim
    Train -. "Optional user token only" .-> HW
    Train --> SK
    Train --> Torch
    Train --> Explain --> Bench
    Bench --> API
```

The frontend never talks to quantum hardware directly — it talks to the backend API, which owns the entire ML/quantum pipeline. This keeps the quantum execution layer swappable (verified noiseless simulator today; optional, unverified cloud QPU bridge tomorrow if a user supplies a token and captures a receipt) without touching the UI.

## Tech Stack

| Layer | Choice | Why |
|---|---|---|
| **Frontend** | Next.js 16 (App Router) + TypeScript | Modern, well-supported full-stack React framework; App Router is the current standard. See [`Frontend/README-Frontend.md`](./Frontend/README-Frontend.md). |
| **Styling / UI** | Tailwind CSS + shadcn/ui | Fast to build with, consistent, doesn't fight a hackathon timeline. |
| **Backend** | Python 3.12+ with FastAPI | Every serious quantum ML library is Python-native. One language end-to-end avoids cross-language serialization overhead. See [reasoning below](#why-python-only-not-a-hybrid-language-stack). |
| **Quantum ML** | PennyLane (verified primary simulator) + Qiskit / Qiskit Machine Learning (optional tooling) | PennyLane `default.qubit` powers all committed R2/NFR simulator benchmarks; Qiskit provides optional local transpilation estimates and cloud-bridge code (not verified on physical hardware in committed artifacts). |
| **Real hardware access** | IBM Quantum (Qiskit Runtime — optional, unverified code capability) | Optional user-token cloud bridge only (`aleph_1_pipeline.py`); **no physical QPU job receipt, QPU fine-tuning run, or ZNE artifact is committed in this repository** — see [below](#real-quantum-hardware--our-strategy). |
| **Classical ML** | scikit-learn, XGBoost, PyTorch | Industry-standard baselines; PyTorch pairs naturally with PennyLane's autodiff interface for hybrid models. |
| **Explainability** | SHAP, plus custom quantum-circuit attribution | Model-agnostic classical explainability; bespoke methods for interpreting quantum circuits. |
| **Data handling** | pandas, NumPy | Standard, boring, reliable. |
| **Testing** | pytest (backend) | Quantum correctness needs unit tests against known statevectors, not just "it ran." |

### Why Python-only, not a hybrid language stack?

This project is a **hybrid quantum-classical machine learning platform** — the "hybrid" describes the *algorithms* (part of the computation happens on a quantum circuit, part on classical hardware), not the *codebase*. Those are two different kinds of "hybrid," and it's worth being precise about which one we mean.

Every serious quantum computing SDK — Qiskit, PennyLane, Amazon Braket SDK, Cirq — is Python-first. There's no quantum ML ecosystem in another language that comes close for this kind of work. Introducing a second backend language (say, a Node.js API layer calling out to a Python quantum microservice) would add real complexity — two runtimes, network calls, serialization — for no benefit on a hackathon timeline, since FastAPI already gives us a modern, async, auto-documented API layer directly in the same language as the quantum/ML code. **One language, one process, less to break.** If the platform later needs to scale that way, splitting a service is a much easier problem to solve once the ML core actually works.

## Real Quantum Hardware — Our Strategy

> **Current Repository Evidence Status:** All committed quantum benchmarks in this repo (including R2 5-fold CV, legacy `TM-BVP`, and NFR latency measurements) were executed on local CPU **PennyLane `default.qubit` noiseless statevector simulation** — **simulator-only verified evidence**. Physical IBM Quantum / Eagle runs, QPU fine-tuning, and ZNE error mitigation are **optional, unverified code capabilities only**; **no physical QPU job receipt JSON is committed in this repository**.

- **Real QPUs have queue times and noise.** A live judging demo that depends on an IBM backend being free at that exact moment is a demo that can fail for reasons that have nothing to do with our work.
- **So: simulators (PennyLane's `default.qubit`, verified; Qiskit Aer, optional) are the fast, deterministic loop for development, debugging, and all live/interactive demos** — training, iterating, showing a judge a prediction on the spot.
- **Future hardware runs (unverified today)** can be executed using an optional user-supplied IBM token and captured as versioned job receipts before making any physical QPU, fine-tuning, or ZNE performance claim.

**Access path (external reference; not exercised in committed artifacts):** the [IBM Quantum Open Plan](https://quantum.cloud.ibm.com/) documents free access to superconducting QPUs (tiers/quotas vary over time), and IBM also offers **Classroom Accounts** for student teams. Full setup steps are in [`SETUP.md`](./SETUP.md); architecture details are in [`Backend/README-Backend.md`](./Backend/README-Backend.md). Always check current provider limits before relying on a quota or qubit figure.

## Repository Structure

```
QureSight/
├── Frontend/         # Next.js application
├── Backend/          # Python backend + quantum/classical ML pipeline
├── Models/           # Every model experiment — successful or failed — with its own folder
├── Plan/             # The project's living planning system (Queue / Working / Complete)
├── SETUP.md           # Full environment setup guide for new contributors
└── README.md          # You are here
```

Each folder that needs deeper explanation has its own README — see the [documentation map](#documentation-map) below.

## 🚀 Quick Start & Setup

You can test QureSight immediately via our live cloud deployment or run it locally in under 3 minutes:

> **Live Deployment (No Installation Needed):**  
> • **Frontend Station:** [https://quresight.vercel.app](https://quresight.vercel.app)  
> • **Backend API Docs (Swagger):** [https://quresight-backend.onrender.com/docs](https://quresight-backend.onrender.com/docs)

---

### Local Installation (Run in 3 Steps)

#### 1. Clone the Repository
```bash
git clone <repository-url>
cd QureSight
```

#### 2. Start the Python QML Backend
```bash
cd Backend

# Create & activate virtual environment
# Windows (PowerShell):
python -m venv .venv
.venv\Scripts\Activate.ps1

# Linux / macOS:
python3 -m venv .venv
source .venv/bin/activate

# Install dependencies & run API server
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```
> Backend runs at `http://localhost:8000`. Interactive Swagger API docs are at `http://localhost:8000/docs`.

#### 3. Start the Next.js Frontend (in a separate terminal)
```bash
cd Frontend
npm install
npm run dev
```
> Open [http://localhost:3000](http://localhost:3000) in your browser.

---

### Hardware Configuration (Verified Simulator vs Optional Cloud QPU Bridge)
* **Default & Verified Mode (Local CPU Simulator):** By default, all clinical pipelines run on local CPU (classical ML + PennyLane `default.qubit` noiseless simulation; post-warmup measured first-request latency `164.33–239.05 ms`, BC p95 `306.79 ms`, CKD p95 `168.57 ms` in `results/performance_benchmark.json`). No GPU or API tokens required.
* **Optional IBM Quantum Token Bridge (Unverified Code Capability — No Committed Receipt):** Users with their own IBM token can configure `Backend/.env` to invoke the optional cloud path (`aleph_1_pipeline.py`). **No physical IBM Eagle run receipt, QPU fine-tuning run, or ZNE mitigation artifact is committed in this repository:**
  ```env
  IBM_QUANTUM_TOKEN=your_ibm_quantum_api_token
  ```
  Or pass it dynamically via the API request payload. Full details in [`SETUP.md`](./SETUP.md).

## Documentation Map

| Document | What it's for |
|---|---|
| [`SETUP.md`](./SETUP.md) | Full local environment setup for new contributors |
| [`Frontend/README-Frontend.md`](./Frontend/README-Frontend.md) | Frontend structure, conventions, and how it talks to the backend |
| [`Backend/README-Backend.md`](./Backend/README-Backend.md) | Backend structure, the quantum/classical ML architecture, and API surface |

## Problem Statement Reference (SIH26139)

### Problem Statement: Hybrid Quantum Machine Learning Platform for Early Disease Detection

**Problem Statement ID:** SIH26139  
**Theme / Category:** MedTech / BioTech / HealthTech (Software)  
**Additional Information Regarding PS:** [Google Drive Official Reference](https://drive.google.com/file/d/1IbbUFML0d8J8VcpzS462Ye8RIvAB-qtp/view?usp=drive_link)

#### Background
Early and accurate detection of diseases significantly improves treatment outcomes and reduces healthcare costs. Classical machine learning models have achieved notable success in medical diagnosis; however, they often face limitations when dealing with high-dimensional, noisy, and complex biomedical data (e.g., genomics, medical imaging, and electronic health records).

Quantum machine learning (QML) offers the potential to capture intricate patterns through quantum superposition and entanglement. Due to current hardware constraints, a hybrid quantum-classical approach provides a practical pathway to leverage quantum advantages while remaining executable on existing quantum simulators and near-term quantum devices.

#### Description
This problem focuses on designing and developing a hybrid quantum machine learning platform for early disease detection. The platform will integrate classical pre-processing and feature engineering with quantum-enhanced learning models (such as quantum support vector machines, quantum neural networks, or variational quantum classifiers). It will be applied to biomedical datasets for the early identification of diseases (e.g., cancer, cardiovascular disorders, or neurological conditions). The system should support data ingestion, hybrid model training, prediction, explainability, and performance evaluation against purely classical baselines.

#### Objectives
- **Design a hybrid quantum-classical machine learning architecture** suitable for early disease detection.
- **Develop quantum-enhanced classification/regression models** that can process high-dimensional biomedical data.
- **Improve detection accuracy, sensitivity, and specificity** compared with classical machine learning baselines.
- **Ensure the platform is scalable, interpretable, and compatible** with near-term quantum hardware and simulators.
- **Incorporate data pre-processing, feature selection, and model explainability** modules.
- **Benchmark the hybrid approach against classical models** in terms of accuracy, computational efficiency, and generalization performance.

#### Expected Solution
A fully functional hybrid quantum machine learning software platform capable of performing early disease detection on real or benchmark biomedical datasets. The solution must include data handling pipelines, hybrid quantum-classical model implementation, training and inference workflows, performance evaluation, explainability features, and comprehensive documentation.

---

### Delivery Table (Expected Deliverables)

| S.No | Deliverable | Problem Statement Objective / Description | Key Components / Quantitative Metrics | QureSight Implementation & Status | Source Artifacts & Verification |
| :---: | :--- | :--- | :--- | :--- | :--- |
| **1** | **Data Pre-processing & Feature Engineering Module** | • Incorporate data pre-processing, feature selection, and handling of missing/noisy data.<br>• High-dimensional biomedical data encoding. | • `StandardScaler`, `QuantileTransformer`, `MinMaxScaler`<br>• Orthogonal PCA dimensionality reduction (fit inside train folds in R2/R3)<br>• Single-lead MIT-BIH Butterworth filtering (0.5–40 Hz)<br>• Tabular panels across Oncology, Cardiology, Hepatology, Neurology, Nephrology | **Delivered & Verified (Local Pipelines)**<br>• Leakage-safe per-fold preprocessing verified in R2 (`small_data_cv_benchmark.json`) and R3 (`evaluation_report.json`)<br>• Supports CSV upload and JSON API inputs | [`feature_scaler.joblib`](./Backend/models_v1/artifacts_v1/feature_scaler.joblib)<br>[`ecg_signal_pipeline.py`](./Backend/models_v1/ecg_signal/ecg_signal_pipeline.py)<br>[`ckd_pipeline.py`](./Backend/models_v1/ckd_pipeline.py) |
| **2** | **Hybrid Quantum-Classical Architecture** | • Design a hybrid quantum-classical machine learning architecture suitable for early disease detection.<br>• Compatible with near-term quantum hardware & simulators. | • Next.js `16.5.3` + FastAPI backend<br>• **Verified execution target:** PennyLane `default.qubit` noiseless statevector simulator<br>• Optional IBM Qiskit Runtime cloud bridge (`aleph_1_pipeline.py`) — **unverified code capability, no committed job receipt**<br>• `AngleEmbedding` / `ZZ` feature maps & Adaptive Shannon Entropy Router | **Delivered (Simulator Verified; Cloud QPU / ZNE Unverified)**<br>• Post-warmup local CPU first request: `69.19–198.98 ms` (`213.40 ms` BC p95, `9.7139 s` batch-100; `results/performance_benchmark.json`)<br>• IBM Eagle execution, QPU fine-tuning, and ZNE are **theoretical / unverified** (no committed job receipt JSON) | [`adaptive_router.py`](./Backend/models_v1/adaptive_router.py)<br>[`transfinite_1_pipeline.py`](./Backend/models_v1/transfinite_1_pipeline.py)<br>[`aleph_1_pipeline.py`](./Backend/models_v1/aleph_1_pipeline.py) |
| **3** | **Quantum Machine Learning Models** | • Develop quantum-enhanced classification models that process high-dimensional biomedical data.<br>• Variational Quantum Classifiers (VQC), Quantum SVM, or QNN. | • **8-Qubit VQC (WDBC):** `ZZ + Rot` / `StronglyEntanglingLayers` (noiseless simulator)<br>• **4-Qubit VQC (Cleveland / CKD / HCV):** `AngleEmbedding + StronglyEntanglingLayers` / Ring-CNOT<br>• **6-Qubit CXR & 2-Qubit ILPD VQCs:** single-model summaries only (**no matched baseline JSON**; CXR `94.92%` / `0.9892` AUROC; ILPD `59.52%` / `0.6837` AUROC — legacy `73.8%` unverified)<br>• **Classical Baselines:** SVM-RBF, XGBoost, Random Forest, Logistic Regression, MIT-BIH `hist_gb_k30` (`97.09%`), ECG-image `ResNet-18` (`66.67%` holdout, leakage unverified) | **Delivered (Simulator Only; No Quantum Win Claimed)**<br>• Continuous Pauli-Z expectation readouts $\langle Z_i \rangle$<br>• R2 5-fold CV finds classical models lead on mean accuracy/F1 & winning classical trains `107×–2,010×` faster (`537×–2,010×` vs LogReg/SVM)<br>• Legacy cardiac `89.2%` / `+6.7%` claims removed (no artifact) | [`transfinite_1_pipeline.py`](./Backend/models_v1/transfinite_1_pipeline.py)<br>[`cardiac_benchmark_report.json`](./Backend/models_v1/heart_v1/artifacts/cardiac_benchmark_report.json)<br>[`ckd_pipeline.py`](./Backend/models_v1/ckd_pipeline.py) |
| **4** | **Prediction & Early Risk Stratification Module** | • Improve detection accuracy, sensitivity, and specificity compared with classical baselines.<br>• Early risk stratification and disease probability scores. | • Calibrated Continuous Risk Score (0–100)<br>• International Academy of Cytology (IAC) standardized tiers (Categories 2–5)<br>• KDIGO 2024 Renal Staging (Stages G1–G5) + CKD-EPI $eGFR$ calculation<br>• Acute ST-elevation Myocardial Infarction (STEMI Code Red STAT protocol)<br>• Threshold tuning for maximum sensitivity | **Delivered (Simulator/Local Verified)**<br>• Legacy `TM-BVP` WDBC artifact (`benchmark_report.json`, simulator-only): **SVM-RBF sensitivity `96.21 ± 3.56%`**, XGBoost `92.48 ± 5.40%`, RandomForest `93.41 ± 5.43%`, 8Q VQC `80.19 ± 1.20%` (prior ungrounded `99.1%` removed)<br>• Fair 5-fold CV at 100%/50%/15% shows classical baselines lead on shared features (see [R2 Audit](#r2--quantum-vs-classical-small-data-comparison-5-fold-cv)) | [`risk_stratification_engine.py`](./Backend/models_v1/risk_stratification_engine.py)<br>[`benchmark_report.json`](./Backend/models_v1/artifacts_v1/benchmark_report.json)<br>[`inference.py`](./Backend/app/api/routes/inference.py) |
| **5** | **Explainability & Model Interpretability Module (XAI)** | • Ensure the platform is interpretable and clinician-auditable.<br>• Model explainability for both classical and quantum paradigms. | • **Quantum Gate Saliency:** central-difference parameter perturbation sensitivity<br>• **Classical SHAP / Importances:** feature attribution breakdowns<br>• **One-page clinician report & MIT-BIH beat overlay**<br>• Research/demo disclaimer (not a medical diagnosis) | **Delivered (Research/Demo Scope — Not Clinically Validated)**<br>• Feature attributions displayed side by side for classical and VQC outputs<br>• Integrated with R3 ECG waveform report generation | [`explainability/page.tsx`](./Frontend/src/app/%28app%29/explainability/page.tsx)<br>[`pdfReportGenerator.ts`](./Frontend/src/lib/pdfReportGenerator.ts) |
| **6** | **Performance Benchmarking & Validation Suite** | • Benchmark the hybrid approach against classical models in terms of accuracy, computational efficiency, and generalization. | • **R2 5-fold CV (`small_data_cv_benchmark.json`):** WDBC (`569`, `8` shared features) & UCI Cleveland Heart (`303`, `4` shared PCA features) at `100%`, `50%`, `15%` splits<br>• **Legacy `TM-BVP` full-data WDBC artifact (`benchmark_report.json`, simulator-only):** SVM-RBF `98.24 ± 0.96%` (`0.9954 ± 0.0055` AUROC) vs 8Q VQC `87.87 ± 0.85%` (`0.9850 ± 0.0060`), McNemar `p=7.66e-8`<br>• **Honest R2 finding:** classical baselines outperform PennyLane VQCs on mean CV accuracy/F1 across all tested splits and winning classical trains `107×–2,010×` faster (`537×–2,010×` vs LogReg/SVM) | **Delivered & Verified (Simulator Only; No QPU Receipt)**<br>• Classical SVM-RBF (`100%` WDBC 8-feat): `94.73%` acc, `0.9265` F1 vs VQC `92.80%` acc, `0.9008` F1 (`p=0.2392`)<br>• Measured JSON committed & served via `/benchmarks/small-data-cv` | [`benchmarks/page.tsx`](./Frontend/src/app/%28app%29/benchmarks/page.tsx)<br>[`benchmark_small_data_cv.py`](./Backend/scripts/benchmark_small_data_cv.py)<br>[`small_data_cv_benchmark.json`](./Backend/models_v1/artifacts_v1/small_data_cv_benchmark.json)<br>[`benchmark_report.json`](./Backend/models_v1/artifacts_v1/benchmark_report.json) |
| **7** | **Software Platform / Interactive Prototype** | • A fully functional hybrid quantum machine learning software platform.<br>• User interface, dataset upload, evaluation dashboard, result visualization. | • **Frontend:** Next.js `16.5.3` (App Router, Turbopack, React 19, Tailwind CSS, `63` compiled routes)<br>• **Backend:** Python `3.12` FastAPI server with async SQLAlchemy + R4 4-role RBAC<br>• **Clinical Studios + R3 MIT-BIH ECG + R5 EN/TE/HI i18n, onboarding, 360px layout**<br>• Automated PDF report generator | **Delivered & Verified (Local Stack & Build)**<br>• `next build` `63/63` routes, `17/17` routes `360px` `axe=100%` (`0` violations)<br>• One-command Windows-native launcher (`scripts/start-local.ps1`); Docker daemon host-blocked | [`Frontend/src/app/(app)/`](./Frontend/src/app/%28app%29/)<br>[`pdfReportGenerator.ts`](./Frontend/src/lib/pdfReportGenerator.ts)<br>[`start-local.ps1`](./scripts/start-local.ps1) |
| **8** | **Comprehensive Documentation & Verification Package** | • Complete documentation, reproducibility, and deployment instructions.<br>• Security & privacy controls for research prototype. | • Reproducible R2/R3/R4/R5/NFR scripts & acceptance matrix<br>• Append-only `audit_logs` + `admin_activity_logs`, `bcrypt`, shared DB/Redis rate limiter<br>• Automated suite: **`93/93` pytest (`69.34%` coverage), `614` i18n keys (`393` `tKey()` refs), `11/11` R4/R5 unit, `tsc` `0` errors** | **Delivered & Verified (Research/Demo — Not Certified SaMD/HIPAA)**<br>• `0` real secrets in tracked files (`IBM_QUANTUM_TOKEN` placeholders only); no patient PHI in audit logs, live admin patient registry, or translation APIs<br>• Host blockers honestly documented below | [`README.md`](./README.md)<br>[`docs/R4_SECURITY_DEMO.md`](./docs/R4_SECURITY_DEMO.md)<br>[`run-tests.ps1`](./scripts/run-tests.ps1) |


---

## Roadmap & Implementation Status

- [x] Finalize datasets and disease targets for MVP (`WDBC`, `Cleveland Heart`, and R3 `MIT-BIH mitdb v1.0.0` have committed benchmark JSONs; `PTB-XL` and `UCI HCV` have no committed paired CV JSON)
- [x] Data ingestion + quantum-aware preprocessing pipeline
- [x] Classical baseline models trained and benchmarked (legacy `TM-BVP` artifact `benchmark_report.json`: SVM-RBF `98.24 ± 0.96%`, `0.9954 ± 0.0055` AUROC; XGBoost `95.61 ± 1.84%`; see [R2 Audit](#r2--quantum-vs-classical-small-data-comparison-5-fold-cv) for shared-feature 5-fold CV)
- [x] Quantum-classical kernel screening metric logged (`benchmark_report.json`: Huang et al. $s_K = 2.0790$ — heuristic only, **not** proof of empirical quantum advantage)
- [x] Hybrid quantum models run on noiseless simulator (`8`-Qubit WDBC & `4`-Qubit Cleveland/CKD/HCV VQCs on `default.qubit`; `heart_v2` ONNX `ResNet-34 + 8Q VQC` runtime model has **no committed holdout comparison JSON**)
- [x] Explainability layer (Classical SHAP attributions)
- [x] Explainability layer (Quantum-native gate rotation saliency & Grad-CAM lead localization — research/demo scope)
- [ ] Real QPU validation, QPU fine-tuning & ZNE receipt (optional user-token cloud bridge exists in code; no verified IBM Quantum Eagle job receipt or ZNE run artifact is committed)
- [x] Frontend dashboard (data → inference → risk stratification → explainability → comparative observatory)
- [x] End-to-end functional verification on core R2/R3/R4/R5/NFR paths (offline/archival fallbacks explicitly labeled)
- [x] SIH26139 submission readiness (research/demo scope; physical QPU receipt, Docker daemon host blocker, and Indic OS TTS voices remain open caveats)

---

## Scientific & Architectural Foundations

QureSight's core algorithms were custom engineered for SIH26139, grounded in peer-reviewed quantum machine learning literature:

1. **Adaptive Clinical Model Router & Shannon Entropy Arbitration**
   - **Dynamic Dispatch Algorithm:** Custom routing mechanism evaluating classical and quantum predictive probabilities against Shannon entropy $H(p) = -p\log_2(p) - (1-p)\log_2(1-p)$, confidence margins, and NISQ execution latency trade-offs.
   - **Hepatology Serum Chemistry Panel:** 12-feature liver biomarker panel (Age, Sex, ALB, ALP, ALT, AST, BIL, CHE, CHOL, CREA, GGT, PROT) coupled to a 4-qubit ring-CNOT PennyLane VQC with differentiable latent sensitivity gradients.
   - **Scarce-Data Fair Cross-Validation Benchmarking:** Subsampled clinical cohort 5-fold CV at `100%`, `50%`, and `15%` training data on identical shared features (`Backend/scripts/benchmark_small_data_cv.py`). Measured results show classical models lead in mean CV accuracy, F1, and training speed across every tested split — the VQC is used only as a secondary cross-check / research baseline, not claimed superior.

2. **Multi-Disease Variational Quantum Circuits & Geometric Difference**
   - **Quantum Circuit Topology:** 8-Qubit and 4-Qubit `AngleEmbedding` paired with `StronglyEntanglingLayers` (up to 3 layers) and Pauli-Z expectation measurements on PennyLane `default.qubit` (**simulator-only verified evidence**; no committed IBM QPU execution, fine-tuning, or ZNE receipt).
   - **Latent Space Preprocessing Pipeline:** Standardized `StandardScaler` $\to$ `PCA` $\to$ `MinMaxScaler([-\pi, \pi])` projection preserving orthogonal variance while fitting within near-term NISQ qubit constraints.
   - **Geometric Difference Metric (Legacy `TM-BVP` Artifact):** `Backend/models_v1/artifacts_v1/benchmark_report.json` logs Huang et al. (Nature Communications 2021) $s_K = 2.0790$ (above the $1.2$ heuristic threshold). This is a **kernel-geometry diagnostic only — NOT proof of empirical quantum advantage**: in the same artifact, SVM-RBF achieves `98.24 ± 0.96%` vs 8-Qubit VQC `87.87 ± 0.85%` (McNemar $\chi^2 = 28.89$, $p = 7.66 \times 10^{-8}$).
   - **Dataset & Artifact Provenance:**
     - **WDBC** (`569` cases): `small_data_cv_benchmark.json` (R2 5-fold CV, 8 shared features) and legacy `TM-BVP` `benchmark_report.json` (`SVM-RBF 98.24%` vs `8Q VQC 87.87%`).
     - **UCI Cleveland Heart** (`303` cases): `small_data_cv_benchmark.json` (R2 5-fold CV, 4-PCA shared features).
     - **PhysioNet MIT-BIH** (`mitdb v1.0.0`, 24 cached records): `ecg_mitdb/evaluation_report.json` (R3, `97.09%` held-out beat accuracy).
     - **Kaggle `ecg-image`**: `heart_v1/artifacts/cardiac_benchmark_report.json` (`ResNet-18`, `100.0%` test w/ leakage unverified, `66.67%` holdout on `180` images; no quantum ECG-image benchmark JSON).
     - **CheXpert Cardiomegaly CXR** (`cxr/metrics_summary.json`: `94.92%`, `0.9892` AUROC) & **ILPD Liver** (`liver_ilpd/metrics_summary.json`: `59.52%`, `0.6837` AUROC): **single-model summaries only — no matched classical baseline JSON**.
     - **`PTB-XL` / `UCI HCV`**: referenced in code/docs only; **no committed paired CV benchmark JSON**.

---

## License

This project is licensed under the **Apache License 2.0**. This allows for permissive use, modification, and distribution while providing explicit patent protections, in alignment with Smart India Hackathon 2026 guidelines.

## Acknowledgements

- **Egreen Quanta** — for posing Problem Statement 3 (SIH26139).
- **Smart India Hackathon 2026** — [sih.gov.in](https://sih.gov.in)
- The **Qiskit** and **PennyLane** quantum computing research communities.
- Public biomedical dataset providers: UCI Machine Learning Repository, PhysioNet (PTB-XL), and Cleveland Clinic Foundation.

---

*Open-source clinical decision-support prototype — blind evaluation submission.*

---

## R2 — Quantum vs. Classical Small-Data Comparison (5-Fold CV)

Reproducible script: [`Backend/scripts/benchmark_small_data_cv.py`](./Backend/scripts/benchmark_small_data_cv.py) | Artifact: [`small_data_cv_benchmark.json`](./Backend/models_v1/artifacts_v1/small_data_cv_benchmark.json) (`generated_at_utc: 2026-12-19T06:08:32Z`, simulator: **PennyLane `default.qubit`** with PyTorch `backprop` + `LogisticRegression` readout) | UI: `/benchmarks` (tab 1, backed by `GET /benchmarks/small-data-cv` and `GET /benchmarks/summary`).

### Protocol (Zero-Leakage Shared Features)
- **Breast Cancer Wisconsin (WDBC, `N=569`, 8 canonical morphometry features):** `StandardScaler` (classical) and `QuantileTransformer + MinMaxScaler([0.12, π/2-0.12])` (8-qubit `ZZ + Rot` PennyLane VQC) are fit strictly inside each fold's training subsample (`100%` ≈ `455`, `50%` ≈ `227`, `15%` ≈ `68`), evaluated on the full held-out `~114`-sample fold.
- **UCI Cleveland Heart (`N=303`, 13 features → 4 shared PCA components):** `StandardScaler + PCA(4)` is fit strictly inside each fold's training subsample (`100%` ≈ `242`, `50%` ≈ `121`, `15%` ≈ `36`) and passed identically to all classical models and the 4-qubit `RX + StronglyEntanglingLayers` VQC (`MinMaxScaler([0.15, π-0.15])`).

### Measured 5-Fold CV Summary (Accuracy % ± SD | F1 ± SD | Train Time / Fold)

#### 1. WDBC — 8 Canonical Features
| Split | Model | Accuracy (%) | F1-Score | Train Time (s) |
| --- | --- | ---: | ---: | ---: |
| **100%** (`~455` train) | Logistic Regression | `94.20 ± 1.59` | `0.9199 ± 0.0261` | `0.0045` |
| **100%** | **SVM (RBF)** *(best cls)* | **`94.73 ± 2.40`** | **`0.9265 ± 0.0348`** | **`0.0029`** |
| **100%** | Random Forest | `93.85 ± 1.23` | `0.9170 ± 0.0147` | `0.1189` |
| **100%** | XGBoost | `93.85 ± 1.85` | `0.9171 ± 0.0252` | `0.0436` |
| **100%** | 8-Qubit PennyLane VQC | `92.80 ± 2.58` | `0.9008 ± 0.0363` | `5.8302` (`2010.4×` slower) |
| **50%** (`~227` train) | Logistic Regression | `93.85 ± 1.74` | `0.9148 ± 0.0278` | `0.0041` |
| **50%** | SVM (RBF) | `93.33 ± 2.94` | `0.9068 ± 0.0420` | `0.0016` |
| **50%** | Random Forest | `92.98 ± 2.14` | `0.9032 ± 0.0305` | `0.1149` |
| **50%** | **XGBoost** *(best cls)* | **`94.21 ± 1.91`** | **`0.9206 ± 0.0271`** | **`0.0388`** |
| **50%** | 8-Qubit PennyLane VQC | `92.98 ± 2.69` | `0.9004 ± 0.0421` | `4.1379` (`106.6×` slower) |
| **15%** (`~68` train) | **Logistic Regression** *(best cls)* | **`93.68 ± 2.58`** | **`0.9155 ± 0.0322`** | **`0.0030`** |
| **15%** | SVM (RBF) | `92.45 ± 3.07` | `0.8951 ± 0.0478` | `0.0010` |
| **15%** | Random Forest | `91.92 ± 3.18` | `0.8892 ± 0.0455` | `0.1041` |
| **15%** | XGBoost | `90.52 ± 3.46` | `0.8691 ± 0.0505` | `0.0265` |
| **15%** | 8-Qubit PennyLane VQC | `90.34 ± 2.46` | `0.8649 ± 0.0399` | `2.8943` (`964.8×` slower) |

#### 2. UCI Cleveland Heart — 4 Shared PCA Components
| Split | Model | Accuracy (%) | F1-Score | Train Time (s) |
| --- | --- | ---: | ---: | ---: |
| **100%** (`~242` train) | **Logistic Regression** *(best cls)* | **`82.52 ± 8.06`** | **`0.7946 ± 0.1091`** | **`0.0020`** |
| **100%** | SVM (RBF) | `80.52 ± 6.93` | `0.7629 ± 0.0954` | `0.0018` |
| **100%** | Random Forest | `78.53 ± 5.88` | `0.7315 ± 0.0889` | `0.1026` |
| **100%** | XGBoost | `78.87 ± 4.42` | `0.7562 ± 0.0638` | `0.0380` |
| **100%** | 4-Qubit PennyLane VQC | `81.53 ± 7.61` | `0.7822 ± 0.0990` | `1.3945` (`697.2×` slower) |
| **50%** (`~121` train) | **Logistic Regression** *(best cls)* | **`83.84 ± 5.93`** | **`0.8123 ± 0.0789`** | **`0.0025`** |
| **50%** | SVM (RBF) | `80.86 ± 7.37` | `0.7639 ± 0.1143` | `0.0012` |
| **50%** | Random Forest | `79.19 ± 5.10` | `0.7526 ± 0.0814` | `0.1053` |
| **50%** | XGBoost | `76.23 ± 5.92` | `0.7246 ± 0.0960` | `0.0338` |
| **50%** | 4-Qubit PennyLane VQC | `80.54 ± 7.17` | `0.7722 ± 0.1002` | `1.3429` (`537.2×` slower) |
| **15%** (`~36` train) | Logistic Regression | `79.86 ± 9.62` | `0.7656 ± 0.1199` | `0.0021` |
| **15%** | **SVM (RBF)** *(best cls)* | **`80.19 ± 5.59`** | **`0.7583 ± 0.0784`** | **`0.0010`** |
| **15%** | Random Forest | `80.17 ± 8.09` | `0.7526 ± 0.1155` | `0.0892` |
| **15%** | XGBoost | `76.54 ± 7.76` | `0.7169 ± 0.1131` | `0.0263` |
| **15%** | 4-Qubit PennyLane VQC | `78.55 ± 8.36` | `0.7427 ± 0.1055` | `1.2648` (`1264.8×` slower) |

- **Where quantum helps (honest):** On **neither** dataset did the VQC outperform the best classical baseline at `100%`, `50%`, or `15%`. On the noisier 4-PCA Cleveland Heart panel, the 4-qubit VQC placed above tree baselines (`Random Forest`/`XGBoost`) at `100%` (`81.53%` vs `78.53%`/`78.87%`) and `50%` (`80.54%` vs `79.19%`/`76.23%`), and at `15%` WDBC (`90.34%` vs XGB `90.52%`) it was close, serving only as a secondary cross-check / discordant-case auditor.
- **Where quantum does NOT help:** WDBC `15%` (`-3.34%` vs LogReg, `p=0.0303`, **Classical Leads**), Heart `50%` (`-3.30%` vs LogReg, `p=0.0111`, **Classical Leads**), WDBC `100%`/`50%` and Heart `100%`/`15%` (all negative deltas, `p ≥ 0.159`), and simulation training is **`537×–2010×` slower** than the winning classical model.
- **Method caveat:** Uses noiseless PennyLane `default.qubit` statevector simulation with PyTorch `backprop` (not noisy shot-based QPU hardware).
- **Verified live predictions (isolated temp DB, real dataset row #0):**
  - WDBC #0 (ground truth: `Malignant`): Classical `cx_01` → **`Malignant`** (`93.38%` prob, `31.25 ms`); Quantum `transfinite_1` → **`Benign`** (`28.69%` prob, `71.31%` conf, `INDETERMINATE / BORDERLINE`, `<Z>=0.1195`, `123.31 ms`).
  - Cleveland Heart #0 (`raw target=1` = `No CAD` by `oldpeak` polarity): Classical `RF+LR` → **`No CAD`** (`0.2467` CAD prob, `0.5066` conf, `14.87 ms`); Quantum `4-Qubit VQC` → **`No CAD`** (`0.2906` CAD prob, `0.4187` conf, `31.18 ms`).

---

## R3 — Public-Data PhysioNet MIT-BIH ECG Signal Module

### Data Provenance & Subset Protocol
- **Dataset:** PhysioNet MIT-BIH Arrhythmia Database (`mitdb v1.0.0`, `https://physionet.org/content/mitdb/1.0.0/`), Open Data Commons Attribution License v1.0 (**ODC-By 1.0**).
- **Sampling & Lead:** 360 Hz, 11-bit over 10 mV range, primary modified limb lead II (`MLII`, fallback channel 0).
- **Exclusion Rule (AAMI EC57):** Paced records (`102`, `104`, `107`, `217`) and non-beat/paced annotation symbols are excluded.
- **Record-Disjoint Cohort (24 Curated Patients):**
  - **16 Training Records:** `100, 101, 105, 106, 108, 113, 115, 118, 119, 200, 205, 209, 210, 215, 221, 230` (`37,272` beats: `34,033` Normal, `3,239` Arrhythmia).
  - **8 Disjoint Held-Out Test Records:** `103, 116, 117, 202, 213, 223, 233, 234` (`19,826` beats: `17,577` Normal, `2,249` Arrhythmia). Beats from the same patient/record never appear across splits.
- **Binary Label Mapping:** `0 = Normal` (`N, L, R, e, j`), `1 = Arrhythmia / Ectopic` (`A, a, J, S, V, E, F`).
- **Signal Processing & Anti-Leakage:** Zero-phase `0.5–40.0 Hz` 4th-order Butterworth bandpass -> NeuroKit2 R-peak detection (`nk.ecg_peaks`, strictly signal-only; `.atr` annotations are never read during detection/prediction) -> 36 record-local unsupervised features -> `RobustScaler` + `SelectKBest` (`k=30`) + `HistGradientBoostingClassifier` (`mitdb-rf-v1.0.0`) fit strictly inside training folds.
- **Local Cache:** Raw WFDB files download into gitignored `Backend/data/physionet/mitdb/` via `Backend/scripts/download_mitdb.py`. When uncached/offline, the UI/API displays setup steps and returns HTTP `503` rather than simulating ECG signals.

### Measured Reproducible Benchmark (`random_seed = 42`, `evaluation_report.json`)
- **5-Fold `StratifiedGroupKFold` (Train Records):** `98.49% ± 1.15%` accuracy, `0.9520` macro-F1.
- **Untouched Held-Out Test Cohort (8 Patients, 19,826 Beats):**
  - **Accuracy:** **97.09%** (exceeds the **85.0%** acceptance target)
  - **Macro-F1 / Weighted-F1 / ROC-AUC:** `0.9223` / `0.9698` / `0.9708`
  - **Confusion Matrix (`[[TN, FP], [FN, TP]]`):** `[[17470, 107], [469, 1780]]`
  - **Normal (`0`):** Precision `0.9739`, Recall `0.9939`, F1 `0.9838` (`support = 17,577`)
  - **Arrhythmia (`1`):** Precision `0.9433`, Recall `0.7915`, F1 `0.8607` (`support = 2,249`)
- **Known Limitations:** Research/demo classifier trained only on single-lead (`MLII`) 360 Hz MIT-BIH recordings; excludes paced rhythms, does not localize 12-lead STEMI, and is not a cleared medical device or clinical diagnosis.

---

## R4 — Role-Based Access Control (RBAC) & Patient Data Protection

See [`docs/R4_SECURITY_DEMO.md`](./docs/R4_SECURITY_DEMO.md) for the full 4-role setup and demo walkthrough, or run the self-contained isolated two-role proof (`CLINICIAN` vs `ADMIN`, `403` wrong-portal & cross-role checks, main-endpoint `GET /screenings` `429` + `Retry-After`, and admin-only append-only audit log):

```powershell
cd Backend
.\.venv\Scripts\python.exe scripts/demo_r4_security.py
```

| Role | Portal / Dashboard | Permitted | Denied (`403 Forbidden`) |
| --- | --- | --- | --- |
| **`CLINICIAN`** | `/doctor` (also `/home`) | All 8 diagnostic suites, MIT-BIH ECG, CRUD + export on own/assigned `/screenings*` and `/datasets*`, `/users/me` | `/admin/*` |
| **`LAB_TECH`** | `/lab` | CSV uploads (`/datasets/upload`), dataset read, sample intake (`POST /screenings`), ECG signal intake (`/ecg/*`, `/inference/ecg-signal`, `/inference/cardiac-ecg`) | Clinical note edits (`PATCH`), deletes, exports, diagnostic suites (`/inference/breast-cancer`, etc.), `/admin/*` |
| **`PATIENT`** | `/patient` | Read-only view & single-record export strictly for records matching server-linked `users.patient_id` | Creating/editing/deleting screenings, bulk export, `/datasets*`, `/ecg/*`, `/inference/*`, `/admin/*` |
| **`ADMIN`** | `/admin` | User list, 4-role management (self-change blocked `403`), **Account Approval queue** (Doctor & Lab Tech pending/approve/reject via `/admin/approvals`), **live zero-PHI Patient Registry & enriched staff assignments** (`/admin/patient-registry`, `/admin/assignments`), **append-only `audit_logs` (fixed partial filters) & read-only `admin_activity_logs`**, non-mutating 429 rate-limit probe | Raw patient screenings, datasets, ECG uploads, and `/inference/*` |

### Security & Privacy Controls Enforced in Backend (`FastAPI`) & Next.js Proxies
- **Server-Verified Identity & Ownership Scoping:** All queries and mutations derive `user_id`, `role`, and `patient_id` exclusively from the verified JWT + DB user row (`get_current_user`). Selecting a portal on `/login` only validates `expectedRole` (`403` + `LOGIN_ROLE_MISMATCH` on mismatch). Client-supplied privilege/ownership fields on registration, profile updates, and screening writes are rejected (`403`) and audited.
- **Next.js API Proxy Authorization (`Frontend/src/lib/serverAuthGuard.ts`):** All `/api/inference/*` proxy routes verify the caller's session and role against `/auth/me`, forward auth & `X-Request-ID` headers, pass through `Retry-After` / `X-RateLimit-*` headers, and never return simulated fallbacks.
- **Append-Only Audit Logging (`audit_logs`) & Shared Rate Limiting:** ORM + SQLite triggers prevent updates/deletes on `audit_logs` (strictly metadata; no raw ECG signals, lab values, Bearer tokens, or patient names). `core/rate_limiter.py` supports database/Redis shared storage and fails closed in production (`APP_ENV=production`).
- **Frontend Cache Isolation:** Active caches are scoped per user and cleared on `clearAuth()`.

---

## R5 — Localization (EN / TE / HI), Accessible Voice Alerts, Mobile 360px & Onboarding

- **Multilingual Catalog (`Frontend/src/lib/i18n/translations.ts`):** Canonical `UI_MESSAGES` catalog across **English (`en`)**, **Telugu (`te`)**, and **Hindi (`hi`)** with **`614` verified keys** (`393` static `tKey()` refs) covering navigation, auth, R4 role portals/dashboards (`/doctor`, `/lab`, `/patient`), Patient Intake Hub (`/predict`), Patient Screening History (`/history`), CKD main screening flow (`/predict/chronic-kidney`), `/evidence-matrix`, `/vault`, `/settings`, alerts, voice controls, loading/empty/error states, and onboarding. Derived `INSTANT_TRANSLATIONS` powers 0ms local-only switching across routes without external translation APIs. Language choice persists in `localStorage("quresight_language")` and updates `<html lang="...">`.
- **Key-Parity Check:** `cd Frontend && npm run check:i18n` verifies zero missing/empty keys, placeholder-token parity, and Telugu/Devanagari script coverage.
- **Accessible Alerts & Privacy-Safe Voice (`Frontend/src/lib/voiceAndAudio.ts`, `AccessibleAlertBanner.tsx`, `VoiceStatusControls.tsx`):**
  - Alert severity never relies on color alone — every banner and toast includes an icon, explicit text severity label, and `role="alert"` / `role="status"` with `aria-live`.
  - Uses Web Speech API with `te-IN`, `hi-IN`, and `en-IN` locales and displays a clear text fallback if the OS/browser lacks that voice. A missing or empty browser voice list now also triggers the fallback; the app never reports Indic audio as playing without a matching voice. On the reference Windows host, `System.Speech` has `[en-US]` and `Speech_OneCore` has `[en-IN, en-US]` — **no `te-IN` or `hi-IN` voices are installed**, so the UI honestly displays the localized fallback banner rather than claiming Telugu/Hindi audio played.
  - **How to enable `te-IN`/`hi-IN` voices:** On Windows, go to **Settings → Time & language → Language & region → Add a language**, add **Telugu (`te-IN`)** and/or **Hindi (`hi-IN`)** with the **Text-to-speech** optional feature enabled, then restart your browser; or open the app in Edge/Chrome on Android where native `te-IN`/`hi-IN` voices are commonly available.
  - **Privacy by default:** Clicking **Speak Status** speaks only a non-sensitive priority cue (no patient names, MRNs, lab values, or ECG readings). Detailed readouts require clicking the separate **Read Result Details** button.
  - Optional high-priority audio cue never autoplays before user interaction; mute and volume controls persist in `localStorage` and are available on result cards and `/settings`.
- **Mobile 360px & Accessibility:** Clean 360px header/drawers/toasts, `prefers-reduced-motion: reduce` support (`MotionConfig reducedMotion="user"` + CSS media query), visible `:focus-visible` outlines, and keyboard **Skip to main content** link.
- **Localized 5-Step Onboarding (`OnboardingTour.tsx`):** Non-blocking first-run tour localized in EN/TE/HI with **Skip**, **Back**, **Next**, **Escape** close, and replay anytime via the **Guide** button (desktop header, mobile header/drawer) or `/settings`.

### R5 Demo Acceptance Steps
1. Open the app, complete or skip onboarding, then click **Guide** to replay the 5-step tour.
2. Switch the header selector to **తెలుగు (Telugu)** and confirm the interface updates immediately and persists after reload.
3. Open **Chronic Kidney Disease (CKD) Studio** (`/predict/chronic-kidney`) and click **మూత్రపిండ పరీక్ష విశ్లేషించండి (Evaluate Renal Panel)** to run the real backend model.
4. Click **స్థితిని వినిపించు (Speak Status)** to trigger the non-sensitive `te-IN` status cue (or honest fallback message if no `te-IN` voice is installed).
5. Test at **360px** mobile width with zero horizontal page scrolling.

### Captured Phase-2 Demo Evidence

The recording and screenshots below were captured from the local production build using isolated synthetic demo accounts, public WDBC data, and de-identified PhysioNet MIT-BIH record 233. No real patient data or credentials are included.

| Requirement | Captured evidence |
| --- | --- |
| **Full walkthrough** | [Phase-2 demo video (MP4)](./results/demo/phase2-demo.mp4) |
| **R1: screening and report** | [CKD result](./results/demo/r1-ckd-dual-engine-result.png) · [CKD clinician PDF](./results/demo/r1-ckd-clinician-report.pdf) · [WDBC result](./results/demo/r1-wdbc-dual-engine-result.png) · [WDBC clinician PDF](./results/demo/r1-wdbc-clinician-report.pdf) |
| **R2: quantum vs classical** | [Five-fold comparison table](./results/demo/r2-cross-validation-table.png) · [Live model predictions](./results/demo/r2-live-model-predictions.png) |
| **R3: ECG** | [MIT-BIH waveform with abnormal beats](./results/demo/r3-ecg-abnormal-beats.png) · [Classification result](./results/demo/r3-ecg-classification-report.png) · [Clinician PDF](./results/demo/r3-ecg-clinician-report.pdf) |
| **R4: roles and protection** | [Clinician denied admin action](./results/demo/r4-clinician-admin-denied.png) · [Rate-limit 429](./results/demo/r4-rate-limit-429.png) · [Admin audit trail](./results/demo/r4-admin-audit-trail.png) |
| **R5: Telugu, mobile and onboarding** | [Telugu result and voice fallback at 360px](./results/demo/r5-telugu-result-and-voice-mobile-360px.png) · [First-run onboarding](./results/demo/r5-telugu-onboarding-mobile-360px.png) · [Replay onboarding](./results/demo/r5-onboarding-replay-mobile-360px.png) |
| **NFR: tests, performance and startup** | [Unified test output](./results/demo/nfr-test-suite.log) · [Measured performance JSON](./results/demo/nfr-performance-benchmark.json) · [Performance command output](./results/demo/nfr-performance-run.log) · [One-command startup health checks](./results/demo/nfr-clean-start.log) |

`[capture_phase2_demo.mjs](./scripts/capture_phase2_demo.mjs)` reproduces the capture when the local services and demo-only credentials are configured; `[capture-metadata.json](./results/demo/capture-metadata.json)` records viewport, data scope, and the observed voice status. The host has no Telugu/Hindi speech voice, so the recording shows the localized fallback and the MP4 is silent; audible Indic speech requires a matching OS/browser voice.

NFR log files contain the real command results with local profile paths redacted. The fresh-start check used an isolated temporary SQLite database and passed both backend and frontend health checks.

---

## NFR — One-Command Setup, Testing, Coverage & Performance

### One-Command Startup — Windows-Native (No Docker Required)
For hosts where Docker Desktop cannot start (for example, hardware virtualization disabled in firmware), use the Docker-free native launcher:
```powershell
# 1. Pre-flight check only (runtimes, lockfiles, env key names without secrets, ports, DB, TTS cultures)
powershell.exe -ExecutionPolicy Bypass -File .\scripts\start-local.ps1 -CheckOnly

# 2. Start FastAPI (:8000) + Next.js (:3000) with health checks (reuses already-healthy QureSight ports)
powershell.exe -ExecutionPolicy Bypass -File .\scripts\start-local.ps1

# 3. Clean clone helper (creates missing .env/.env.local from templates without overwriting & installs from lockfiles)
powershell.exe -ExecutionPolicy Bypass -File .\scripts\start-local.ps1 -InitEnv -Install

# 4. Isolated parallel instance (uses production build to avoid .next/dev/lock and temp SQLite DB)
powershell.exe -ExecutionPolicy Bypass -File .\scripts\start-local.ps1 -BackendPort 8011 -FrontendPort 3011 -ProductionFrontend -DatabaseUrl "sqlite+aiosqlite:///$env:TEMP/qs_local_demo.db"

# 5. Stop strictly the processes launched by start-local.ps1 (matches PID, CreationDate, and CommandLine)
powershell.exe -ExecutionPolicy Bypass -File .\scripts\start-local.ps1 -Stop
powershell.exe -ExecutionPolicy Bypass -File .\scripts\start-local.ps1 -BackendPort 8011 -FrontendPort 3011 -Stop
```
- **Lockfiles & safety:** Uses `Backend/requirements.txt` + `Backend/requirements-dev.txt` and `Frontend/package-lock.json` (`npm.cmd ci`). Checks `.env.example` / `Backend/.env.example` / `Frontend/.env.example` and prints **key names only** (never secret values). Existing `.env`, `.env.local`, and `Backend/quresight.db` are never overwritten.
- **Port & process safety:** Reuses healthy QureSight instances already listening on the target ports without adopting/killing them; exits non-zero if an unrelated process occupies a requested port. PID state and logs live under `%TEMP%\quresight-local\`, leaving the repo clean.

If OneDrive or another cloud-sync provider prevents Next.js from replacing its `.next` build directory, use a fresh ignored output directory and pass the same setting to startup:

```powershell
$env:QURESIGHT_NEXT_DIST_DIR = ".next-local"
Push-Location .\Frontend
npm.cmd run build
Pop-Location
powershell.exe -ExecutionPolicy Bypass -File .\scripts\start-local.ps1 -ProductionFrontend
```

`QURESIGHT_NEXT_DIST_DIR` defaults to `.next`; alternate directories must stay inside `Frontend/` and match the name used by that build.

### One-Command Startup (Docker Compose)
```bash
cp .env.example .env
# Edit .env and set a strong JWT_SECRET_KEY (and optional Firebase/OAuth values)
docker compose up --build
```
- **Backend:** `http://localhost:8000` (health check: `GET /health`)
- **Frontend:** `http://localhost:3000` (health check: `GET /api/health`, waits for healthy backend)
- Data is stored in the named Docker volume `quresight_storage` (`/app/storage/quresight.db`), leaving local dev databases untouched. Production auth, RBAC, and ownership checks remain fully enforced.
- **Host Docker status:** `docker compose config --quiet` **PASS** (`0`, Docker CLI `29.8.0`, Compose `v5.5.1`). Live `docker compose up --build` is **FAIL / BLOCKED on the reference Windows host** because Docker Desktop fails to start with the exact error: `Virtualization support not detected` (no BIOS/firmware/Hyper-V changes attempted).

### Single Test & Coverage Command
```powershell
# Backend pytest + coverage (>= 60% gate) + i18n parity + R5 unit tests + TypeScript check
powershell.exe -ExecutionPolicy Bypass -File .\scripts\run-tests.ps1

# Include headless Chrome 360px mobile overflow, axe-core WCAG scan, and R5 E2E flow
# Note: post-fb67ba1, POST /auth/register defaults to least-privilege PATIENT, so set
# E2E_CLINICIAN_EMAIL / E2E_CLINICIAN_PASSWORD for clinician inference checks.
powershell.exe -ExecutionPolicy Bypass -File .\scripts\run-tests.ps1 -IncludeE2E
```
- Install backend dev/test dependencies once if setting up from scratch: `pip install -r Backend/requirements-dev.txt`.
- Tests run inside an isolated temporary SQLite DB (`Backend/tests/conftest.py`) and never mutate `Backend/quresight.db` or require external credentials.

### Performance Benchmark Command & Measured Results
```powershell
cd Backend
.\.venv\Scripts\python.exe scripts/benchmark_performance.py --warmup 3 --samples 20 --concurrency 4 --output ../results/performance_benchmark.json
```
Measured on Windows 11, Python 3.14.3, 12 CPUs, 15.67 GB RAM (isolated SQLite DB, real trained models, RSS `107.5 MB -> 354.7 MB after warm-up -> 377.6 MB end`, `0` failures; isolated benchmark overrides `RATE_LIMIT_INFERENCE_PER_MIN` `60 -> 500` to measure engine throughput without HTTP `429`; inference `gc.collect()` throttled every 20 requests in `4ddaa09`):

#### Cold (Un-warmed) vs. Startup Warm-up vs. First Production Request
Enabled by default via `ENABLE_STARTUP_WARMUP=true` and `WARMUP_CARDIAC_ONNX=true` in FastAPI `lifespan()` (in-memory only, zero DB writes, opt-out cleanly for ultra-low-memory hosts; skipped automatically when `APP_ENV=test`):

| Model | Un-warmed Cold (`ENABLE_STARTUP_WARMUP=false`) | Startup Warm-up (`lifespan`) | First Production Request (Post-Warm-up) | Target (`< 2,000 ms`) |
| --- | ---: | ---: | ---: | --- |
| Breast Cancer (`cx_01`) | `1,868.14 ms` | `1,738.74 ms` | **`79.70 ms`** | **Yes** |
| Breast Cancer (`transfinite_1` 8-qubit) | *(loaded in warm-up)* | `1,184.90 ms` | **`198.98 ms`** | **Yes** |
| Chronic Kidney Disease (4-qubit VQC) | `1,255.42 ms` | `45.31 ms` | **`69.19 ms`** | **Yes** |
| 12-Lead ECG (`CardiacDualEngineONNX`) | `540.31 ms` | `229.26 ms` | **`127.49 ms`** | **Yes** |
| *Total Startup Warm-up* | — | `3,282.83 ms` (`errors: {}`) | **Worst: `198.98 ms`** | **Yes** |

#### Warmed Steady-State & Batch-of-100 Throughput

| Workload | p50 | p95 | Wall / Throughput | Target | Met? |
| --- | --- | --- | --- | --- | --- |
| Breast Cancer (`cx_01` + `transfinite_1` mix, `n=20`) | `105.16 ms` | `213.40 ms` | `8.95 req/s` | `< 2,000 ms` | **Yes** |
| Chronic Kidney Disease (Classical + 4-Qubit VQC, `n=20`) | `57.52 ms` | `115.23 ms` | `14.11 req/s` | `< 2,000 ms` | **Yes** |
| 12-Lead ECG (`CardiacDualEngineONNX` INT8 + 8-Qubit VQC, `n=10`) | `190.44 ms` | `309.55 ms` | `4.83 req/s` | `< 2,000 ms` | **Yes** |
| **Batch of 100 Mixed Patients** (`50` BC + `50` CKD, concurrency=`4`) | `361.42 ms` | `509.92 ms` | **`9.7139 s`** (`10.29 req/s`) | **`< 30.0 s`** | **Yes** |

---

## Acceptance Audit Matrix (R2 / R3 / R4 / R5 / NFR)

| Area | Criterion | Status | Verified Evidence | Blockers / Caveats |
| --- | --- | --- | --- | --- |
| **R1 Disease modules & report** | CKD + WDBC breast-cancer entry/upload, validated risk result, top-feature one-page clinician PDF | **PASS** | `/predict/chronic-kidney` accepts lab entry and report upload; `/predict/breast-cancer` accepts WDBC features and CSV batch input. Both use the shared one-page clinician PDF generator with contributing-feature drivers and the decision-support disclaimer. `Backend/tests/test_mc2_validation.py`: `42` invalid-value cases rejected with actionable validation messages, including `10` CKD and `10` breast-cancer biomarker cases. Captured local runs and both downloaded reports are linked in [Phase-2 Demo Evidence](#captured-phase-2-demo-evidence). Sample workflows use public/de-identified data. | Reported risk is research decision support, not diagnosis. |
| **R2 QML vs Classical** | Real VQC simulator on same features, 100%/50%/15% leakage-safe CV, acc/F1/time, honest findings, audited `/benchmarks` + `/research/*` UI/APIs & live dual-model buttons | **PASS** | `benchmark_small_data_cv.py` + `small_data_cv_benchmark.json` (`2026-12-19T06:08:32Z`, PennyLane `default.qubit` PyTorch `backprop`), `DEFAULT_SMALL_DATA_EXPERIMENTS` synced verbatim (`TOTAL_MISMATCHES=0`), `test_r2_small_data_benchmark.py` (`5/5` incl. live `cx_01`+`transfinite_1`, 9-endpoint stale-claim & `delta_accuracy_pct <= 0` guard, plus `README.md` guard). Audited `benchmarks.py`, `research.py`, `benchmarks/page.tsx`, `model-arena/page.tsx`, `evidence-matrix/page.tsx`, and `vault/page.tsx`: removed/labeled stale `+6.7%`/`+10.6%`/`65.1`/`71.8`/`ResNet-34 96.8%`/`89.2%`/`0.972`/`1240`/`1840 ms`/`1024 Shots`/`Hardware Run Receipt`/`+0.005 AUROC` claims (live `:8000` scan: `9` endpoints, `STALE_HITS=0`). Live `/benchmarks` E2E (`next@16.5.3`): `cx_01` → `Malignant` (`93.38%`, `11.37 ms`), `transfinite_1` → `Benign` (`28.69%`, `<Z>=0.1195`, `134.02 ms`); screenshots of the CV table and both predictions are linked above. | No measured quantum accuracy/speed win over best classical model; noiseless `default.qubit` simulator only (zero verifiable IBM QPU job receipt JSON in repo). `hardware/page.tsx` keeps an optional API-key form note only. |
| **R3 ECG** | Real PhysioNet MIT-BIH loading (no synthetic fallback) | **PASS** | 24 cached `mitdb v1.0.0` (`360 Hz`, `MLII`, ODC-By 1.0) records in `Backend/data/physionet/mitdb/`; Record `233` (`4320` samples / `12.0s`, `held_out_test`) loaded live via API (`503` when offline). | Paced records (`102,104,107,217`) excluded per AAMI EC57; research/demo only. |
| **R3 ECG** | Beat detection, record-disjoint split & accuracy ≥ 85% | **PASS** | `mitdb-rf-v1.0.0` (`hist_gb_k30`, seed `42`, NeuroKit2 signal-only `nk.ecg_peaks`, 36 features); 16 train (`37,272` beats) vs 8 test (`19,826` beats); **held-out accuracy `97.09%`**, Macro-F1 `0.9223`, Weighted-F1 `0.9698`, ROC-AUC `0.9708`, CM `[[17470, 107], [469, 1780]]`. The demo includes the record-233 overlay and result screenshot. | Single-lead (`MLII`) only; arrhythmia recall `0.7915`. |
| **R3 ECG** | Highlighted abnormal beats & report integration | **PASS** | Record `233`: `19` detected beats (`14` Normal, `5` Arrhythmia, `26.3%`, `100.7 bpm`), `20` `.atr` ref annotations, `ECG-7D355FCA` embedded in `GET /screenings/{id}/report` and PDF generator; the generated ECG PDF is linked above. | `wfdb.rdrecord`/`rdann` emit deprecation warnings. |
| **R4 Security** | 4-role server RBAC, Admin staff approvals & `403` wrong-role guards | **PASS** | Post-`163eb25` merge: `test_four_role_rbac_full.py` (`6/6`, incl. Doctor/Lab Tech pending approval queue, read-only `admin_activity_logs` triggers, audit filter fixes, & `ADMIN` self-registration `403`), `test_r4_rbac_security.py` (`5/5`, incl. live zero-PHI `/admin/patient-registry` & enriched assignments), `test_r4_security.py` (`11/11`). Patient self-registration defaults to least-privilege `PATIENT` while `CLINICIAN`/`LAB_TECH` self-registrations stay `PENDING` (`is_active=false`, no tokens, `403` on login) until Admin approves in `/admin`. `demo_r4_security.py` verified wrong-portal `403`, clinician allowed `200`/`201`, clinician→`/admin/users` `403`, admin→`/screenings` `403`. | Public auth entrypoints and de-identified benchmarks/research routes exempt by design. |
| **R4 Security** | Validation, safe errors & main-endpoint `429` | **PASS** | `test_mc2_validation.py` (`42` tests) + `test_main_endpoint_rate_limiting_429_and_audit` + `demo_r4_security.py` (`GET /screenings` → `[200, 200, 429]`, `Retry-After: 60`, `RATE_LIMIT_EXCEEDED` logged). | None. |
| **R4 Security** | `bcrypt`, env-only secrets, local-only AI/translation privacy, Next.js API R4 controls & append-only audit | **PASS (single-instance limiter note)** | `bcrypt`, `validate_production_safety()`, tracked-file secret scan (`0` real hits; only placeholder `IBM_QUANTUM_TOKEN` strings in `.env.example:26` and `README.md:202`), `10` append-only `AuditLog` entries (`phi_leaked_in_audit: false`), ORM + SQLite triggers block updates/deletes. **Next.js `/api/ai/*` & `/api/chat` R4 controls (`nextApiGuards.ts`):** all 8 `/api/ai/*` routes enforce `requireClinicianSession`, Zod v4 + raw byte limits (`400`/`413`), and rate limiting (`20/min`, `429` + `Retry-After`); `/api/chat` enforces `requireAuthenticatedSession`, Zod/size/rate limit, and strips client-supplied history/context. Zero external Gemini/Google Translate/MyMemory calls or raw error logs. Verified by `test-r5-logic.mjs` (`11/11`), live `test-next-api-r4.mjs` (`9` unauth `401`, `24` wrong-role `403`, `4` malformed `400`, `4` Zod `400`, `3` oversized `413`, `429` + `Retry-After` on `translate-batch`, `ask-consultation`, `synthesize-analysis`), and canary E2E (`nextServerLogCanaryHits: 0`). | Public (non-secret) Google OAuth client ID string in `config.py`. Next.js route limiter is in-memory per runtime instance; multi-replica production deployments should front Next API routes with a shared edge/Redis limiter. |
| **R5 i18n** | EN / TE / HI parity, screen update & persistence | **PARTIAL (primary flows verified)** | `check:i18n`: **`614` keys across `en`/`te`/`hi`** (`0` missing, `0` empty, `0` placeholder mismatches) and **`393` static `tKey()` source references** verified. Direct localization pages include **`/predict/chronic-kidney`, `/predict`, `/history`, `/doctor`, `/lab`, `/patient`**, `/evidence-matrix`, `/vault`, `/settings` and shared shell components. The CKD flow localizes live predictions, KDIGO and albuminuria stages, feature labels, action guidance, completion toast, voice status, and summary without external translation. `LanguageContext.tsx` translates strictly allowlisted static catalog strings locally. Production-build scans verified Telugu headers/content and `0px` overflow at `360×800` on `/predict/chronic-kidney`, `/predict`, `/history`, `/patient`, `/doctor`, and `/lab` (plus Hindi on `/doctor` & `/lab`). | **Remaining:** other `page.tsx` routes translate only allowlisted static strings; unmapped headings and dynamic non-patient UI text can stay English. Patient text stays untranslated locally for privacy. Secondary sub-pages are not all manually proofread by native speakers. |
| **R5 Voice / Alerts** | Non-color alerts, `te-IN`/`hi-IN` fallback, user-gated audio | **PARTIAL (text fallback verified; audio host-unavailable)** | `11/11` R4/R5 unit tests pass (incl. no PHI in default cue, gesture-gated audio, mute/volume, and explicit missing-voice behavior). The capture shows the localized Telugu `voice_missing` fallback because this browser/host has no matching `te-IN` voice. | Windows TTS has `en-US`/`en-IN` only — no `te-IN`/`hi-IN` voices. The captured MP4 is silent and proves the UI fallback, not audible Indic speech. Add a matching OS/browser voice to demonstrate speech output. |
| **R5 Mobile / A11y** | `360px` zero overflow, landmarks & scanner | **PASS (scanner caveat)** | `results/e2e_a11y_report.json`: `17/17` routes at `360×800`, `0px` overflow, `axe=100%`, `0` violations, `hasMain=true`, `hasH1=true`. Post-merge authenticated `360×800` production-build scan (`next start`, isolated temp DB): **`8/8` views at `axe=100%`, `0` violations, `0px` overflow** — `/predict` (`te`, `24` passes), `/history` (`te`, `26`), `/patient` (`te`, `23`), and `/admin` (`Audit Trail` `26`, `Accounts & Roles` `26`, `Patient Assignments` `27`, `Account Approval` `26`, `Admin Activity Logs` `26`); prior CKD/Doctor/Lab scan also `axe=100%` (`0` violations). | Lighthouse CLI not installed (`axe-core` ran instead). |
| **R5 Onboarding** | ≤ 5 localized replayable steps | **PASS** | E2E verified `onboardingAutoShown: true`, `"Step 1 of 5"`, `onboardingReplayed: true`. | None. |
| **NFR Perf** | Cold vs warm-up vs first request (`<2s`) & batch-100 (`<30s`) | **PASS** | Latest run [`results/performance_benchmark.json`](./results/performance_benchmark.json) (`4ddaa09`, `2026-12-20T05:18:16Z`, `--warmup 3 --samples 20 --concurrency 4`, `gc.collect()` throttled every 20 requests): first request worst **`198.98 ms`**, single-patient worst p95 **`309.55 ms`**, batch-100 **`9.7139 s`** (`10.29 req/s`, `0` failures); all targets met. Prior baseline preserved in [`nfr-performance-benchmark.json`](./results/demo/nfr-performance-benchmark.json) (`19.1751 s`). | Isolated benchmark uses temporary SQLite and raises the inference limiter to measure throughput without `429`. |
| **NFR Tests** | Unified command, ≥ 60% coverage & build | **PASS** | `run-tests.ps1` + post-dedupe frontend checks: `93 passed, 0 skipped, 0 failed` (`69.34%` coverage across `7483` statements), `11 passed, 0 skipped` R4/R5 unit tests, `check:i18n` (`614` keys, `393` refs), `tsc` `0` errors, and separate production `next build` `63/63` routes. | `61` deprecation/pickle warnings; none failed the suite. |
| **NFR Docker** | `docker compose config --quiet` | **PASS** | Exit `0` (Docker CLI `29.8.0`, Compose `v5.5.1`). | Static config validation only. |
| **NFR Docker** | Live `docker compose up --build` | **FAIL (host blocker)** | Cannot start daemon on reference Windows host. | Exact Docker Desktop error: `Virtualization support not detected`. No BIOS/firmware/Hyper-V changes attempted. |
| **NFR Native Setup** | Windows-native `scripts/start-local.ps1` (incl. clean-clone `-InitEnv -Install`) & `npm audit` | **PASS (4 unreachable high remaining)** | Host checks: `-CheckOnly` (`0`), reuse of `:8000`/`:3000` (`0`), unmanaged `-Stop` (`0`), isolated `:8011`/`:3011` (`DB_UNCHANGED=True`), occupied `:8022` refused (`exit 1`). **Clean-clone detached worktree from `origin/main` (`01be935`, `next@16.5.3`) under `%TEMP%`:** `BOOTSTRAP_START_EXIT=0` (`435.3s`, `BENV_JWT_LEN=64`, `0` placeholders, `npm ci` `629` packages / `4` high, `:8012` `/health` & `:3012` `/api/health` healthy inside `start-local.ps1`, `-Stop` exit `0` / state cleaned — runner shell job had already exited PIDs `19840`/`31876`, `:8000`/`:3000` stayed healthy, `DB_UNCHANGED=True` `573440` B SHA-256 `08C17117…8F3CE9`, `WT_REMOVED=True`). **Non-breaking `npm audit` remediation (no `--force`):** upgraded `next` & `eslint-config-next` to `16.5.3` + `npm audit fix` → **`21` (`2` crit, `11` high, `8` mod) → `4` high (`0` crit, `0` mod, `0` low)** across both full and `--omit=dev` scans. | Clean clone has `0` cached MIT-BIH `.hea` records until `download_mitdb.py` runs. Remaining `4` high findings are one breaking-major chain (`firebase@11.6.0` → `@firebase/firestore` → `@firebase/firestore-compat` → `@grpc/grpc-js <=1.13.5`, `GHSA-m9gg-hp2v-232j`; fix requires `firebase@13.5.1`). **Reachability/mitigation:** `Frontend/src/` imports only `firebase/app` & `firebase/auth` (zero `firestore`/`grpc` imports), so `@grpc/grpc-js` server auth context is unreachable. Plan a dedicated `firebase@13.x` major-upgrade PR if Firestore is ever adopted. |


