import ipaddress
import os
from pydantic_settings import BaseSettings, SettingsConfigDict


DEFAULT_DEV_JWT_SECRET = "quresight_super_secret_development_jwt_key_2026_sih"


class Settings(BaseSettings):

    # =========================================================
    # RUNTIME ENVIRONMENT
    # =========================================================

    APP_ENV: str = "development"  # development | demo | test | production

    # =========================================================
    # DATABASE
    # =========================================================

    DATABASE_URL: str = "sqlite+aiosqlite:///./quresight.db"

    # =========================================================
    # JWT & SESSION CONFIGURATION (7-DAY SLIDING WINDOW)
    # =========================================================

    JWT_SECRET_KEY: str = DEFAULT_DEV_JWT_SECRET
    JWT_ALGORITHM: str = "HS256"

    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7
    SESSION_INACTIVITY_DAYS: int = 7

    # =========================================================
    # OTP SECURITY & RATE LIMITING
    # =========================================================

    OTP_EXPIRE_MINUTES: int = 15
    OTP_MAX_ATTEMPTS: int = 5
    OTP_RESEND_COOLDOWN_SECONDS: int = 60

    RATE_LIMIT_STORAGE_URL: str = "database"  # database | redis://host:port/db (memory rejected in production)
    TRUSTED_PROXY_IPS: str = ""  # comma-separated trusted proxy IPs or CIDRs
    ENABLE_DEMO_RATE_LIMIT_PROBE: bool = True

    RATE_LIMIT_AUTH_PER_MIN: int = 15
    RATE_LIMIT_PATIENT_RW_PER_MIN: int = 60
    RATE_LIMIT_INFERENCE_PER_MIN: int = 60
    RATE_LIMIT_EXPORT_PER_MIN: int = 20
    RATE_LIMIT_UPLOAD_PER_MIN: int = 20
    RATE_LIMIT_ADMIN_PER_MIN: int = 60
    RATE_LIMIT_DEMO_PROBE_PER_MIN: int = 3

    # =========================================================
    # PAYLOAD & UPLOAD SAFETY LIMITS
    # =========================================================

    MAX_JSON_BODY_BYTES: int = 1_048_576 * 8  # 8 MB ceiling for base64/tabular payloads
    MAX_UPLOAD_FILE_BYTES: int = 5 * 1024 * 1024  # 5 MB for ECG/CSV uploads

    # =========================================================
    # STARTUP MODEL WARM-UP (Sub-2s First Production Request)
    # =========================================================

    ENABLE_STARTUP_WARMUP: bool = True
    WARMUP_CARDIAC_ONNX: bool = True

    # =========================================================
    # COOKIE SECURITY
    # =========================================================

    COOKIE_SECURE: bool = False
    COOKIE_SAMESITE: str = "lax"

    # =========================================================
    # FIREBASE AUTHENTICATION & GOOGLE OAUTH
    # =========================================================

    FIREBASE_PROJECT_ID: str = ""

    GOOGLE_CLIENT_ID: str = "903190452851-l6p03q6mo7vs5234cluhjs6enotpnamh.apps.googleusercontent.com"
    GOOGLE_CLIENT_SECRET: str = ""

    GOOGLE_REDIRECT_URI: str = (
        "http://127.0.0.1:8000/auth/google/callback"
    )

    # =========================================================
    # FRONTEND
    # =========================================================

    FRONTEND_URL: str = "http://localhost:3000"

    # =========================================================
    # EMAIL / SMTP
    # =========================================================

    EMAIL_HOST: str = "smtp.gmail.com"
    EMAIL_PORT: int = 587
    EMAIL_USERNAME: str = ""
    EMAIL_PASSWORD: str = ""
    EMAIL_FROM: str = "QureSight Clinical <notifications@quresight.ai>"

    # =========================================================
    # INITIAL ADMIN BOOTSTRAP (TRUSTED SERVER ENV ONLY)
    # =========================================================

    BOOTSTRAP_ADMIN_EMAIL: str = ""
    BOOTSTRAP_ADMIN_PASSWORD: str = ""
    BOOTSTRAP_ADMIN_NAME: str = "System Administrator"

    # =========================================================
    # SETTINGS CONFIG
    # =========================================================

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def is_production(self) -> bool:
        return (self.APP_ENV or "").strip().lower() in {"prod", "production"}

    @property
    def demo_probe_enabled(self) -> bool:
        return bool(self.ENABLE_DEMO_RATE_LIMIT_PROBE) and not self.is_production

    def bootstrap_admin_emails(self) -> set[str]:
        raw = os.getenv("BOOTSTRAP_ADMIN_EMAIL") or self.BOOTSTRAP_ADMIN_EMAIL or ""
        return {item.strip().lower() for item in raw.split(",") if item.strip()}

    def parsed_trusted_proxy_networks(self) -> list[ipaddress.IPv4Network | ipaddress.IPv6Network]:
        networks: list[ipaddress.IPv4Network | ipaddress.IPv6Network] = []
        for raw in (self.TRUSTED_PROXY_IPS or "").split(","):
            item = raw.strip()
            if not item:
                continue
            try:
                networks.append(ipaddress.ip_network(item, strict=False))
            except ValueError:
                continue
        return networks

    def validate_production_safety(self) -> None:
        """Fail closed if production attempts to run with insecure defaults or memory-only rate limits."""
        if not self.is_production:
            return
        storage = (os.getenv("RATE_LIMIT_STORAGE_URL") or self.RATE_LIMIT_STORAGE_URL or "").strip().lower()
        if not storage or storage == "memory":
            raise RuntimeError(
                "Production deployments cannot use per-process in-memory rate limiting; "
                "configure RATE_LIMIT_STORAGE_URL='database' or a Redis URL."
            )
        jwt_secret = (os.getenv("JWT_SECRET_KEY") or self.JWT_SECRET_KEY or "").strip()
        if not jwt_secret or jwt_secret == DEFAULT_DEV_JWT_SECRET or len(jwt_secret) < 32:
            raise RuntimeError(
                "Production deployments require a strong JWT_SECRET_KEY (>= 32 chars) via environment."
            )


settings = Settings()