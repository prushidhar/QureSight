import os
import gc

# Strict single-thread memory limits to prevent OpenBLAS/PyTorch thread pool bloat on cloud containers (512MB RAM)
os.environ["OMP_NUM_THREADS"] = "1"
os.environ["MKL_NUM_THREADS"] = "1"
os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["VECLIB_MAXIMUM_THREADS"] = "1"
os.environ["NUMEXPR_NUM_THREADS"] = "1"
os.environ["TORCH_NUM_THREADS"] = "1"

import logging
import time
from contextlib import asynccontextmanager
from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.middleware.sessions import SessionMiddleware
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.config import settings
from app.core.database import AsyncSessionLocal, init_db
from app.core.perf import perf_monitor
from app.core.request_context import get_request_id, set_request_id
from app.services.auth_service import AuthService
from app.api.routes.auth import router as auth_router
from app.api.routes.user import router as user_router
from app.api.routes.datasets import router as datasets_router
from app.api.routes.screenings import router as screenings_router
from app.api.routes.notifications import router as notifications_router
from app.api.routes.inference import router as inference_router
from app.api.routes.benchmarks import router as benchmarks_router
from app.api.routes.research import router as research_router
from app.api.routes.ecg import router as ecg_router
from app.api.routes.admin import router as admin_router
from app.api.routes.lab import router as lab_router, clinical_router
from app.api.routes.security_demo import router as security_demo_router

logger = logging.getLogger("quresight.app")


def humanize_validation_error(err: dict) -> str:
    """Translates raw Pydantic validation errors into simple, clear human language."""
    loc = err.get("loc", [])
    field = str(loc[-1]) if loc else "field"
    err_type = err.get("type", "")
    msg = err.get("msg", "")
    ctx = err.get("ctx", {}) or {}

    field_names = {
        "password": "Password",
        "newPassword": "New password",
        "new_password": "New password",
        "email": "Email address",
        "username": "Full name",
        "fullName": "Full name",
        "full_name": "Full name",
        "token": "Verification code",
        "otp": "Verification code",
    }
    field_display = field_names.get(field, field.replace("_", " ").capitalize())

    if "string_too_short" in err_type or "at least" in msg.lower():
        min_len = ctx.get("min_length", 8)
        return f"{field_display} must be at least {min_len} characters long."
    if "string_too_long" in err_type or "at most" in msg.lower():
        max_len = ctx.get("max_length", 128)
        return f"{field_display} cannot exceed {max_len} characters."
    if "missing" in err_type or "field required" in msg.lower():
        return f"{field_display} ({field}) is required. Please fill it in."
    if "greater_than_equal" in err_type:
        return f"{field_display} ({field}) must be >= {ctx.get('ge')}."
    if "less_than_equal" in err_type:
        return f"{field_display} ({field}) must be <= {ctx.get('le')}."
    if "greater_than" in err_type:
        return f"{field_display} ({field}) must be > {ctx.get('gt')}."
    if "less_than" in err_type:
        return f"{field_display} ({field}) must be < {ctx.get('lt')}."
    if "float_parsing" in err_type or "int_parsing" in err_type or "finite_number" in err_type:
        return f"{field_display} ({field}) must be a valid finite number."
    if "email" in field.lower() or "email" in err_type or "email" in msg.lower():
        return "Please enter a valid email address."
    if "value_error" in err_type:
        clean_msg = msg.removeprefix("Value error, ").strip()
        return clean_msg or f"{field_display} ({field}) is invalid."
    if "password" in field.lower():
        return f"{field_display} is invalid. Please choose a secure password."
    return f"Please check {field_display.lower()} ({field}): {msg}" if msg else f"Please check {field_display.lower()}."


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings.validate_production_safety()
    # Initialize all database tables on startup
    await init_db()
    async with AsyncSessionLocal() as db:
        await AuthService.ensure_bootstrap_admin(db)
    print("[QureSight Backend] Database Initialized & Connected.")
    app.state.warmup_summary = None
    env_name = (settings.APP_ENV or "").strip().lower()
    if settings.ENABLE_STARTUP_WARMUP and env_name != "test":
        from app.api.routes.inference import warmup_core_models

        summary = warmup_core_models(include_cardiac_onnx=settings.WARMUP_CARDIAC_ONNX)
        app.state.warmup_summary = summary
        logger.info(
            "Startup model warm-up finished in %.1f ms (models=%s, errors=%s)",
            summary["total_warmup_ms"],
            list(summary["models_ms"].keys()),
            summary["errors"],
        )
    yield


app = FastAPI(
    title="QureSight Hybrid Quantum ML Platform Backend",
    version="1.0.0",
    lifespan=lifespan,
)


@app.middleware("http")
async def security_and_correlation_middleware(request: Request, call_next):
    req_id = set_request_id(request.headers.get("x-request-id"))
    request.state.request_id = req_id

    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > settings.MAX_JSON_BODY_BYTES:
                return JSONResponse(
                    status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                    content={
                        "detail": f"Request payload exceeds maximum allowed size ({settings.MAX_JSON_BODY_BYTES} bytes).",
                        "message": "Request payload too large.",
                        "requestId": req_id,
                    },
                    headers={"X-Request-ID": req_id},
                )
        except ValueError:
            return JSONResponse(
                status_code=status.HTTP_400_BAD_REQUEST,
                content={"detail": "Invalid Content-Length header.", "message": "Invalid Content-Length header.", "requestId": req_id},
                headers={"X-Request-ID": req_id},
            )

    t0 = time.perf_counter()
    response = await call_next(request)
    duration_ms = (time.perf_counter() - t0) * 1000.0
    perf_monitor.record(request.method, request.url.path, response.status_code, duration_ms)
    if request.url.path.startswith("/inference"):
        _gc_counter = getattr(app.state, "_inference_gc_counter", 0) + 1
        app.state._inference_gc_counter = _gc_counter
        if _gc_counter % 20 == 0:
            gc.collect()
    response.headers.setdefault("X-Request-ID", req_id)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    return response


# Custom validation error handler for simple, human-friendly messages
@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    errors = exc.errors()
    if errors:
        primary_msg = humanize_validation_error(errors[0])
    else:
        primary_msg = "Please check your information and try again."

    req_id = getattr(request.state, "request_id", None) or get_request_id()
    return JSONResponse(
        status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
        content={
            "detail": primary_msg,
            "message": primary_msg,
            "requestId": req_id,
        },
        headers={"X-Request-ID": req_id},
    )


# Explicit HTTP exception handler ensuring correct status codes and JSON formatting
@app.exception_handler(StarletteHTTPException)
async def custom_http_exception_handler(request: Request, exc: StarletteHTTPException):
    detail = exc.detail if isinstance(exc.detail, str) else str(exc.detail)
    headers = dict(getattr(exc, "headers", None) or {})
    req_id = getattr(request.state, "request_id", None) or get_request_id()
    headers.setdefault("X-Request-ID", req_id)
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "detail": detail,
            "message": detail,
            "requestId": req_id,
        },
        headers=headers,
    )


# General catch-all exception handler preventing opaque stack/secret/PHI leakage
@app.exception_handler(Exception)
async def general_exception_handler(request: Request, exc: Exception):
    req_id = getattr(request.state, "request_id", None) or get_request_id()
    logger.error(
        "Unhandled server exception [%s] on %s %s (request_id=%s)",
        type(exc).__name__,
        request.method,
        request.url.path,
        req_id,
    )
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={
            "detail": "An internal server error occurred.",
            "message": "An internal server error occurred.",
            "requestId": req_id,
        },
        headers={"X-Request-ID": req_id},
    )

# CORS configuration allowing Next.js frontend on port 3000, Render, and Vercel domains
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "https://quresight-frontend.onrender.com",
        settings.FRONTEND_URL,
    ],
    allow_origin_regex=r"https://.*\.onrender\.com|https://.*\.vercel\.app|http://localhost:.*|http://127\.0\.0\.1:.*",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.add_middleware(
    SessionMiddleware,
    secret_key=settings.JWT_SECRET_KEY,
)

app.include_router(auth_router)
app.include_router(user_router)
app.include_router(datasets_router)
app.include_router(screenings_router)
app.include_router(notifications_router)
app.include_router(inference_router)
app.include_router(benchmarks_router)
app.include_router(research_router)
app.include_router(ecg_router)
app.include_router(lab_router)
app.include_router(clinical_router)
app.include_router(admin_router)
app.include_router(security_demo_router)


@app.get("/")
async def root():
    return {
        "service": "QureSight Hybrid Quantum ML Platform Backend",
        "status": "online",
        "version": "1.0.0",
        "documentation": "/docs",
        "health": "/health",
    }


@app.get("/health")
async def health_check():
    return {
        "status": "healthy",
        "service": "quresight-ml-platform-backend",
    }