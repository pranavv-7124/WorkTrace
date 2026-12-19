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
