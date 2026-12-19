"""Integration test: the worker against a real PostgreSQL (the backend's test database).

Skipped automatically when the database isn't reachable. Setup rows are inserted with the
application role; the worker itself runs with the restricted worktrace_ai role.
"""
import os
import uuid

import psycopg
import pytest

from app.config import Settings
from app.worker import runner

APP_DSN = os.getenv("WT_TEST_APP_DSN", "host=127.0.0.1 dbname=worktrace_test user=worktrace_app password=devpass_app")
S = Settings(db_host="127.0.0.1", db_name="worktrace_test", ai_db_user="worktrace_ai", ai_db_password=os.getenv("WT_TEST_AI_PASSWORD", "devpass_ai"),
             llm_provider="none", worker_enabled=False)

TRANSCRIPT = """Sprint 14 planning
[00:00:31] Om: I will complete the backend authentication API by Friday.
[00:00:44] Saniya: I'll integrate the frontend once the API is available.
[00:01:20] Neha: We have decided to use PostgreSQL for the new session store.
[00:01:41] Om: We cannot continue the SSO work until the client shares the test credentials."""


def _db_ok():
    try:
        with psycopg.connect(APP_DSN, connect_timeout=2) as c:
            c.execute("select 1 from ai_processing_jobs limit 1")
        return True
    except Exception:
        return False


pytestmark = pytest.mark.skipif(not _db_ok(), reason="test database not available")


@pytest.fixture
def job():
    ids = {k: str(uuid.uuid4()) for k in ("user", "org", "member", "project", "meeting", "doc", "job")}
    with psycopg.connect(APP_DSN) as c:
        c.execute("insert into users (id, email, password_hash, display_name) values (%s, %s, 'x', 'Om Akolkar')", (ids["user"], f"{ids['user']}@t.dev"))
        c.execute("insert into organizations (id, name, slug, created_by) values (%s, 'W', %s, %s)", (ids["org"], ids["org"], ids["user"]))
        c.execute("insert into organization_members (id, organization_id, user_id, role) values (%s, %s, %s, 'ORG_ADMIN')", (ids["member"], ids["org"], ids["user"]))
        c.execute("insert into projects (id, organization_id, name, created_by) values (%s, %s, 'P', %s)", (ids["project"], ids["org"], ids["user"]))
        c.execute("insert into meetings (id, organization_id, project_id, title, meeting_date, timezone, status, created_by) values (%s, %s, %s, 'M', '2026-12-14T10:00:00+05:30', 'Asia/Kolkata', 'PROCESSING', %s)",
                  (ids["meeting"], ids["org"], ids["project"], ids["user"]))
        c.execute("insert into meeting_participants (meeting_id, member_id, display_name) values (%s, %s, 'Om'), (%s, null, 'Saniya')", (ids["meeting"], ids["member"], ids["meeting"]))
        c.execute("""insert into documents (id, organization_id, meeting_id, kind, original_filename, mime_type, size_bytes, sha256, text_content, char_count, line_count, uploaded_by)
                     values (%s, %s, %s, 'TRANSCRIPT_FILE', 't.txt', 'text/plain', 1, %s, %s, %s, 5, %s)""",
                  (ids["doc"], ids["org"], ids["meeting"], uuid.uuid4().hex + uuid.uuid4().hex, TRANSCRIPT, len(TRANSCRIPT), ids["user"]))
        c.execute("delete from ai_processing_jobs where status in ('QUEUED','RUNNING')")
        c.execute("insert into ai_processing_jobs (id, organization_id, meeting_id, requested_by, requested_provider) values (%s, %s, %s, %s, 'auto')",
                  (ids["job"], ids["org"], ids["meeting"], ids["user"]))
    yield ids
    with psycopg.connect(APP_DSN) as c:
        c.execute("delete from organizations where id = %s", (ids["org"],))
        c.execute("delete from users where id = %s", (ids["user"],))


def _fetch(sql, *args):
    with psycopg.connect(APP_DSN) as c:
        return c.execute(sql, args).fetchall()


@pytest.mark.anyio
async def test_rules_job_end_to_end(job):
    assert await runner.run_once(S) is True
    (status, provider, found, err), = _fetch("select status, provider, items_found, error from ai_processing_jobs where id = %s", job["job"])
    assert (status, provider) == ("SUCCEEDED", "rules") and found == 4 and err is None
    rows = _fetch("select type, owner_text, owner_member_id::text, deadline_resolved::text, line_number, review_status from extracted_items where job_id = %s order by line_number", job["job"])
    assert rows[0] == ("COMMITMENT", "Om", job["member"], "2026-12-18", 2, "PENDING")   # linked to member, date from code
    assert rows[1][:2] == ("CONDITIONAL_COMMITMENT", "Saniya") and rows[1][2] is None     # name-only participant
    assert [r[0] for r in rows[2:]] == ["DECISION", "BLOCKER"]
    assert _fetch("select status from meetings where id = %s", job["meeting"])[0][0] == "PROCESSED"


class FakeLlm:
    name, model = "fake", "fake-llm"

    def __init__(self, items):
        self.items = items

    async def complete_json(self, system, user, schema):
        return {"items": self.items}


@pytest.mark.anyio
async def test_llm_output_is_verified_before_storage(job, monkeypatch):
    items = [
        {"type": "COMMITMENT", "description": "Complete the backend authentication API", "owner": "I", "deadline_expression": "by Friday",
         "evidence": "Om: I will complete the backend authentication API by Friday.", "line": 2, "confidence": 0.93},
        # Fabricated: not in the transcript, must be dropped.
        {"type": "COMMITMENT", "description": "Deploy to production", "owner": "Om", "evidence": "Om: I will deploy to production tonight.", "confidence": 0.99},
        # Unsupported owner: must be cleared.
        {"type": "DECISION", "description": "Use PostgreSQL", "owner": "The CEO", "evidence": "We have decided to use PostgreSQL for the new session store.", "confidence": 0.8},
    ]

    async def fake_choose(requested, s):
        return FakeLlm(items), "ollama", None
    monkeypatch.setattr(runner, "choose_provider", fake_choose)
    assert await runner.run_once(S) is True
    (found, dropped, chunks), = _fetch("select items_found, items_dropped, chunks_done from ai_processing_jobs where id = %s", job["job"])
    assert (found, dropped, chunks) == (2, 1, 1)
    rows = _fetch("select type, owner_text, deadline_resolved::text from extracted_items where job_id = %s order by line_number", job["job"])
    assert rows == [("COMMITMENT", "Om", "2026-12-18"), ("DECISION", None, None)]


def test_worker_role_cannot_read_secrets():
    with psycopg.connect(S.dsn) as c:
        c.execute("select id, display_name from users limit 1")  # allowed
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            c.execute("select password_hash from users limit 1")
    with psycopg.connect(S.dsn) as c, pytest.raises(psycopg.errors.InsufficientPrivilege):
        c.execute("insert into projects (organization_id, name, created_by) values (gen_random_uuid(), 'x', gen_random_uuid())")
