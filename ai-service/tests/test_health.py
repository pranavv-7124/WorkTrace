import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.llm.status import check_llm
from app.main import app


def _client_returning(status: int, body: dict | None = None) -> httpx.AsyncClient:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(status, json=body or {})
    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


def _offline_client() -> httpx.AsyncClient:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused", request=request)
    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


@pytest.mark.anyio
async def test_ollama_up_when_model_is_pulled():
    s = Settings(llm_provider="ollama", ollama_model="qwen2.5:3b")
    st = await check_llm(s, _client_returning(200, {"models": [{"name": "qwen2.5:3b"}]}))
    assert st.status == "UP"


@pytest.mark.anyio
async def test_ollama_down_when_model_missing_says_how_to_fix():
    s = Settings(llm_provider="ollama", ollama_model="qwen2.5:3b")
    st = await check_llm(s, _client_returning(200, {"models": [{"name": "llama3.2:3b"}]}))
    assert st.status == "DOWN" and "ollama pull qwen2.5:3b" in (st.detail or "")


@pytest.mark.anyio
async def test_ollama_unreachable_is_reported_not_raised():
    st = await check_llm(Settings(llm_provider="ollama"), _offline_client())
    assert st.status == "DOWN" and "Manual entry still works" in (st.detail or "")


@pytest.mark.anyio
async def test_provider_none_is_disabled():
    st = await check_llm(Settings(llm_provider="none"))
    assert st.status == "DISABLED"


@pytest.mark.anyio
async def test_gemini_without_key_is_down_and_makes_no_call():
    st = await check_llm(Settings(llm_provider="gemini", gemini_api_key=""))
    assert st.status == "DOWN"


def test_health_endpoint_shape():
    res = TestClient(app).get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["service"] == "worktrace-ai"
    assert body["status"] in {"UP", "DEGRADED"}
    assert "llm" in body["components"]


@pytest.mark.anyio
async def test_gemini_key_and_model_are_confirmed_without_generation():
    from app.llm import status as st_mod
    st_mod._gemini_cache.clear()
    seen = []

    def handler(req: httpx.Request):
        seen.append((req.method, req.url.path, req.headers.get("x-goog-api-key")))
        model = req.url.path.rsplit("/", 1)[-1]
        if req.headers.get("x-goog-api-key") != "good-key-123456":
            return httpx.Response(400)
        return httpx.Response(200 if model == "gemini-ok" else 404)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as c:
        ok = await check_llm(Settings(llm_provider="gemini", gemini_api_key="good-key-123456", gemini_model="gemini-ok"), c)
        gone = await check_llm(Settings(llm_provider="gemini", gemini_api_key="good-key-123456", gemini_model="gemini-old"), c)
        bad = await check_llm(Settings(llm_provider="gemini", gemini_api_key="bad-key-0000000", gemini_model="gemini-ok"), c)
        again = await check_llm(Settings(llm_provider="gemini", gemini_api_key="good-key-123456", gemini_model="gemini-ok"), c)
    assert ok.status == "UP" and again.status == "UP"
    assert gone.status == "DOWN" and "GEMINI_MODEL" in gone.detail
    assert bad.status == "DOWN" and "API key" in bad.detail
    assert all(m == "GET" and ":generateContent" not in p for m, p, _ in seen)
    assert len(seen) == 3  # the repeat check came from the cache
