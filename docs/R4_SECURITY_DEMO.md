# QureSight R4 Security, RBAC, Rate Limiting & Audit Trail Setup Guide

## 1. Roles & Server-Side Access Rules
All authorization is enforced strictly on the FastAPI backend (`Backend/app/api/dependencies.py`) and verified against server-controlled SQLite/PostgreSQL user records (`users.role`):
- **`CLINICIAN`** (default on signup and migrated from legacy `"USER"` / `"DOCTOR"` accounts):
  - Permitted: clinical inference (`/inference/*`), own + explicitly assigned screenings (`/screenings*`), own + explicitly assigned datasets (`/datasets*`), exports, notifications, and profile (`/users/me`).
  - Denied (`403 Forbidden`): `/admin/users*`, `/admin/assignments*`, `/admin/audit-logs*`.
- **`ADMIN`**:
  - Permitted: user listing & role transitions (`/admin/users`, `/admin/users/{id}/role` — self-role change blocked with `403`), clinician-patient assignment management (`/admin/assignments*`), and paginated/filtered append-only audit logs (`/admin/audit-logs`).
  - Denied (`403 Forbidden` by default): raw patient screenings, datasets, lab values, ECG uploads, and patient inference (`/screenings*`, `/datasets*`, `/inference/*`).

## 2. Environment Configuration
1. Copy `Backend/.env.example` to `Backend/.env` and `Frontend/.env.example` to `Frontend/.env.local` (both `.env` and `.env.local` are ignored by `.gitignore`).
2. For production (`APP_ENV=production`), configure a strong random `JWT_SECRET_KEY` (>= 32 chars) and shared multi-worker rate limit storage (`RATE_LIMIT_STORAGE_URL=database` with PostgreSQL or `redis://...`). Production startup fails closed if `RATE_LIMIT_STORAGE_URL` is `memory` or empty, or if `JWT_SECRET_KEY` uses the dev default.
3. Configure `TRUSTED_PROXY_IPS` only with explicit reverse-proxy IPs/CIDRs so `X-Forwarded-For` cannot be spoofed from untrusted clients.

## 3. Local Demo Accounts Setup (No Committed Passwords)
Provision verified local `CLINICIAN` and `ADMIN` accounts securely via interactive prompts or environment variables (no hardcoded passwords in repository):

```powershell
cd d:\main\QureSight\Backend
python scripts/bootstrap_demo_users.py --clinician-email clinician@quresight.org --admin-email admin@quresight.org
```

Or pass ephemeral shell environment variables:

```powershell
$env:QURESIGHT_CLINICIAN_PASSWORD = "<choose-clinician-password>"
$env:QURESIGHT_ADMIN_PASSWORD = "<choose-admin-password>"
python scripts/bootstrap_demo_users.py
```

## 4. R4 Live Demo Walkthrough
1. **Clinician Workflow (`/login` -> `clinician@quresight.org`):**
   - Run clinical inference in `/predict/breast-cancer` or `/predict/heart-disease` and save/view screenings in `/history` (`200 OK`, strictly filtered to own/assigned records).
   - Navigate to `/admin` or call `GET /admin/audit-logs` / `PATCH /admin/users/{id}/role` -> server returns **403 Forbidden** and logs `ACCESS_DENIED`.
2. **Admin Governance & Raw Patient Isolation (`/login` -> `admin@quresight.org`):**
   - Lands on `/admin` (**Admin Governance & Audit Console**).
   - Manage another account's role (`CLINICIAN` <-> `ADMIN`) and assign a patient ID (`PT-...`) to a clinician; attempting to change own role returns **403 Forbidden**.
   - Open the **R4 Security Guard & 429 Demo** tab:
     - Click **Test Raw Patient Endpoint as Admin** (`GET /screenings`) -> returns **403 Forbidden** by default.
     - Click **Run 4-Request Non-Mutating Burst** (`GET /security/demo-rate-limit-probe`, dev/demo-only 3/min bucket; production limits unchanged) -> requests 1–3 return `200`, request 4 returns **429 Too Many Requests** with `Retry-After` header.
   - Switch to **Audit Trail** tab and filter/paginate to inspect the resulting `LOGIN_SUCCESS`, `ACCESS_DENIED`, `ROLE_CHANGE`, `RATE_LIMIT_EXCEEDED`, and `AUDIT_LOG_READ` entries with correlation `requestId` and UTC timestamps (zero raw PHI or secrets).
