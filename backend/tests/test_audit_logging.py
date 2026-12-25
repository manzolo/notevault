"""The audit log must record requests without ever recording credentials."""
import json

import pytest

from app.middleware.logging import AuditLoggingMiddleware

SENTINEL = "s3ntinel-credential"


async def _audit(caplog, path: str, body: dict) -> tuple[dict, bytes]:
    """Send a POST through the middleware; return (log entry, body seen by the app)."""
    raw = json.dumps(body).encode()
    seen = b""

    async def app(scope, receive, send):
        nonlocal seen
        seen = (await receive())["body"]
        await send({"type": "http.response.start", "status": 200, "headers": []})

    async def receive():
        return {"type": "http.request", "body": raw, "more_body": False}

    async def send(message):
        pass

    scope = {
        "type": "http", "method": "POST", "path": path,
        "headers": [(b"content-type", b"application/json")],
    }
    with caplog.at_level("INFO", logger="notevault.audit"):
        await AuditLoggingMiddleware(app)(scope, receive, send)
    records = [r for r in caplog.records if r.name == "notevault.audit"]
    assert len(records) == 1
    return json.loads(records[0].getMessage()), seen


@pytest.mark.parametrize("path,field", [
    ("/api/auth/login", "password"),
    ("/api/auth/register", "password"),
    ("/api/auth/change-password", "new_password"),
    ("/api/auth/totp/enable", "secret"),
    ("/api/auth/totp/verify", "partial_token"),
    ("/api/auth/totp/disable", "password"),
    ("/api/auth/me/tokens", "name"),
    ("/api/notes/1/secrets", "value"),
])
async def test_sensitive_bodies_are_not_logged(caplog, path, field):
    entry, seen = await _audit(caplog, path, {field: SENTINEL})

    assert SENTINEL not in json.dumps(entry)
    assert entry["path"] == path and entry["status_code"] == 200
    assert SENTINEL.encode() in seen  # the endpoint still gets the full body


async def test_other_bodies_are_still_logged(caplog):
    entry, seen = await _audit(caplog, "/api/tags", {"name": "work"})

    assert json.loads(entry["body_preview"]) == {"name": "work"}
    assert json.loads(seen) == {"name": "work"}
