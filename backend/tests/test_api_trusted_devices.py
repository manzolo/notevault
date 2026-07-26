"""Tests for trusted devices — "remember this device" skips only the TOTP step."""
from datetime import datetime, timedelta, timezone

import pyotp
import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.config import get_settings
from app.models.database import TrustedDevice
from app.security.trusted_device import hash_device_token


@pytest.fixture(autouse=True)
def force_totp_required():
    """Force totp_required=True for all tests in this module."""
    settings = get_settings()
    original = settings.totp_required
    settings.totp_required = True
    yield
    settings.totp_required = original


async def _register_with_totp(client: AsyncClient, username: str, email: str, password: str):
    resp = await client.post("/api/auth/register", json={
        "username": username, "email": email, "password": password,
    })
    assert resp.status_code == 201
    headers = {"Authorization": f"Bearer {resp.json()['access_token']}"}

    setup = await client.post("/api/auth/totp/setup", headers=headers)
    secret = setup.json()["secret"]
    enable = await client.post("/api/auth/totp/enable", headers=headers, json={
        "secret": secret, "code": pyotp.TOTP(secret).now(),
    })
    assert enable.status_code == 200

    return {"username": username, "password": password, "secret": secret, "headers": headers}


@pytest.fixture
async def totp_user(client: AsyncClient):
    return await _register_with_totp(client, "deviceuser", "device@example.com", "securepassword123")


@pytest.fixture
async def other_totp_user(client: AsyncClient):
    return await _register_with_totp(client, "otherdevice", "otherdevice@example.com", "securepassword456")


async def _login(client: AsyncClient, user, device_token: str | None = None):
    payload = {"username": user["username"], "password": user["password"]}
    if device_token is not None:
        payload["device_token"] = device_token
    return await client.post("/api/auth/login", json=payload)


async def _remember_device(client: AsyncClient, user) -> str:
    """Full login + TOTP with remember_device, returning the issued device token."""
    login = await _login(client, user)
    assert login.json()["totp_required"] is True
    verify = await client.post("/api/auth/totp/verify", json={
        "partial_token": login.json()["partial_token"],
        "code": pyotp.TOTP(user["secret"]).now(),
        "remember_device": True,
    })
    assert verify.status_code == 200
    token = verify.json()["device_token"]
    assert token
    return token


# ── Issuing ─────────────────────────────────────────────────────────────────

async def test_verify_without_remember_issues_no_device_token(client: AsyncClient, totp_user):
    login = await _login(client, totp_user)
    verify = await client.post("/api/auth/totp/verify", json={
        "partial_token": login.json()["partial_token"],
        "code": pyotp.TOTP(totp_user["secret"]).now(),
    })
    assert verify.status_code == 200
    assert verify.json()["access_token"]
    assert verify.json()["device_token"] is None
    assert verify.json()["device_id"] is None


async def test_verify_with_remember_issues_device_token(client: AsyncClient, totp_user):
    login = await _login(client, totp_user)
    verify = await client.post("/api/auth/totp/verify", json={
        "partial_token": login.json()["partial_token"],
        "code": pyotp.TOTP(totp_user["secret"]).now(),
        "remember_device": True,
    }, headers={"User-Agent": "Mozilla/5.0 TestBrowser"})
    assert verify.status_code == 200
    data = verify.json()
    assert data["device_token"]
    assert data["device_id"]
    assert data["device_expires_at"]


async def test_device_token_is_stored_hashed_only(client: AsyncClient, totp_user, db_session):
    token = await _remember_device(client, totp_user)
    device = (await db_session.execute(select(TrustedDevice))).scalar_one()
    assert device.token_hash == hash_device_token(token)
    assert token not in device.token_hash


async def test_device_label_comes_from_user_agent(client: AsyncClient, totp_user, db_session):
    login = await _login(client, totp_user)
    await client.post("/api/auth/totp/verify", json={
        "partial_token": login.json()["partial_token"],
        "code": pyotp.TOTP(totp_user["secret"]).now(),
        "remember_device": True,
    }, headers={"User-Agent": "Mozilla/5.0 TestBrowser"})
    device = (await db_session.execute(select(TrustedDevice))).scalar_one()
    assert device.label == "Mozilla/5.0 TestBrowser"


# ── Consuming ───────────────────────────────────────────────────────────────

async def test_login_without_device_token_still_requires_totp(client: AsyncClient, totp_user):
    resp = await _login(client, totp_user)
    assert resp.status_code == 200
    assert resp.json()["totp_required"] is True
    assert resp.json()["access_token"] is None


async def test_device_token_skips_totp_on_next_login(client: AsyncClient, totp_user):
    token = await _remember_device(client, totp_user)

    resp = await _login(client, totp_user, device_token=token)
    assert resp.status_code == 200
    body = resp.json()
    assert body["totp_required"] is False
    assert body["access_token"]
    assert body["device_id"]


async def test_device_token_does_not_bypass_the_password(client: AsyncClient, totp_user):
    token = await _remember_device(client, totp_user)

    resp = await client.post("/api/auth/login", json={
        "username": totp_user["username"], "password": "wrongpassword", "device_token": token,
    })
    assert resp.status_code == 401


async def test_device_token_of_another_user_is_rejected(client: AsyncClient, totp_user, other_totp_user):
    token = await _remember_device(client, totp_user)

    resp = await _login(client, other_totp_user, device_token=token)
    assert resp.json()["totp_required"] is True


async def test_unknown_device_token_is_rejected(client: AsyncClient, totp_user):
    resp = await _login(client, totp_user, device_token="not-a-real-token")
    assert resp.json()["totp_required"] is True


async def test_expired_device_token_falls_back_to_totp(client: AsyncClient, totp_user, db_session):
    token = await _remember_device(client, totp_user)

    device = (await db_session.execute(select(TrustedDevice))).scalar_one()
    device.expires_at = datetime.now(timezone.utc) - timedelta(days=1)
    await db_session.commit()

    resp = await _login(client, totp_user, device_token=token)
    assert resp.json()["totp_required"] is True
    # …and the stale row is purged
    assert (await db_session.execute(select(TrustedDevice))).scalars().all() == []


async def test_successful_use_slides_the_expiry(client: AsyncClient, totp_user, db_session):
    token = await _remember_device(client, totp_user)

    device = (await db_session.execute(select(TrustedDevice))).scalar_one()
    device.expires_at = datetime.now(timezone.utc) + timedelta(days=2)
    await db_session.commit()

    resp = await _login(client, totp_user, device_token=token)
    assert resp.json()["totp_required"] is False

    await db_session.refresh(device)
    settings = get_settings()
    assert device.expires_at > datetime.now(timezone.utc) + timedelta(
        days=settings.trusted_device_expire_days - 1
    )
    assert device.last_used_at is not None


async def test_feature_disabled_when_expiry_is_zero(client: AsyncClient, totp_user):
    token = await _remember_device(client, totp_user)

    settings = get_settings()
    original = settings.trusted_device_expire_days
    settings.trusted_device_expire_days = 0
    try:
        resp = await _login(client, totp_user, device_token=token)
        assert resp.json()["totp_required"] is True
    finally:
        settings.trusted_device_expire_days = original


# ── Management ──────────────────────────────────────────────────────────────

async def test_list_devices(client: AsyncClient, totp_user):
    await _remember_device(client, totp_user)

    resp = await client.get("/api/auth/me/devices", headers=totp_user["headers"])
    assert resp.status_code == 200
    devices = resp.json()
    assert len(devices) == 1
    assert "expires_at" in devices[0]
    assert "token_hash" not in devices[0]


async def test_list_devices_is_per_user(client: AsyncClient, totp_user, other_totp_user):
    await _remember_device(client, totp_user)

    resp = await client.get("/api/auth/me/devices", headers=other_totp_user["headers"])
    assert resp.json() == []


async def test_revoke_device_forces_totp_again(client: AsyncClient, totp_user):
    token = await _remember_device(client, totp_user)
    device_id = (await client.get("/api/auth/me/devices", headers=totp_user["headers"])).json()[0]["id"]

    resp = await client.delete(f"/api/auth/me/devices/{device_id}", headers=totp_user["headers"])
    assert resp.status_code == 204

    assert (await _login(client, totp_user, device_token=token)).json()["totp_required"] is True


async def test_revoke_device_of_another_user_returns_404(client: AsyncClient, totp_user, other_totp_user):
    await _remember_device(client, totp_user)
    device_id = (await client.get("/api/auth/me/devices", headers=totp_user["headers"])).json()[0]["id"]

    resp = await client.delete(f"/api/auth/me/devices/{device_id}", headers=other_totp_user["headers"])
    assert resp.status_code == 404


async def test_revoke_all_devices(client: AsyncClient, totp_user):
    token = await _remember_device(client, totp_user)

    resp = await client.delete("/api/auth/me/devices", headers=totp_user["headers"])
    assert resp.status_code == 204
    assert (await client.get("/api/auth/me/devices", headers=totp_user["headers"])).json() == []
    assert (await _login(client, totp_user, device_token=token)).json()["totp_required"] is True


async def test_devices_endpoint_requires_auth(client: AsyncClient):
    assert (await client.get("/api/auth/me/devices")).status_code in (401, 403)


async def test_change_password_revokes_devices(client: AsyncClient, totp_user):
    token = await _remember_device(client, totp_user)

    resp = await client.post("/api/auth/change-password", headers=totp_user["headers"], json={
        "current_password": totp_user["password"], "new_password": "brandnewpassword123",
    })
    assert resp.status_code == 204

    login = await client.post("/api/auth/login", json={
        "username": totp_user["username"], "password": "brandnewpassword123", "device_token": token,
    })
    assert login.json()["totp_required"] is True


async def test_disable_totp_revokes_devices(client: AsyncClient, totp_user, db_session):
    await _remember_device(client, totp_user)

    resp = await client.post("/api/auth/totp/disable", headers=totp_user["headers"], json={
        "password": totp_user["password"],
    })
    assert resp.status_code == 200
    assert (await db_session.execute(select(TrustedDevice))).scalars().all() == []
