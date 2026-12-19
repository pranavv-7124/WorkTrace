"""Hosted-database settings and the on-demand worker endpoint."""
from urllib.parse import parse_qs, urlsplit

from fastapi.testclient import TestClient

import pytest

from app.config import Settings


@pytest.fixture(autouse=True)
def _no_outside_settings(monkeypatch):
    """These tests describe the settings themselves; values from the shell (CI sets JWT_SECRET) must not leak in."""
    for k in ("JWT_SECRET", "AI_DB_PASSWORD", "AI_DB_USER", "DATABASE_URL", "AI_DATABASE_URL", "DB_HOST", "DB_NAME"):
        monkeypatch.delenv(k, raising=False)


def test_local_settings_unchanged():
    s = Settings(_env_file=None, ai_db_password="pw")
    assert s.dsn.startswith("host=127.0.0.1 port=5432 dbname=worktrace user=worktrace_ai")


def test_database_url_uses_the_restricted_role_not_the_owner():
    s = Settings(_env_file=None, database_url="postgresql://owner:ownerpw-long-123@ep-x.neon.tech/neondb?sslmode=require&channel_binding=require",
                 ai_db_user="worktrace_ai", ai_db_password="p@ss word")
    u = urlsplit(s.dsn)
    assert u.username == "worktrace_ai" and "owner" not in s.dsn
    assert u.hostname == "ep-x.neon.tech" and u.path == "/neondb"
    q = parse_qs(u.query)
    assert q["sslmode"] == ["require"] and "channel_binding" not in q
    assert "p%40ss%20word" in s.dsn


def test_explicit_ai_url_wins():
    s = Settings(_env_file=None, database_url="postgresql://a:bbbbbbbbbbbbbbbb@h/d", ai_database_url="postgresql://x:y@h2/d2")
    assert s.dsn == "postgresql://x:y@h2/d2"


def test_worker_run_needs_the_internal_token(monkeypatch):
    from app import main
    from app.config import settings
    monkeypatch.setattr(settings, "worker_enabled", False)
    monkeypatch.setattr(settings, "jwt_secret", "s" * 40)
    with TestClient(main.app) as c:
        assert c.post("/worker/run").status_code == 401
        assert c.post("/worker/run", headers={"X-Internal-Token": "wrong"}).status_code == 401


def test_worker_run_processes_until_the_queue_is_empty(monkeypatch):
    from app import main
    from app.api import worker
    from app.api.assistant import expected_token
    from app.config import settings
    monkeypatch.setattr(settings, "worker_enabled", False)
    monkeypatch.setattr(settings, "jwt_secret", "s" * 40)
    queue = [True, True, False]

    async def fake_run_once(_s):
        return queue.pop(0)

    async def no_embed(_s):
        return 0

    monkeypatch.setattr(worker, "run_once", fake_run_once)
    monkeypatch.setattr(worker, "embed_pending", no_embed)
    with TestClient(main.app) as c:
        r = c.post("/worker/run", headers={"X-Internal-Token": expected_token()})
    assert r.status_code == 200 and r.json() == {"jobs": 2, "embedded": 0}


def test_hosted_secrets_match_the_api():
    """Same derivation as backend deriveSecret(); the expected values come from Node's crypto (see backend env test)."""
    url = "postgresql://owner:Np9xKq2Lw7Rt4Vz@ep-x.neon.tech/neondb?sslmode=require"
    s = Settings(_env_file=None, database_url=url)
    assert s.jwt_secret == "cdc276f3bba245771aa0c13a0743d6e92f87497fedb1cd58f057452fc3a4b537"
    assert s.ai_db_password == "1e32688eace86b52c0e2eab397f0db725332d84b8eb02a8a2ce81c504e86a0c3"
    assert "Np9xKq2Lw7Rt4Vz" not in s.dsn
