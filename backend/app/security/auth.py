from datetime import datetime, timedelta, timezone
from typing import Optional
import bcrypt
import jwt
from app.config import get_settings

settings = get_settings()

_BCRYPT_ROUNDS = 12


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt(rounds=_BCRYPT_ROUNDS)).decode()


def verify_password(plain_password: str, hashed_password: str) -> bool:
    return bcrypt.checkpw(plain_password.encode(), hashed_password.encode())


def create_access_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    to_encode = data.copy()
    if expires_delta:
        expire = datetime.now(timezone.utc) + expires_delta
    else:
        expire = datetime.now(timezone.utc) + timedelta(days=settings.access_token_expire_days)
    to_encode.update({"exp": expire})
    return jwt.encode(to_encode, settings.secret_key, algorithm=settings.algorithm)


def verify_token(token: str) -> Optional[dict]:
    try:
        return jwt.decode(token, settings.secret_key, algorithms=[settings.algorithm])
    except jwt.exceptions.InvalidTokenError:
        return None


def verify_access_token(token: str) -> Optional[dict]:
    """Like verify_token, but only for tokens that grant access.

    Login hands out a short-lived "partial" JWT before the TOTP step: it is
    signed with the same key but proves the password only, so it must never
    authenticate anything except POST /api/auth/totp/verify.
    """
    payload = verify_token(token)
    if payload is None or payload.get("partial"):
        return None
    return payload
