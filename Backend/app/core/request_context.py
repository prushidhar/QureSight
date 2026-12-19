import re
import uuid
from contextvars import ContextVar

_REQUEST_ID_CTX: ContextVar[str] = ContextVar("quresight_request_id", default="")
_SAFE_REQ_ID_RE = re.compile(r"^[A-Za-z0-9_.-]{8,64}$")


def set_request_id(request_id: str | None) -> str:
    """Sets an opaque correlation ID for the active request, generating a UUID4 if absent or malformed."""
    cleaned = (request_id or "").strip()
    if not _SAFE_REQ_ID_RE.match(cleaned):
        cleaned = str(uuid.uuid4())
    _REQUEST_ID_CTX.set(cleaned)
    return cleaned


def get_request_id() -> str:
    """Returns the current correlation ID, generating one on demand outside HTTP context."""
    current = _REQUEST_ID_CTX.get()
    if not current:
        current = str(uuid.uuid4())
        _REQUEST_ID_CTX.set(current)
    return current


def sanitize_opaque_id(value: str | int | None, max_len: int = 128) -> str | None:
    """Normalizes resource identifiers for audit storage, stripping control characters."""
    if value is None:
        return None
    text = str(value).replace("\r", "").replace("\n", "").strip()
    if not text:
        return None
    return text[:max_len]
