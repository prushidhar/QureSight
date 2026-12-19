#!/usr/bin/env python3
"""
================================================================================
QureSight Reproducible Performance & Throughput Benchmark (NFR)
================================================================================
Measures real end-to-end FastAPI + trained model latency inside isolated
temporary SQLite databases (zero production data, zero mocks, zero hard-coded
numbers), reporting THREE distinct phases separately:

  1. cold_unwarmed_ms:           True un-warmed cold load in a fresh subprocess
                                 with ENABLE_STARTUP_WARMUP=false.
  2. startup_warmup:             Real FastAPI lifespan warm-up duration & RSS.
  3. first_production_request_ms: First HTTP request immediately after server
                                 startup warm-up completes (acceptance < 2.0 s).
  4. single_patient / batch_100: Warmed steady-state latency and batch-of-100
                                 wall time (acceptance < 2.0 s & < 30.0 s).

Usage:
  cd Backend
  .\\.venv\\Scripts\\python.exe scripts/benchmark_performance.py --output ../results/performance_benchmark.json
================================================================================
"""

from __future__ import annotations

import argparse
import asyncio
import json
import math
import os
import platform
import shutil
import statistics
import subprocess
import sys
import tempfile
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List

import psutil

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


def _percentile(values: List[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    k = (len(ordered) - 1) * (pct / 100.0)
    f = math.floor(k)
    c = math.ceil(k)
    if f == c:
        return ordered[int(k)]
    return ordered[f] * (c - k) + ordered[c] * (k - f)


def summarize_latencies_ms(latencies_ms: List[float], wall_sec: float, failures: int) -> Dict[str, Any]:
    if not latencies_ms:
        return {
            "count": 0,
            "failures": failures,
            "wall_sec": round(wall_sec, 4),
            "throughput_per_sec": 0.0,
            "min_ms": 0.0,
            "mean_ms": 0.0,
            "p50_ms": 0.0,
            "p95_ms": 0.0,
            "max_ms": 0.0,
        }
    return {
        "count": len(latencies_ms),
        "failures": failures,
        "wall_sec": round(wall_sec, 4),
        "throughput_per_sec": round(len(latencies_ms) / max(wall_sec, 1e-6), 2),
        "min_ms": round(min(latencies_ms), 2),
        "mean_ms": round(statistics.mean(latencies_ms), 2),
        "p50_ms": round(_percentile(latencies_ms, 50), 2),
        "p95_ms": round(_percentile(latencies_ms, 95), 2),
        "max_ms": round(max(latencies_ms), 2),
    }


def _build_breast_cancer_payloads(n: int) -> List[Dict[str, Any]]:
    payloads = []
    for i in range(n):
        t = (i % 10) / 10.0
        payloads.append(
            {
                "model_name": "cx_01" if i % 2 == 0 else "transfinite_1",
                "biomarkers": {
                    "radius_mean": round(11.5 + t * 7.0, 2),
                    "texture_mean": round(13.0 + t * 10.0, 2),
                    "perimeter_mean": round(74.0 + t * 50.0, 2),
                    "area_mean": round(410.0 + t * 620.0, 1),
                    "smoothness_mean": round(0.08 + t * 0.04, 4),
                    "compactness_mean": round(0.05 + t * 0.22, 4),
                    "concavity_mean": round(0.02 + t * 0.26, 4),
                    "concave_points_mean": round(0.015 + t * 0.13, 4),
                },
            }
        )
    return payloads


def _build_ckd_payloads(n: int) -> List[Dict[str, Any]]:
    payloads = []
    for i in range(n):
        t = (i % 10) / 10.0
        payloads.append(
            {
                "age": round(32 + t * 42, 0),
                "blood_pressure": round(72 + t * 38, 0),
                "specific_gravity": 1.020 if t < 0.5 else 1.010,
                "albumin": 0.0 if t < 0.5 else 3.0,
                "blood_glucose_random": round(100 + t * 160, 0),
                "blood_urea": round(28 + t * 75, 0),
                "serum_creatinine": round(0.9 + t * 3.8, 2),
                "hemoglobin": round(14.8 - t * 5.2, 1),
            }
        )
    return payloads


async def _measure_cold_unwarmed_only() -> Dict[str, Any]:
    """Executed in an isolated subprocess with ENABLE_STARTUP_WARMUP=false."""
    tmp_dir = Path(tempfile.mkdtemp(prefix="quresight_cold_"))
    db_path = tmp_dir / "cold.db"
    os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{db_path.as_posix()}"
    os.environ["APP_ENV"] = "development"
    os.environ["ENABLE_STARTUP_WARMUP"] = "false"

    from httpx import ASGITransport, AsyncClient
    from app.core.database import AsyncSessionLocal, engine, init_db
    from app.core.security import create_access_token, hash_password
    from app.main import app
    from app.models.user import User

    try:
        await init_db()
        suffix = uuid.uuid4().hex[:8]
        async with AsyncSessionLocal() as db:
            user = User(
                username=f"cold_{suffix}",
                full_name="Cold Benchmark Clinician",
                email=f"cold_{suffix}@example.org",
                password_hash=hash_password("PerfPass!2026"),
                role="CLINICIAN",
                organization_id="org-perf",
                auth_provider="LOCAL",
                is_active=True,
                is_email_verified=True,
            )
            db.add(user)
            await db.commit()
            await db.refresh(user)
        token = create_access_token(subject=str(user.id), role=user.role, organization_id=user.organization_id)
        headers = {"Authorization": f"Bearer {token}"}
        bc_sample = _build_breast_cancer_payloads(1)[0]
        ckd_sample = _build_ckd_payloads(1)[0]
        ecg_sample_path = BACKEND_DIR / "samples" / "ecg" / "sample-mi.jpg"

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://cold", timeout=30.0) as client:
            t0 = time.perf_counter()
            r_bc = await client.post("/inference/breast-cancer", json=bc_sample, headers=headers)
            bc_ms = round((time.perf_counter() - t0) * 1000, 2)

            t0 = time.perf_counter()
            r_ckd = await client.post("/inference/chronic-kidney", json=ckd_sample, headers=headers)
            ckd_ms = round((time.perf_counter() - t0) * 1000, 2)

            ecg_ms = None
            ecg_status = None
            if ecg_sample_path.exists():
                t0 = time.perf_counter()
                r_ecg = await client.post("/inference/cardiac-demo", json={"sample_type": "mi"}, headers=headers)
                ecg_ms = round((time.perf_counter() - t0) * 1000, 2)
                ecg_status = r_ecg.status_code

        return {
            "breast_cancer_cx01_ms": bc_ms,
            "breast_cancer_status": r_bc.status_code,
            "chronic_kidney_ms": ckd_ms,
            "chronic_kidney_status": r_ckd.status_code,
            "cardiac_ecg_onnx_ms": ecg_ms,
            "cardiac_ecg_status": ecg_status,
        }
    finally:
        await engine.dispose()
        shutil.rmtree(tmp_dir, ignore_errors=True)


def _capture_cold_subprocess() -> Dict[str, Any]:
    cmd = [sys.executable, str(Path(__file__).resolve()), "--cold-only"]
    proc = subprocess.run(cmd, cwd=str(BACKEND_DIR), capture_output=True, text=True, timeout=120)
    if proc.returncode != 0:
        raise RuntimeError(f"Cold-only subprocess failed: {proc.stderr[-500:]}")
    for line in reversed(proc.stdout.strip().splitlines()):
        if line.startswith("COLD_JSON:"):
            return json.loads(line[len("COLD_JSON:"):])
    raise RuntimeError("Cold-only subprocess did not emit COLD_JSON output.")


async def _run_benchmark(args: argparse.Namespace) -> Dict[str, Any]:
    # Phase 1: True un-warmed cold latency in a clean subprocess (ENABLE_STARTUP_WARMUP=false)
    cold_unwarmed = _capture_cold_subprocess()

    # Phase 2+: Fresh isolated DB + real FastAPI lifespan startup warm-up (ENABLE_STARTUP_WARMUP=true)
    tmp_dir = Path(tempfile.mkdtemp(prefix="quresight_perf_"))
    db_path = tmp_dir / "perf.db"
    os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{db_path.as_posix()}"
    os.environ["APP_ENV"] = "development"
    os.environ["ENABLE_STARTUP_WARMUP"] = "true"
    os.environ["WARMUP_CARDIAC_ONNX"] = "true"

    from httpx import ASGITransport, AsyncClient
    from app.core.config import settings
    from app.core.database import AsyncSessionLocal, engine
    from app.core.security import create_access_token, hash_password
    from app.main import app, lifespan
    from app.models.user import User

    default_rate_limit = settings.RATE_LIMIT_INFERENCE_PER_MIN
    settings.RATE_LIMIT_INFERENCE_PER_MIN = max(default_rate_limit, 500)

    proc = psutil.Process(os.getpid())
    rss_start_mb = round(proc.memory_info().rss / (1024 * 1024), 1)

    try:
        async with lifespan(app):
            rss_after_warmup_mb = round(proc.memory_info().rss / (1024 * 1024), 1)
            warmup_summary = getattr(app.state, "warmup_summary", None) or {}

            suffix = uuid.uuid4().hex[:8]
            async with AsyncSessionLocal() as db:
                user = User(
                    username=f"perf_{suffix}",
                    full_name="Perf Benchmark Clinician",
                    email=f"perf_{suffix}@example.org",
                    password_hash=hash_password("PerfPass!2026"),
                    role="CLINICIAN",
                    organization_id="org-perf",
                    auth_provider="LOCAL",
                    is_active=True,
                    is_email_verified=True,
                )
                db.add(user)
                await db.commit()
                await db.refresh(user)
            token = create_access_token(subject=str(user.id), role=user.role, organization_id=user.organization_id)
            headers = {"Authorization": f"Bearer {token}"}

            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://perf", timeout=30.0) as client:
                bc_cx01_sample = {**_build_breast_cancer_payloads(1)[0], "model_name": "cx_01"}
                bc_tf1_sample = {**_build_breast_cancer_payloads(1)[0], "model_name": "transfinite_1"}
                ckd_sample = _build_ckd_payloads(1)[0]
                ecg_sample_path = BACKEND_DIR / "samples" / "ecg" / "sample-mi.jpg"

                # Phase 3: Very first production HTTP requests immediately post-startup warm-up
                t0 = time.perf_counter()
                r1_cx = await client.post("/inference/breast-cancer", json=bc_cx01_sample, headers=headers)
                first_cx_ms = round((time.perf_counter() - t0) * 1000, 2)

                t0 = time.perf_counter()
                r1_tf = await client.post("/inference/breast-cancer", json=bc_tf1_sample, headers=headers)
                first_tf_ms = round((time.perf_counter() - t0) * 1000, 2)

                t0 = time.perf_counter()
                r1_ckd = await client.post("/inference/chronic-kidney", json=ckd_sample, headers=headers)
                first_ckd_ms = round((time.perf_counter() - t0) * 1000, 2)

                first_ecg_ms = None
                first_ecg_status = None
                if ecg_sample_path.exists():
                    t0 = time.perf_counter()
                    r1_ecg = await client.post("/inference/cardiac-demo", json={"sample_type": "mi"}, headers=headers)
                    first_ecg_ms = round((time.perf_counter() - t0) * 1000, 2)
                    first_ecg_status = r1_ecg.status_code

                first_prod = {
                    "breast_cancer_cx01_ms": first_cx_ms,
                    "breast_cancer_cx01_status": r1_cx.status_code,
                    "breast_cancer_transfinite1_ms": first_tf_ms,
                    "breast_cancer_transfinite1_status": r1_tf.status_code,
                    "chronic_kidney_ms": first_ckd_ms,
                    "chronic_kidney_status": r1_ckd.status_code,
                    "cardiac_ecg_onnx_ms": first_ecg_ms,
                    "cardiac_ecg_status": first_ecg_status,
                }

                # Extra explicit warm-up loops before steady-state measurement
                for _ in range(args.warmup):
                    await client.post("/inference/breast-cancer", json=bc_cx01_sample, headers=headers)
                    await client.post("/inference/chronic-kidney", json=ckd_sample, headers=headers)

                # Phase 4: Warmed single-patient steady-state latencies
                async def bench_endpoint(path: str, payloads: List[Dict[str, Any]]) -> Dict[str, Any]:
                    lats: List[float] = []
                    fails = 0
                    w0 = time.perf_counter()
                    for body in payloads:
                        s = time.perf_counter()
                        r = await client.post(path, json=body, headers=headers)
                        ms = (time.perf_counter() - s) * 1000
                        if r.status_code == 200:
                            lats.append(ms)
                        else:
                            fails += 1
                    return summarize_latencies_ms(lats, time.perf_counter() - w0, fails)

                bc_single = await bench_endpoint("/inference/breast-cancer", _build_breast_cancer_payloads(args.samples))
                ckd_single = await bench_endpoint("/inference/chronic-kidney", _build_ckd_payloads(args.samples))
                ecg_single = (
                    await bench_endpoint(
                        "/inference/cardiac-demo",
                        [{"sample_type": "mi"} for _ in range(min(args.samples, 10))],
                    )
                    if ecg_sample_path.exists()
                    else None
                )

                # Phase 5: Batch of 100 patients (50 Breast Cancer + 50 CKD, bounded concurrency)
                batch_jobs: List[tuple[str, Dict[str, Any]]] = []
                bc_100 = _build_breast_cancer_payloads(50)
                ckd_100 = _build_ckd_payloads(50)
                for i in range(50):
                    batch_jobs.append(("/inference/breast-cancer", bc_100[i]))
                    batch_jobs.append(("/inference/chronic-kidney", ckd_100[i]))

                sem = asyncio.Semaphore(args.concurrency)
                batch_lats: List[float] = []
                batch_fails = 0

                async def run_one(path: str, body: Dict[str, Any]) -> None:
                    nonlocal batch_fails
                    async with sem:
                        s = time.perf_counter()
                        try:
                            r = await client.post(path, json=body, headers=headers)
                            ms = (time.perf_counter() - s) * 1000
                            if r.status_code == 200:
                                batch_lats.append(ms)
                            else:
                                batch_fails += 1
                        except Exception:
                            batch_fails += 1

                bw0 = time.perf_counter()
                await asyncio.gather(*(run_one(p, b) for p, b in batch_jobs))
                batch_wall = time.perf_counter() - bw0
                batch_summary = summarize_latencies_ms(batch_lats, batch_wall, batch_fails)

                rss_end_mb = round(proc.memory_info().rss / (1024 * 1024), 1)
                single_p95_max_ms = max(
                    bc_single["p95_ms"],
                    ckd_single["p95_ms"],
                    ecg_single["p95_ms"] if ecg_single else 0.0,
                )
                first_req_max_ms = max(
                    first_cx_ms,
                    first_tf_ms,
                    first_ckd_ms,
                    first_ecg_ms or 0.0,
                )

                return {
                    "timestamp_utc": datetime.now(timezone.utc).isoformat(),
                    "environment": {
                        "os": platform.platform(),
                        "python": platform.python_version(),
                        "cpu_count": os.cpu_count(),
                        "total_ram_gb": round(psutil.virtual_memory().total / (1024 ** 3), 2),
                        "rss_start_mb": rss_start_mb,
                        "rss_after_warmup_mb": rss_after_warmup_mb,
                        "rss_end_mb": rss_end_mb,
                    },
                    "protocol": {
                        "warmup_per_endpoint": args.warmup,
                        "single_sample_count": args.samples,
                        "batch_size": 100,
                        "batch_concurrency": args.concurrency,
                        "isolated_sqlite_db": True,
                        "enable_startup_warmup": True,
                        "default_rate_limit_inference_per_min": default_rate_limit,
                        "benchmark_rate_limit_override_per_min": settings.RATE_LIMIT_INFERENCE_PER_MIN,
                    },
                    "cold_unwarmed_ms": cold_unwarmed,
                    "startup_warmup": warmup_summary,
                    "first_production_request_ms": first_prod,
                    "single_patient": {
                        "breast_cancer": bc_single,
                        "chronic_kidney": ckd_single,
                        "cardiac_ecg_onnx": ecg_single,
                    },
                    "batch_100_mixed": batch_summary,
                    "targets": {
                        "single_patient_limit_ms": 2000.0,
                        "first_production_request_worst_ms": round(first_req_max_ms, 2),
                        "first_production_request_target_met": (
                            first_req_max_ms < 2000.0
                            and r1_cx.status_code == 200
                            and r1_tf.status_code == 200
                            and r1_ckd.status_code == 200
                            and (first_ecg_status is None or first_ecg_status == 200)
                        ),
                        "single_patient_worst_p95_ms": round(single_p95_max_ms, 2),
                        "single_patient_target_met": single_p95_max_ms < 2000.0 and bc_single["failures"] == 0 and ckd_single["failures"] == 0,
                        "batch_100_limit_sec": 30.0,
                        "batch_100_wall_sec": batch_summary["wall_sec"],
                        "batch_100_target_met": batch_summary["wall_sec"] < 30.0 and batch_summary["failures"] == 0,
                    },
                }
    finally:
        await engine.dispose()
        shutil.rmtree(tmp_dir, ignore_errors=True)


def main() -> int:
    parser = argparse.ArgumentParser(description="Measure QureSight cold, first-request, warmed, and batch-100 performance.")
    parser.add_argument("--cold-only", action="store_true", help="Internal flag: measure un-warmed cold load only.")
    parser.add_argument("--warmup", type=int, default=3)
    parser.add_argument("--samples", type=int, default=20)
    parser.add_argument("--concurrency", type=int, default=4)
    parser.add_argument("--output", type=str, default=str(BACKEND_DIR.parent / "results" / "performance_benchmark.json"))
    args = parser.parse_args()

    if args.cold_only:
        res = asyncio.run(_measure_cold_unwarmed_only())
        print("COLD_JSON:" + json.dumps(res))
        return 0

    report = asyncio.run(_run_benchmark(args))
    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, indent=2), encoding="utf-8")

    print(json.dumps(report, indent=2))
    print(f"\nSaved performance report to: {out_path}")

    ok = (
        report["targets"]["first_production_request_target_met"]
        and report["targets"]["single_patient_target_met"]
        and report["targets"]["batch_100_target_met"]
    )
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
