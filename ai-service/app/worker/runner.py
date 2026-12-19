"""Background worker: claims queued jobs from PostgreSQL and turns transcripts into extracted items.

Jobs are claimed with FOR UPDATE SKIP LOCKED, so several workers can run safely, and a job
left RUNNING by a crashed worker is picked up again after a timeout (up to max_attempts).
"""
from __future__ import annotations

import asyncio
import json
import logging
from datetime import datetime
from zoneinfo import ZoneInfo

import psycopg
from psycopg.rows import dict_row

from app.config import Settings, settings as default_settings
from app.search.embeddings import embed_pending
from app.extraction import rules
from app.extraction.llm_extractor import extract_chunk
from app.extraction.schema import Candidate
from app.extraction.transcript import chunk_lines, parse_lines
from app.extraction.verify import Participant, merge_across_documents, verify
from app.llm.providers import GeminiProvider, LlmError, OllamaProvider, Provider
from app.llm.status import check_llm

log = logging.getLogger("worktrace.worker")

CLAIM_SQL = """
UPDATE ai_processing_jobs
   SET status = 'RUNNING', attempts = attempts + 1, locked_at = now(),
       started_at = coalesce(started_at, now()), updated_at = now(), error = NULL
 WHERE id = (
   SELECT id FROM ai_processing_jobs
    WHERE status = 'QUEUED'
       OR (status = 'RUNNING' AND locked_at < now() - make_interval(mins => %(stale)s) AND attempts < max_attempts)
    ORDER BY created_at
    FOR UPDATE SKIP LOCKED
    LIMIT 1)
RETURNING *
"""

EXPIRE_SQL = """
WITH dead AS (
  UPDATE ai_processing_jobs SET status = 'FAILED', finished_at = now(), updated_at = now(),
         error = 'The worker stopped responding while processing. Try again.'
   WHERE status = 'RUNNING' AND locked_at < now() - make_interval(mins => %(stale)s) AND attempts >= max_attempts
  RETURNING meeting_id)
UPDATE meetings SET status = 'PROCESSING_FAILED', updated_at = now() WHERE id IN (SELECT meeting_id FROM dead)
"""


async def choose_provider(requested: str | None, s: Settings) -> tuple[Provider | None, str, str | None]:
    """Returns (provider or None for rules, provider name, note explaining a fallback)."""
    if requested == "rules" or s.llm_provider == "none":
        return None, "rules", None
    status = await check_llm(s)
    if status.status != "UP":
        return None, "rules", f"Used the rule-based extractor because the language model was unavailable: {status.detail}"
    if s.llm_provider == "gemini":
        return GeminiProvider(s), "gemini", None
    return OllamaProvider(s), "ollama", None


async def process_job(conn: psycopg.AsyncConnection, job: dict, s: Settings) -> None:
    job_id, meeting_id, org_id = job["id"], job["meeting_id"], job["organization_id"]
    async with conn.cursor(row_factory=dict_row) as cur:
        await cur.execute("SELECT meeting_date, timezone FROM meetings WHERE id = %s AND organization_id = %s", (meeting_id, org_id))
        meeting = await cur.fetchone()
        if not meeting:
            raise RuntimeError("Meeting no longer exists.")
        await cur.execute("SELECT id, text_content FROM documents WHERE meeting_id = %s AND organization_id = %s ORDER BY created_at", (meeting_id, org_id))
        docs = await cur.fetchall()
        await cur.execute(
            """SELECT p.display_name, p.member_id, u.display_name AS member_name
                 FROM meeting_participants p
                 LEFT JOIN organization_members m ON m.id = p.member_id AND m.organization_id = %s
                 LEFT JOIN users u ON u.id = m.user_id
                WHERE p.meeting_id = %s""", (org_id, meeting_id))
        rows = await cur.fetchall()
    await conn.commit()

    participants = []
    for r in rows:
        participants.append(Participant(r["display_name"], str(r["member_id"]) if r["member_id"] else None))
        if r["member_name"] and r["member_name"].lower() != r["display_name"].lower():
            participants.append(Participant(r["member_name"], str(r["member_id"])))

    tz = ZoneInfo(meeting["timezone"]) if meeting["timezone"] else ZoneInfo("UTC")
    meeting_day = meeting["meeting_date"].astimezone(tz).date()

    provider, provider_name, note = await choose_provider(job.get("requested_provider"), s)
    model = provider.model if provider else "rules-v1"

    parsed = [(d, parse_lines(d["text_content"])) for d in docs]
    chunks_per_doc = [(d, lines, chunk_lines(lines, s.chunk_max_chars) if provider else []) for d, lines in parsed]
    total = sum(len(c) for _, _, c in chunks_per_doc) if provider else len(docs)
    async with conn.cursor() as cur:
        await cur.execute("UPDATE ai_processing_jobs SET provider = %s, model = %s, chunks_total = %s, updated_at = now() WHERE id = %s",
                          (provider_name, model, total, job_id))
    await conn.commit()

    all_items, dropped, done, failed = [], 0, 0, 0
    for doc, lines, chunks in chunks_per_doc:
        candidates: list[Candidate] = []
        if provider is None:
            candidates = [c for _, c in rules.extract(lines)]
            done += 1
        else:
            for chunk in chunks:
                try:
                    candidates += await extract_chunk(provider, chunk, external=provider.name == "gemini")
                    done += 1
                except LlmError as e:
                    log.warning("job %s chunk %s failed: %s", job_id, chunk.index, e)
                    failed += 1
                async with conn.cursor() as cur:
                    await cur.execute("UPDATE ai_processing_jobs SET chunks_done = %s, chunks_failed = %s, locked_at = now(), updated_at = now() WHERE id = %s",
                                      (done, failed, job_id))
                await conn.commit()
        items, d = verify(candidates, document_id=str(doc["id"]), text=doc["text_content"], lines=lines,
                          participants=participants, meeting_day=meeting_day)
        all_items += items
        dropped += d

    all_items, merged = merge_across_documents(all_items)
    if merged:
        log.info("job %s: merged %s duplicate items across documents", job_id, merged)

    if provider is not None and done == 0 and failed > 0:
        raise LlmError("The language model could not process any part of the transcript.")

    async with conn.transaction():
        async with conn.cursor() as cur:
            # Re-processing replaces earlier suggestions nobody has reviewed yet; reviewed ones are kept.
            await cur.execute("DELETE FROM extracted_items WHERE meeting_id = %s AND review_status = 'PENDING' AND job_id <> %s", (meeting_id, job_id))
            for it in all_items:
                await cur.execute(
                    """INSERT INTO extracted_items (organization_id, job_id, meeting_id, document_id, type, description, owner_text, owner_member_id,
                         deadline_expression, deadline_resolved, deadline_confidence, condition, depends_on_text, evidence_text, speaker,
                         line_number, char_start, char_end, confidence, signals, explicit_fields)
                       VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                    (org_id, job_id, meeting_id, it.document_id, it.type, it.description, it.owner_text, it.owner_member_id,
                     it.deadline_expression, it.deadline_resolved, it.deadline_confidence, it.condition, it.depends_on_text,
                     it.evidence_text, it.speaker, it.line_number, it.char_start, it.char_end, it.confidence,
                     json.dumps(it.signals), it.explicit_fields))
            await cur.execute(
                """UPDATE ai_processing_jobs SET status = 'SUCCEEDED', finished_at = now(), updated_at = now(),
                     chunks_done = %s, chunks_failed = %s, items_found = %s, items_dropped = %s, error = %s WHERE id = %s""",
                (done, failed, len(all_items), dropped, note, job_id))
            await cur.execute("UPDATE meetings SET status = 'PROCESSED', updated_at = now() WHERE id = %s", (meeting_id,))
            await cur.execute(NOTIFY_SQL, (json.dumps({"orgId": str(org_id), "kind": "review"}),))
    log.info("job %s done: %s items (%s dropped) via %s", job_id, len(all_items), dropped, provider_name)


# Tells open browsers (through the API) that something changed. Delivered when the transaction commits.
NOTIFY_SQL = "SELECT pg_notify('worktrace_events', %s)"


async def fail_or_retry(conn: psycopg.AsyncConnection, job: dict, message: str) -> None:
    await conn.rollback()
    async with conn.cursor() as cur:
        if job["attempts"] < job["max_attempts"]:
            await cur.execute("UPDATE ai_processing_jobs SET status = 'QUEUED', locked_at = NULL, error = %s, updated_at = now() WHERE id = %s", (message, job["id"]))
        else:
            await cur.execute("UPDATE ai_processing_jobs SET status = 'FAILED', finished_at = now(), error = %s, updated_at = now() WHERE id = %s", (message, job["id"]))
            await cur.execute("UPDATE meetings SET status = 'PROCESSING_FAILED', updated_at = now() WHERE id = %s", (job["meeting_id"],))
            await cur.execute(NOTIFY_SQL, (json.dumps({"orgId": str(job["organization_id"]), "kind": "meetings"}),))
    await conn.commit()


async def run_once(s: Settings = default_settings) -> bool:
    """Claim and process at most one job. Returns True if a job was handled."""
    async with await psycopg.AsyncConnection.connect(s.dsn) as conn:
        async with conn.cursor(row_factory=dict_row) as cur:
            await cur.execute(EXPIRE_SQL, {"stale": s.worker_stale_minutes})
            await cur.execute(CLAIM_SQL, {"stale": s.worker_stale_minutes})
            job = await cur.fetchone()
        await conn.commit()
        if not job:
            return False
        try:
            await process_job(conn, job, s)
            await conn.commit()
        except Exception as e:  # noqa: BLE001 - every failure is recorded on the job
            log.exception("job %s failed", job["id"])
            await fail_or_retry(conn, job, str(e)[:500] or type(e).__name__)
        return True


async def worker_loop(stop: asyncio.Event, s: Settings = default_settings) -> None:
    log.info("worker started (provider=%s)", s.llm_provider)
    while not stop.is_set():
        try:
            handled = await run_once(s)
        except Exception as e:  # noqa: BLE001 - e.g. database not reachable yet
            log.warning("worker poll failed: %s", e)
            handled = False
        if not handled:
            # Idle: give transcript lines their search vectors, a batch at a time.
            try:
                if await embed_pending(s):
                    continue
            except Exception as e:  # noqa: BLE001 - the embedding model may be missing; extraction must not suffer
                log.debug("embedding skipped: %s", e)
            try:
                await asyncio.wait_for(stop.wait(), timeout=s.worker_poll_seconds)
            except asyncio.TimeoutError:
                pass
