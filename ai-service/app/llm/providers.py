"""Language-model providers behind one small interface: send a system prompt + user text, get JSON back."""
from __future__ import annotations

import json
from typing import Protocol

import httpx

from app.config import Settings


class LlmError(Exception):
    pass


class Provider(Protocol):
    name: str
    model: str

    async def complete_json(self, system: str, user: str, schema: dict) -> dict: ...


class OllamaProvider:
    name = "ollama"

    def __init__(self, settings: Settings, client: httpx.AsyncClient | None = None):
        self.model = settings.ollama_model
        self.base = settings.ollama_base_url.rstrip("/")
        self.timeout = settings.llm_timeout_seconds
        self.client = client

    async def complete_json(self, system: str, user: str, schema: dict) -> dict:
        body = {
            "model": self.model,
            "stream": False,
            "format": schema,  # Ollama constrains decoding to this JSON schema
            "options": {"temperature": 0, "num_ctx": 8192},
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
        }
        client = self.client or httpx.AsyncClient(timeout=self.timeout)
        try:
            r = await client.post(f"{self.base}/api/chat", json=body, timeout=self.timeout)
            r.raise_for_status()
            content = r.json()["message"]["content"]
            return json.loads(content)
        except (httpx.HTTPError, KeyError, json.JSONDecodeError) as e:
            raise LlmError(f"Ollama request failed: {type(e).__name__}") from e
        finally:
            if self.client is None:
                await client.aclose()


class GeminiProvider:
    """Optional external provider. Only text chunks are sent, after redaction (see redact())."""
    name = "gemini"

    def __init__(self, settings: Settings, client: httpx.AsyncClient | None = None):
        self.model = settings.gemini_model
        self.key = settings.gemini_api_key
        self.timeout = settings.llm_timeout_seconds
        self.client = client

    async def complete_json(self, system: str, user: str, schema: dict) -> dict:
        body = {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": user}]}],
            "generationConfig": {"temperature": 0, "responseMimeType": "application/json"},
        }
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{self.model}:generateContent"
        client = self.client or httpx.AsyncClient(timeout=self.timeout)
        try:
            r = await client.post(url, json=body, headers={"x-goog-api-key": self.key}, timeout=self.timeout)
            r.raise_for_status()
            text = r.json()["candidates"][0]["content"]["parts"][0]["text"]
            return json.loads(text)
        except (httpx.HTTPError, KeyError, IndexError, json.JSONDecodeError) as e:
            raise LlmError(f"Gemini request failed: {type(e).__name__}") from e
        finally:
            if self.client is None:
                await client.aclose()
