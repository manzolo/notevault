"""Tests for personal access tokens — opaque nvp_ tokens for programmatic API access."""
from datetime import datetime, timedelta, timezone

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.api.auth import MAX_PATS_PER_USER
from app.models.database import PersonalAccessToken
from app.security.pat import PAT_PREFIX, hash_pat
from app.security.rate_limit import _user_id_key


async def _create_pat(
    client: AsyncClient, headers, name="test token", scope="read_write", expires_in_days=None
):
    resp = await client.post("/api/auth/me/tokens", headers=headers, json={
        "name": name, "scope": scope, "expires_in_days": expires_in_days,
    })
    assert resp.status_code == 201
    return resp.json()


def _pat_headers(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


# ── Creation ────────────────────────────────────────────────────────────────

async def test_create_returns_token_once_with_metadata(client: AsyncClient, auth_headers):
    data = await _create_pat(client, auth_headers, name="my script", scope="read")
    assert data["token"].startswith(PAT_PREFIX)
    assert data["name"] == "my script"
    assert data["scope"] == "read"
    assert data["token_prefix"] == data["token"][:12]
    assert data["expires_at"] is None
    assert data["last_used_at"] is None


async def test_token_is_stored_hashed_only(client: AsyncClient, auth_headers, db_session):
    data = await _create_pat(client, auth_headers)
    pat = (await db_session.execute(select(PersonalAccessToken))).scalar_one()
    assert pat.token_hash == hash_pat(data["token"])
    assert data["token"] not in pat.token_hash


async def test_expiry_choices(client: AsyncClient, auth_headers):
    data = await _create_pat(client, auth_headers, expires_in_days=30)
    expires_at = datetime.fromisoformat(data["expires_at"])
    expected = datetime.now(timezone.utc) + timedelta(days=30)
    assert abs((expires_at - expected).total_seconds()) < 60

    data = await _create_pat(client, auth_headers, name="forever", expires_in_days=None)
    assert data["expires_at"] is None


async def test_invalid_expiry_is_rejected(client: AsyncClient, auth_headers):
    resp = await client.post("/api/auth/me/tokens", headers=auth_headers, json={
        "name": "bad", "scope": "read", "expires_in_days": 60,
    })
    assert resp.status_code == 422


async def test_token_limit(client: AsyncClient, auth_headers):
    for i in range(MAX_PATS_PER_USER):
        await _create_pat(client, auth_headers, name=f"token {i}")
    resp = await client.post("/api/auth/me/tokens", headers=auth_headers, json={
        "name": "one too many", "scope": "read",
    })
    assert resp.status_code == 409


# ── Authentication via PAT ──────────────────────────────────────────────────

async def test_read_pat_can_read(client: AsyncClient, auth_headers):
    data = await _create_pat(client, auth_headers, scope="read")
    resp = await client.get("/api/notes", headers=_pat_headers(data["token"]))
    assert resp.status_code == 200


async def test_read_pat_cannot_write(client: AsyncClient, auth_headers):
    data = await _create_pat(client, auth_headers, scope="read")
    resp = await client.post("/api/notes", json={"title": "nope", "content": ""},
                             headers=_pat_headers(data["token"]))
    assert resp.status_code == 403


async def test_read_write_pat_can_write(client: AsyncClient, auth_headers):
    data = await _create_pat(client, auth_headers, scope="read_write")
    resp = await client.post("/api/notes", json={"title": "via PAT", "content": ""},
                             headers=_pat_headers(data["token"]))
    assert resp.status_code == 201
    assert resp.json()["title"] == "via PAT"


async def test_pat_acts_as_its_owner(client: AsyncClient, auth_headers):
    data = await _create_pat(client, auth_headers)
    me_via_jwt = (await client.get("/api/auth/me", headers=auth_headers)).json()
    me_via_pat = (await client.get("/api/auth/me", headers=_pat_headers(data["token"]))).json()
    assert me_via_pat["id"] == me_via_jwt["id"]


async def test_expired_pat_is_rejected(client: AsyncClient, auth_headers, db_session):
    data = await _create_pat(client, auth_headers, expires_in_days=30)
    pat = (await db_session.execute(select(PersonalAccessToken))).scalar_one()
    pat.expires_at = datetime.now(timezone.utc) - timedelta(days=1)
    await db_session.commit()

    resp = await client.get("/api/notes", headers=_pat_headers(data["token"]))
    assert resp.status_code == 401


async def test_revoked_pat_is_rejected(client: AsyncClient, auth_headers):
    data = await _create_pat(client, auth_headers)
    resp = await client.delete(f"/api/auth/me/tokens/{data['id']}", headers=auth_headers)
    assert resp.status_code == 204

    resp = await client.get("/api/notes", headers=_pat_headers(data["token"]))
    assert resp.status_code == 401


async def test_unknown_pat_is_rejected(client: AsyncClient, auth_headers):
    resp = await client.get("/api/notes", headers=_pat_headers("nvp_definitely-not-a-real-token"))
    assert resp.status_code == 401


async def test_last_used_is_set_on_first_use(client: AsyncClient, auth_headers, db_session):
    data = await _create_pat(client, auth_headers)
    assert data["last_used_at"] is None

    await client.get("/api/notes", headers=_pat_headers(data["token"]))
    pat = (await db_session.execute(select(PersonalAccessToken))).scalar_one()
    assert pat.last_used_at is not None


# ── PATs cannot manage credentials ──────────────────────────────────────────

async def test_pat_cannot_manage_pats(client: AsyncClient, auth_headers):
    data = await _create_pat(client, auth_headers, scope="read_write")
    pat_headers = _pat_headers(data["token"])

    assert (await client.get("/api/auth/me/tokens", headers=pat_headers)).status_code == 403
    assert (await client.post("/api/auth/me/tokens", headers=pat_headers, json={
        "name": "escalation", "scope": "read_write",
    })).status_code == 403
    assert (await client.delete(f"/api/auth/me/tokens/{data['id']}", headers=pat_headers)).status_code == 403


async def test_pat_cannot_manage_credentials(client: AsyncClient, auth_headers):
    data = await _create_pat(client, auth_headers, scope="read_write")
    pat_headers = _pat_headers(data["token"])

    assert (await client.post("/api/auth/change-password", headers=pat_headers, json={
        "current_password": "testpassword123", "new_password": "newpassword123",
    })).status_code == 403
    assert (await client.post("/api/auth/totp/setup", headers=pat_headers)).status_code == 403
    assert (await client.get("/api/auth/me/devices", headers=pat_headers)).status_code == 403


# ── Management ──────────────────────────────────────────────────────────────

async def test_list_never_exposes_secrets(client: AsyncClient, auth_headers):
    await _create_pat(client, auth_headers)
    resp = await client.get("/api/auth/me/tokens", headers=auth_headers)
    assert resp.status_code == 200
    tokens = resp.json()
    assert len(tokens) == 1
    assert "token" not in tokens[0]
    assert "token_hash" not in tokens[0]
    assert tokens[0]["token_prefix"].startswith(PAT_PREFIX)


async def test_list_is_per_user(client: AsyncClient, auth_headers, second_auth_headers):
    await _create_pat(client, auth_headers)
    resp = await client.get("/api/auth/me/tokens", headers=second_auth_headers)
    assert resp.json() == []


async def test_revoke_pat_of_another_user_returns_404(client: AsyncClient, auth_headers, second_auth_headers):
    data = await _create_pat(client, auth_headers)
    resp = await client.delete(f"/api/auth/me/tokens/{data['id']}", headers=second_auth_headers)
    assert resp.status_code == 404
    # …and the token still works for its owner
    assert (await client.get("/api/notes", headers=_pat_headers(data["token"]))).status_code == 200


async def test_revoke_all(client: AsyncClient, auth_headers):
    first = await _create_pat(client, auth_headers, name="first")
    await _create_pat(client, auth_headers, name="second")

    resp = await client.delete("/api/auth/me/tokens", headers=auth_headers)
    assert resp.status_code == 204
    assert (await client.get("/api/auth/me/tokens", headers=auth_headers)).json() == []
    assert (await client.get("/api/notes", headers=_pat_headers(first["token"]))).status_code == 401


async def test_tokens_endpoint_requires_auth(client: AsyncClient):
    assert (await client.get("/api/auth/me/tokens")).status_code in (401, 403)


# ── Survival semantics ──────────────────────────────────────────────────────

async def test_pat_survives_password_change(client: AsyncClient, auth_headers):
    data = await _create_pat(client, auth_headers)

    resp = await client.post("/api/auth/change-password", headers=auth_headers, json={
        "current_password": "testpassword123", "new_password": "brandnewpassword123",
    })
    assert resp.status_code == 204

    assert (await client.get("/api/notes", headers=_pat_headers(data["token"]))).status_code == 200


# ── Rate-limit key ──────────────────────────────────────────────────────────

def test_rate_limit_key_for_pat_is_not_client_ip():
    class FakeRequest:
        headers = {"Authorization": "Bearer nvp_sometoken"}
        client = None

    key = _user_id_key(FakeRequest())
    assert key.startswith("pat:")
