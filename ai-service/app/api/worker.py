"""On-demand processing for hosting without an always-running worker (serverless).

The API calls this right after a meeting is queued. It works through waiting jobs until none are left
or the time budget runs out; anything left over is picked up by the next call or the daily job.
"""
import logging
import time

from fastapi import APIRouter, Header

from app.api.assistant import check_token
from app.config import settings
from app.search.embeddings import embed_pending
from app.worker.runner import run_once

router = APIRouter()
log = logging.getLogger("worktrace.worker.on_demand")


@router.post("/worker/run")
async def run(x_internal_token: str | None = Header(default=None), budget_seconds: float = 45.0):
    check_token(x_internal_token)
    deadline = time.monotonic() + max(1.0, min(budget_seconds, 50.0))
    handled = 0
    while time.monotonic() < deadline and await run_once(settings):
        handled += 1
    embedded = 0
    try:
        while time.monotonic() < deadline and (n := await embed_pending(settings)):
            embedded += n if isinstance(n, int) else 1
    except Exception as e:  # noqa: BLE001 - embeddings are optional
        log.debug("embedding skipped: %s", e)
    return {"jobs": handled, "embedded": embedded}
