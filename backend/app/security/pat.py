"""Opaque personal access tokens (PAT) for programmatic API access.

The token is generated server-side, shown to the user exactly once, and stored
only as a SHA-256 hash — a database leak alone cannot be replayed against the
API. The "nvp_" prefix lets the auth dependency and the rate limiter tell a
PAT apart from a JWT without parsing it.
"""
import hashlib
import secrets
from datetime import datetime, timedelta, timezone
from typing import Optional

PAT_PREFIX = "nvp_"
_TOKEN_BYTES = 32
_DISPLAY_PREFIX_LEN = 12  # "nvp_" + first 8 chars, safe to show in the UI


def generate_pat() -> str:
    """Return a fresh opaque token (never stored in clear)."""
    return PAT_PREFIX + secrets.token_urlsafe(_TOKEN_BYTES)


def hash_pat(token: str) -> str:
    """SHA-256 hex digest — the only form persisted."""
    return hashlib.sha256(token.encode()).hexdigest()


def is_pat(token: str) -> bool:
    return token.startswith(PAT_PREFIX)


def pat_display_prefix(token: str) -> str:
    return token[:_DISPLAY_PREFIX_LEN]


def pat_expiry(days: Optional[int]) -> Optional[datetime]:
    """None means the token never expires."""
    if days is None:
        return None
    return datetime.now(timezone.utc) + timedelta(days=days)
