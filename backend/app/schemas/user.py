from datetime import datetime
from typing import Optional
from pydantic import BaseModel, ConfigDict, EmailStr, Field


class UserCreate(BaseModel):
    username: str = Field(..., min_length=1, max_length=150)
    email: EmailStr
    password: str = Field(..., min_length=8)


class UserLogin(BaseModel):
    username: str
    password: str
    # Opaque "remember this device" token; when valid it skips the TOTP step only.
    device_token: Optional[str] = None


class UserResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str
    email: str
    is_active: bool
    totp_enabled: bool
    calendar_token: Optional[str] = None
    ical_include_events: bool = True
    ical_include_tasks: bool = True
    ical_include_journal: bool = False
    ical_include_field_dates: bool = False
    telegram_chat_id: Optional[str] = None
    notification_email: Optional[str] = None
    created_at: datetime


class UserCalendarExportUpdate(BaseModel):
    ical_include_events: Optional[bool] = None
    ical_include_tasks: Optional[bool] = None
    ical_include_journal: Optional[bool] = None
    ical_include_field_dates: Optional[bool] = None


class UserNotificationUpdate(BaseModel):
    telegram_chat_id: Optional[str] = None
    notification_email: Optional[str] = None


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"


class LoginResponse(BaseModel):
    """Login endpoint response — either a full token or a TOTP challenge."""
    access_token: Optional[str] = None
    token_type: str = "bearer"
    totp_required: bool = False
    partial_token: Optional[str] = None
    # Set when a trusted device token was accepted, so the client can highlight
    # the matching row in the device list.
    device_id: Optional[int] = None


class TotpSetupResponse(BaseModel):
    secret: str
    otpauth_url: str


class TotpEnableRequest(BaseModel):
    secret: str
    code: str


class TotpDisableRequest(BaseModel):
    password: str


class TotpVerifyRequest(BaseModel):
    partial_token: str
    code: str
    # When true, issue a trusted-device token so this browser can skip TOTP next time.
    remember_device: bool = False


class TotpVerifyResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    device_token: Optional[str] = None
    device_id: Optional[int] = None
    device_expires_at: Optional[datetime] = None


class TrustedDeviceResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    label: Optional[str] = None
    expires_at: datetime
    last_used_at: Optional[datetime] = None
    created_at: datetime


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str
