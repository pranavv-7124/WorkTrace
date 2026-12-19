"""Reports whether the configured language model can actually be used right now."""
from dataclasses import dataclass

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
        # No network call here: a health check must never spend paid API quota.
        return LlmStatus("UP", "gemini", settings.gemini_model)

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
