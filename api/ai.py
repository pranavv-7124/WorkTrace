"""Vercel function: the WorkTrace AI service (FastAPI), reached at /ai/*.

Hosted defaults: no always-running worker (the API calls /worker/run when a meeting is queued), and the
free rule-based extractor unless a Gemini key is added to the project's environment variables.
"""
import os
import sys

os.environ.setdefault("WORKER_ENABLED", "false")
os.environ.setdefault("LLM_PROVIDER", "gemini" if os.environ.get("GEMINI_API_KEY") else "none")
os.environ.setdefault("GEMINI_MODEL", "gemini-2.5-flash")
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "ai-service"))

from app.main import app as service  # noqa: E402

PREFIXES = ("/api/ai.py", "/api/ai", "/ai")


async def app(scope, receive, send):
    """Strips the /ai prefix the rewrite leaves on the path, so the service's own routes match."""
    if scope["type"] in ("http", "websocket"):
        path = scope.get("path", "")
        for p in PREFIXES:
            if path == p or path.startswith(p + "/"):
                scope = {**scope, "path": path[len(p):] or "/", "raw_path": (path[len(p):] or "/").encode(), "root_path": ""}
                break
    await service(scope, receive, send)
