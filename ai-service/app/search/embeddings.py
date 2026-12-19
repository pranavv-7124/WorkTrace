"""Meaning-based search: vectors for transcript lines and questions, from a local embedding model.

Only Ollama is used (the text never leaves the machine). The API decides which lines a person may search;
this module only turns text into vectors. Lines are embedded in the background, a small batch at a time,
and marked with the model name so vectors from different models are never compared.
"""
from __future__ import annotations

import logging
import math

import httpx
import psycopg

from app.config import Settings

log = logging.getLogger("embeddings")
BATCH = 32

PENDING_SQL = """
SELECT document_id, line_number, text FROM transcript_lines
WHERE embedding_norm IS NULL OR embedding_model IS DISTINCT FROM %(model)s
ORDER BY document_id, line_number LIMIT %(limit)s
"""
UPDATE_SQL = """
UPDATE transcript_lines SET embedding = %(vec)s, embedding_norm = %(norm)s, embedding_model = %(model)s
WHERE document_id = %(doc)s AND line_number = %(line)s
"""


def available(s: Settings) -> bool:
    return s.llm_provider == "ollama" and bool(s.ollama_embed_model)


async def embed(s: Settings, texts: list[str], *, kind: str, client: httpx.AsyncClient | None = None) -> list[list[float]]:
    """nomic-embed-text expects a task prefix; other models ignore it harmlessly."""
    prefix = "search_query: " if kind == "query" else "search_document: "
    own = client is None
    client = client or httpx.AsyncClient(timeout=s.llm_timeout_seconds)
    try:
        r = await client.post(f"{s.ollama_base_url.rstrip('/')}/api/embed", json={"model": s.ollama_embed_model, "input": [prefix + t for t in texts]})
        r.raise_for_status()
        vectors = r.json()["embeddings"]
        if len(vectors) != len(texts):
            raise ValueError("embedding count mismatch")
        return vectors
    finally:
        if own:
            await client.aclose()


def norm(v: list[float]) -> float:
    return math.sqrt(sum(x * x for x in v))


async def embed_pending(s: Settings, client: httpx.AsyncClient | None = None) -> int:
    """Embeds one batch of lines that have no vector yet. Returns how many were done (0 when idle or unavailable)."""
    if not available(s):
        return 0
    async with await psycopg.AsyncConnection.connect(s.dsn) as conn:
        async with conn.cursor() as cur:
            await cur.execute(PENDING_SQL, {"model": s.ollama_embed_model, "limit": BATCH})
            rows = await cur.fetchall()
        if not rows:
            return 0
        vectors = await embed(s, [r[2] for r in rows], kind="document", client=client)
        async with conn.cursor() as cur:
            for (doc, line, _), vec in zip(rows, vectors):
                await cur.execute(UPDATE_SQL, {"vec": vec, "norm": norm(vec), "model": s.ollama_embed_model, "doc": doc, "line": line})
        await conn.commit()
        return len(rows)
