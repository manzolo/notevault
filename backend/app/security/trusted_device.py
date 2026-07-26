"""Opaque "remember this device" tokens that let a browser skip the TOTP step.

The token is generated server-side, handed to the browser once, and stored only
as a SHA-256 hash — a database leak alone cannot be replayed as a login.
The password is always still required, so a stolen device token by itself is
not enough to authenticate.
"""
import hashlib
import secrets
from datetime import datetime, timedelta, timezone

_TOKEN_BYTES = 32
_MAX_LABEL_LEN = 200


def generate_device_token() -> str:
    """Return a fresh opaque token (never stored in clear)."""
    return secrets.token_urlsafe(_TOKEN_BYTES)


def hash_device_token(token: str) -> str:
    """SHA-256 hex digest — the only form persisted."""
    return hashlib.sha256(token.encode()).hexdigest()


def device_expiry(days: int) -> datetime:
    return datetime.now(timezone.utc) + timedelta(days=days)


def device_label(user_agent: str | None) -> str | None:
    """Human-readable hint for the device list, derived from the User-Agent."""
    if not user_agent:
        return None
    return user_agent.strip()[:_MAX_LABEL_LEN] or None
