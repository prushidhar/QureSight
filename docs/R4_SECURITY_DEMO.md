# QureSight R4 Security, 4-Role RBAC, Rate Limiting & Audit Trail Guide

## 1. Roles, Dedicated Dashboards & Server-Enforced Access Rules
All authorization is enforced strictly on the FastAPI backend (`Backend/app/api/dependencies.py`) against server-controlled database records (`users.role`, `users.patient_id`). Selecting a portal on `/login` **never grants a role** — the backend verifies `expectedRole` against `users.role` and returns `403 Forbidden` (logging `LOGIN_ROLE_MISMATCH`) if they do not match.

| Role | Portal / Dashboard | Permitted | Denied (`403 Forbidden`) |
|---|---|---|---|
| **`CLINICIAN`** *(Doctor / Clinician; legacy `USER`/`DOCTOR` migrated here)* | `/doctor` (also `/home`) | All 8 diagnostic suites (`/inference/*`), full CRUD + export on own & assigned `/screenings*` and `/datasets*`, `/users/me` | `/admin/*` |
| **`LAB_TECH`** *(Lab Technician)* | `/lab` | CSV lab uploads (`/datasets/upload`), dataset read, sample intake creation (`POST /screenings`), ECG signal intake (`/inference/ecg-signal`, `/inference/cardiac-ecg`) | Clinical note edits (`PATCH`), deletions (`DELETE`), exports (`/export`), clinical diagnosis suites (`/inference/breast-cancer`, etc.), `/admin/*` |
| **`PATIENT`** *(Patient)* | `/patient` | Read-only view & single-record export (`GET /screenings`, `GET /screenings/{id}`, `GET /screenings/{id}/export`) strictly for records matching server-linked `users.patient_id` | Creating/editing/deleting screenings, bulk export, `/datasets*`, `/inference/*`, other patients' records, `/admin/*` |
| **`ADMIN`** *(System Admin)* | `/admin` | User listing, 4-role management (`/admin/users/{id}/role`, self-role change blocked with `403`), linking `PATIENT` accounts to `patient_id`, assigning `patient_id` to `CLINICIAN`/`LAB_TECH`, append-only audit logs (`/admin/audit-logs`), non-mutating 429 demo probe | Raw patient screenings, datasets, lab/ECG uploads, and inference (`/screenings*`, `/datasets*`, `/inference/*`) |

## 2. Environment Configuration
1. Copy `Backend/.env.example` to `Backend/.env` and `Frontend/.env.example` to `Frontend/.env.local` (both `.env` and `.env.local` are git-ignored).
2. In production (`APP_ENV=production`), configure a strong random `JWT_SECRET_KEY` (>= 32 chars) and shared multi-worker rate limit storage (`RATE_LIMIT_STORAGE_URL=database` with PostgreSQL or `redis://...`). Production startup fails closed if `RATE_LIMIT_STORAGE_URL` is `memory` or empty, or if `JWT_SECRET_KEY` uses the dev default.
3. Configure `TRUSTED_PROXY_IPS` only with explicit reverse-proxy IPs/CIDRs so `X-Forwarded-For` cannot be spoofed.

## 3. Local 4-Role Demo Accounts Setup (No Committed Passwords)
Provision verified local accounts for all 4 roles via interactive prompt or ephemeral shell environment variables:

```powershell
cd d:\main\QureSight\Backend
python scripts/bootstrap_demo_users.py
```

Or non-interactively with ephemeral shell variables:

```powershell
$env:QURESIGHT_CLINICIAN_PASSWORD = "<choose-password>"
$env:QURESIGHT_LAB_TECH_PASSWORD  = "<choose-password>"
$env:QURESIGHT_PATIENT_PASSWORD   = "<choose-password>"
$env:QURESIGHT_ADMIN_PASSWORD     = "<choose-password>"
python scripts/bootstrap_demo_users.py
```

Default provisioned emails:
- **Doctor / Clinician (`/doctor`):** `clinician@quresight.org`
- **Lab Technician (`/lab`):** `labtech@quresight.org`
- **Patient (`/patient`, linked to `PT-DEMO-101`):** `patient@quresight.org`
- **Admin (`/admin`):** `admin@quresight.org`

## 4. Live Demo Walkthrough
1. On `http://localhost:3000/login`, pick the wrong portal (e.g., choose **Admin** and enter `patient@quresight.org`) -> backend returns **`403 Forbidden`** and logs `LOGIN_ROLE_MISMATCH`.
2. Sign in through the matching portal for each role (use separate Incognito windows to compare side-by-side):
   - **`CLINICIAN` -> `/doctor`:** Full clinical suites, screenings, datasets; `/admin/audit-logs` returns `403`.
   - **`LAB_TECH` -> `/lab`:** Upload CSV, log intake, open ECG Signal Studio; bulk export, diagnosis suites, and `/admin/audit-logs` return `403`.
   - **`PATIENT` -> `/patient`:** View/download only `PT-DEMO-101` reports; creating records, `/datasets`, and `/admin/audit-logs` return `403`.
   - **`ADMIN` -> `/admin`:** Manage all 4 roles, link a patient's `patient_id`, assign patients to clinicians/lab techs, verify `GET /screenings` returns `403`, run the non-mutating 4-request `429` probe (`GET /security/demo-rate-limit-probe`, `Retry-After` header), and inspect all events in **Audit Trail**.
