from datetime import datetime, timedelta, timezone

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from app.database.connection import get_db
from app.models.database import PersonalAccessToken, User
from app.models.enums import PatScope
from app.security.auth import verify_access_token
from app.security.pat import hash_pat, is_pat

security = HTTPBearer()

_SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})
_LAST_USED_UPDATE_INTERVAL = timedelta(minutes=5)


def _credentials_exception() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )


async def _resolve_pat_user(request: Request, token: str, db: AsyncSession) -> User:
    now = datetime.now(timezone.utc)
    result = await db.execute(
        select(PersonalAccessToken).where(PersonalAccessToken.token_hash == hash_pat(token))
    )
    pat = result.scalar_one_or_none()
    if pat is None or (pat.expires_at is not None and pat.expires_at <= now):
        raise _credentials_exception()

    result = await db.execute(select(User).where(User.id == pat.user_id))
    user = result.scalar_one_or_none()
    if user is None or not user.is_active:
        raise _credentials_exception()

    if pat.scope == PatScope.READ and request.method not in _SAFE_METHODS:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Token scope 'read' does not permit this operation",
        )

    # Throttled: writing on every request would turn each GET into a DB write.
    if pat.last_used_at is None or now - pat.last_used_at > _LAST_USED_UPDATE_INTERVAL:
        pat.last_used_at = now  # committed by get_db at end of request

    request.state.auth_via_pat = True
    return user


async def get_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials = Depends(security),
    db: AsyncSession = Depends(get_db),
) -> User:
    token = credentials.credentials
    if is_pat(token):
        return await _resolve_pat_user(request, token, db)

    payload = verify_access_token(token)
    if payload is None:
        raise _credentials_exception()

    user_id: int = payload.get("sub")
    if user_id is None:
        raise _credentials_exception()

    result = await db.execute(select(User).where(User.id == int(user_id)))
    user = result.scalar_one_or_none()
    if user is None or not user.is_active:
        raise _credentials_exception()
    return user


async def get_current_user_session_only(
    request: Request,
    current_user: User = Depends(get_current_user),
) -> User:
    """Reject personal access tokens on credential-management endpoints."""
    if getattr(request.state, "auth_via_pat", False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Personal access tokens cannot manage account security settings",
        )
    return current_user
