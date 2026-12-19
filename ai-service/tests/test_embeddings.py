"""Meaning-based search vectors: local model only, task prefixes, and nothing for other providers."""
import asyncio

import httpx

from app.config import Settings
from app.search.embeddings import available, embed, norm


def test_embeds_with_task_prefixes_against_local_ollama():
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        import json
        seen["url"] = str(request.url)
        seen["body"] = json.loads(request.content)
        return httpx.Response(200, json={"embeddings": [[3.0, 4.0] for _ in seen["body"]["input"]]})

    s = Settings(llm_provider="ollama", ollama_base_url="http://127.0.0.1:11434", ollama_embed_model="nomic-embed-text")
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    vecs = asyncio.run(embed(s, ["hiring plans"], kind="query", client=client))
    assert seen["url"] == "http://127.0.0.1:11434/api/embed"
    assert seen["body"] == {"model": "nomic-embed-text", "input": ["search_query: hiring plans"]}
    assert vecs == [[3.0, 4.0]] and norm(vecs[0]) == 5.0
    asyncio.run(embed(s, ["We need two engineers"], kind="document", client=client))
    assert seen["body"]["input"] == ["search_document: We need two engineers"]


def test_only_the_local_provider_is_used_for_search_vectors():
    assert available(Settings(llm_provider="ollama", ollama_embed_model="nomic-embed-text"))
    assert not available(Settings(llm_provider="gemini", ollama_embed_model="nomic-embed-text"))
    assert not available(Settings(llm_provider="none"))
