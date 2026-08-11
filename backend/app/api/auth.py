from datetime import datetime, timedelta, timezone
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import delete, select
from app.database.connection import get_db
from app.models.database import PersonalAccessToken, TrustedDevice, User
from app.schemas.user import (
    UserCreate, UserLogin, UserResponse, TokenResponse,
    LoginResponse, TotpSetupResponse, TotpEnableRequest,
    TotpDisableRequest, TotpVerifyRequest, TotpVerifyResponse,
    TrustedDeviceResponse, ChangePasswordRequest,
    PatCreateRequest, PatCreateResponse, PatResponse,
    UserNotificationUpdate, UserCalendarExportUpdate,
)
from app.security.auth import hash_password, verify_password, create_access_token, verify_token
from app.security.dependencies import get_current_user, get_current_user_session_only
from app.security.pat import generate_pat, hash_pat, pat_display_prefix, pat_expiry
from app.security.rate_limit import limiter
from app.security.totp import (
    generate_totp_secret, get_totp_uri,
    verify_totp_code, encrypt_totp_secret, decrypt_totp_secret,
)
from app.security.trusted_device import (
    device_expiry, device_label, generate_device_token, hash_device_token,
)
from app.config import get_settings

router = APIRouter(prefix="/api/auth", tags=["auth"])
settings = get_settings()

_PARTIAL_TOKEN_TTL = timedelta(minutes=5)
MAX_PATS_PER_USER = 25


async def _purge_expired_devices(db: AsyncSession, user_id: int) -> None:
    """Drop this user's trusted devices whose window has closed."""
    await db.execute(
        delete(TrustedDevice).where(
            TrustedDevice.user_id == user_id,
            TrustedDevice.expires_at <= datetime.now(timezone.utc),
        )
    )


async def _consume_trusted_device(
    db: AsyncSession, user: User, token: Optional[str]
) -> Optional[TrustedDevice]:
    """Return the live TrustedDevice matching `token` for `user`, sliding its expiry.

    Returns None when the feature is off, no token was sent, or the token is
    unknown / expired / belongs to another account.
    """
    if not token or settings.trusted_device_expire_days <= 0:
        return None

    now = datetime.now(timezone.utc)
    result = await db.execute(
        select(TrustedDevice).where(
            TrustedDevice.token_hash == hash_device_token(token),
            TrustedDevice.user_id == user.id,
            TrustedDevice.expires_at > now,
        )
    )
    device = result.scalar_one_or_none()
    if device is None:
        return None

    # Sliding window: an actively used browser keeps its trust.
    device.last_used_at = now
    device.expires_at = device_expiry(settings.trusted_device_expire_days)
    return device


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
@limiter.limit("5/hour")
async def register(request: Request, user_data: UserCreate, db: AsyncSession = Depends(get_db)):
    if not settings.registration_enabled:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Registration is disabled")
    # Check username
    result = await db.execute(select(User).where(User.username == user_data.username))
    if result.scalar_one_or_none():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Username already taken")

    # Check email
    result = await db.execute(select(User).where(User.email == user_data.email))
    if result.scalar_one_or_none():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email already registered")

    user = User(
        username=user_data.username,
        email=user_data.email,
        hashed_password=hash_password(user_data.password),
    )
    db.add(user)
    await db.flush()
    await db.refresh(user)

    token = create_access_token({"sub": str(user.id)})
    return TokenResponse(access_token=token)


@router.post("/login", response_model=LoginResponse)
@limiter.limit("10/minute")
async def login(request: Request, credentials: UserLogin, db: AsyncSession = Depends(get_db)):
    # Accept username or email in the username field
    result = await db.execute(select(User).where(User.username == credentials.username))
    user = result.scalar_one_or_none()
    if not user:
        result = await db.execute(select(User).where(User.email == credentials.username))
        user = result.scalar_one_or_none()

    if not user or not verify_password(credentials.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid credentials",
        )

    # If TOTP is enabled (both globally and for this user), return a partial challenge token
    if settings.totp_required and user.totp_enabled:
        await _purge_expired_devices(db, user.id)
        device = await _consume_trusted_device(db, user, credentials.device_token)
        if device is not None:
            # Known browser: the password already proved identity, skip the second factor.
            token = create_access_token({"sub": str(user.id)})
            return LoginResponse(access_token=token, device_id=device.id)

        partial_token = create_access_token(
            {"sub": str(user.id), "partial": True},
            expires_delta=_PARTIAL_TOKEN_TTL,
        )
        return LoginResponse(totp_required=True, partial_token=partial_token)

    token = create_access_token({"sub": str(user.id)})
    return LoginResponse(access_token=token)


@router.post("/totp/verify", response_model=TotpVerifyResponse)
@limiter.limit("5/minute")
async def totp_verify(request: Request, data: TotpVerifyRequest, db: AsyncSession = Depends(get_db)):
    """Exchange a partial token + TOTP code for a full JWT."""
    payload = verify_token(data.partial_token)
    if payload is None or not payload.get("partial"):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")

    user_id = payload.get("sub")
    if not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token")

    result = await db.execute(select(User).where(User.id == int(user_id)))
    user = result.scalar_one_or_none()
    if not user or not user.is_active or not user.totp_enabled or user.totp_secret is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid request")

    secret = decrypt_totp_secret(bytes(user.totp_secret))
    if not verify_totp_code(secret, data.code):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid TOTP code")

    token = create_access_token({"sub": str(user.id)})

    if not data.remember_device or settings.trusted_device_expire_days <= 0:
        return TotpVerifyResponse(access_token=token)

    await _purge_expired_devices(db, user.id)
    device_token = generate_device_token()
    device = TrustedDevice(
        user_id=user.id,
        token_hash=hash_device_token(device_token),
        label=device_label(request.headers.get("user-agent")),
        expires_at=device_expiry(settings.trusted_device_expire_days),
    )
    db.add(device)
    await db.flush()
    await db.refresh(device)

    return TotpVerifyResponse(
        access_token=token,
        device_token=device_token,
        device_id=device.id,
        device_expires_at=device.expires_at,
    )


@router.get("/me", response_model=UserResponse)
async def me(current_user: User = Depends(get_current_user)):
    return current_user


@router.patch("/me/notifications", response_model=UserResponse)
async def update_notification_settings(
    data: UserNotificationUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if data.telegram_chat_id is not None:
        current_user.telegram_chat_id = data.telegram_chat_id or None
    if data.notification_email is not None:
        current_user.notification_email = data.notification_email or None
    await db.commit()
    await db.refresh(current_user)
    return current_user


@router.patch("/me/calendar-export", response_model=UserResponse)
async def update_calendar_export_settings(
    data: UserCalendarExportUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    if data.ical_include_events is not None:
        current_user.ical_include_events = data.ical_include_events
    if data.ical_include_tasks is not None:
        current_user.ical_include_tasks = data.ical_include_tasks
    if data.ical_include_journal is not None:
        current_user.ical_include_journal = data.ical_include_journal
    if data.ical_include_field_dates is not None:
        current_user.ical_include_field_dates = data.ical_include_field_dates
    await db.commit()
    await db.refresh(current_user)
    return current_user


# ── Trusted devices (requires full authentication) ──────────────────────────

@router.get("/me/devices", response_model=List[TrustedDeviceResponse])
async def list_trusted_devices(
    current_user: User = Depends(get_current_user_session_only),
    db: AsyncSession = Depends(get_db),
):
    await _purge_expired_devices(db, current_user.id)
    result = await db.execute(
        select(TrustedDevice)
        .where(TrustedDevice.user_id == current_user.id)
        .order_by(TrustedDevice.created_at.desc())
    )
    return result.scalars().all()


@router.delete("/me/devices", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_all_trusted_devices(
    current_user: User = Depends(get_current_user_session_only),
    db: AsyncSession = Depends(get_db),
):
    await db.execute(delete(TrustedDevice).where(TrustedDevice.user_id == current_user.id))
    await db.commit()


@router.delete("/me/devices/{device_id}", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_trusted_device(
    device_id: int,
    current_user: User = Depends(get_current_user_session_only),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(TrustedDevice).where(
            TrustedDevice.id == device_id,
            TrustedDevice.user_id == current_user.id,
        )
    )
    device = result.scalar_one_or_none()
    if device is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Device not found")
    await db.delete(device)
    await db.commit()


# ── Personal access tokens (session auth only — a PAT cannot manage PATs) ───

@router.post("/me/tokens", response_model=PatCreateResponse, status_code=status.HTTP_201_CREATED)
async def create_personal_access_token(
    data: PatCreateRequest,
    current_user: User = Depends(get_current_user_session_only),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(PersonalAccessToken).where(PersonalAccessToken.user_id == current_user.id)
    )
    if len(result.scalars().all()) >= MAX_PATS_PER_USER:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Token limit reached")

    token = generate_pat()
    pat = PersonalAccessToken(
        user_id=current_user.id,
        token_hash=hash_pat(token),
        token_prefix=pat_display_prefix(token),
        name=data.name,
        scope=data.scope,
        expires_at=pat_expiry(data.expires_in_days),
    )
    db.add(pat)
    await db.flush()
    await db.refresh(pat)

    return PatCreateResponse(
        token=token,
        id=pat.id,
        name=pat.name,
        token_prefix=pat.token_prefix,
        scope=pat.scope,
        expires_at=pat.expires_at,
        last_used_at=pat.last_used_at,
        created_at=pat.created_at,
    )


@router.get("/me/tokens", response_model=List[PatResponse])
async def list_personal_access_tokens(
    current_user: User = Depends(get_current_user_session_only),
    db: AsyncSession = Depends(get_db),
):
    # Expired tokens are NOT purged: they stay listed (marked expired in the
    # UI) so the user can see and clean them up; auth rejects them anyway.
    result = await db.execute(
        select(PersonalAccessToken)
        .where(PersonalAccessToken.user_id == current_user.id)
        .order_by(PersonalAccessToken.created_at.desc())
    )
    return result.scalars().all()


@router.delete("/me/tokens", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_all_personal_access_tokens(
    current_user: User = Depends(get_current_user_session_only),
    db: AsyncSession = Depends(get_db),
):
    await db.execute(
        delete(PersonalAccessToken).where(PersonalAccessToken.user_id == current_user.id)
    )
    await db.commit()


@router.delete("/me/tokens/{token_id}", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_personal_access_token(
    token_id: int,
    current_user: User = Depends(get_current_user_session_only),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(
        select(PersonalAccessToken).where(
            PersonalAccessToken.id == token_id,
            PersonalAccessToken.user_id == current_user.id,
        )
    )
    pat = result.scalar_one_or_none()
    if pat is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Token not found")
    await db.delete(pat)
    await db.commit()


# ── TOTP management (requires full authentication) ──────────────────────────

@router.post("/change-password", status_code=status.HTTP_204_NO_CONTENT)
async def change_password(
    data: ChangePasswordRequest,
    current_user: User = Depends(get_current_user_session_only),
    db: AsyncSession = Depends(get_db),
):
    if not verify_password(data.current_password, current_user.hashed_password):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid current password")
    if len(data.new_password) < 8:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail="Password must be at least 8 characters")
    current_user.hashed_password = hash_password(data.new_password)
    # A password change invalidates every remembered browser. Personal access
    # tokens deliberately survive: they don't derive from the password and are
    # meant for long-lived automations (same convention as GitHub PATs).
    await db.execute(delete(TrustedDevice).where(TrustedDevice.user_id == current_user.id))
    await db.commit()


@router.post("/totp/setup", response_model=TotpSetupResponse)
async def totp_setup(current_user: User = Depends(get_current_user_session_only)):
    """Generate a new TOTP secret + provisioning URI. Does NOT enable TOTP yet."""
    secret = generate_totp_secret()
    uri = get_totp_uri(secret, current_user.username, issuer=settings.app_name)
    return TotpSetupResponse(secret=secret, otpauth_url=uri)


@router.post("/totp/enable", response_model=UserResponse)
async def totp_enable(
    data: TotpEnableRequest,
    current_user: User = Depends(get_current_user_session_only),
    db: AsyncSession = Depends(get_db),
):
    """Verify the first TOTP code and activate 2FA for the account."""
    if not verify_totp_code(data.secret, data.code):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid TOTP code")

    current_user.totp_secret = encrypt_totp_secret(data.secret)
    current_user.totp_enabled = True
    await db.commit()
    await db.refresh(current_user)
    return current_user


@router.post("/totp/disable", response_model=UserResponse)
async def totp_disable(
    data: TotpDisableRequest,
    current_user: User = Depends(get_current_user_session_only),
    db: AsyncSession = Depends(get_db),
):
    """Disable TOTP after confirming the account password."""
    if not verify_password(data.password, current_user.hashed_password):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid password")

    current_user.totp_secret = None
    current_user.totp_enabled = False
    # Remembered browsers only exist to skip TOTP — drop them with it.
    await db.execute(delete(TrustedDevice).where(TrustedDevice.user_id == current_user.id))
    await db.commit()
    await db.refresh(current_user)
    return current_user
