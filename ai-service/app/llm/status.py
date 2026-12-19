"""Reports whether the configured language model can actually be used right now."""
from dataclasses import dataclass

import time

import httpx

from app.config import Settings


@dataclass
class LlmStatus:
    status: str  # "UP" | "DOWN" | "DISABLED"
    provider: str
    model: str | None
    detail: str | None = None


async def check_llm(settings: Settings, client: httpx.AsyncClient | None = None) -> LlmStatus:
    if settings.llm_provider == "none":
        return LlmStatus("DISABLED", "none", None, "No language model is set up: meetings are read by the built-in rule-based extractor, and every item still goes to review.")

    if settings.llm_provider == "gemini":
        if not settings.gemini_api_key or not settings.gemini_model:
            return LlmStatus("DOWN", "gemini", settings.gemini_model or None, "Gemini is selected but no API key or model is configured.")
        return await _check_gemini(settings, client)

    own_client = client is None
    client = client or httpx.AsyncClient(timeout=3.0)
    try:
        r = await client.get(f"{settings.ollama_base_url}/api/tags")
        r.raise_for_status()
        names = {m.get("name", "") for m in r.json().get("models", [])}
        wanted = settings.ollama_model
        if wanted not in names and f"{wanted}:latest" not in names:
            return LlmStatus("DOWN", "ollama", wanted, f"Ollama is running but the model '{wanted}' is not pulled. Run: ollama pull {wanted}")
        return LlmStatus("UP", "ollama", wanted)
    except (httpx.HTTPError, ValueError):
        return LlmStatus("DOWN", "ollama", settings.ollama_model,
                         "Ollama isn't reachable, so extraction is paused. Manual entry still works.")
    finally:
        if own_client:
            await client.aclose()


_gemini_cache: dict[tuple[str, str], tuple[float, LlmStatus]] = {}
GEMINI_CHECK_SECONDS = 600


async def _check_gemini(settings: Settings, client: httpx.AsyncClient | None) -> LlmStatus:
    """Confirms the key and model with Google's model-info call, which uses no generation quota. Cached."""
    key = (settings.gemini_api_key[-6:], settings.gemini_model)
    hit = _gemini_cache.get(key)
    if hit and time.monotonic() - hit[0] < GEMINI_CHECK_SECONDS:
        return hit[1]
    own_client = client is None
    client = client or httpx.AsyncClient(timeout=5.0)
    model = settings.gemini_model
    try:
        r = await client.get(f"https://generativelanguage.googleapis.com/v1beta/models/{model}",
                             headers={"x-goog-api-key": settings.gemini_api_key})
        if r.status_code == 200:
            status = LlmStatus("UP", "gemini", model)
        elif r.status_code == 404:
            status = LlmStatus("DOWN", "gemini", model, f"Gemini doesn't offer the model '{model}'. Set GEMINI_MODEL to a current one.")
        elif r.status_code in (400, 401, 403):
            status = LlmStatus("DOWN", "gemini", model, "Gemini refused the API key. Check GEMINI_API_KEY.")
        else:
            status = LlmStatus("DOWN", "gemini", model, f"Gemini answered {r.status_code}; extraction falls back to the rules.")
    except httpx.HTTPError:
        status = LlmStatus("DOWN", "gemini", model, "Gemini isn't reachable; extraction falls back to the rules.")
    finally:
        if own_client:
            await client.aclose()
    _gemini_cache[key] = (time.monotonic(), status)
    return status
