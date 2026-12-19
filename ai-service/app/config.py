"""Settings for the AI service, read from the shared project-root .env."""
from pathlib import Path
from typing import Literal
from urllib.parse import parse_qsl, quote, urlencode, urlsplit, urlunsplit

import hashlib
import hmac
from urllib.parse import unquote

from pydantic import model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_ENV = Path(__file__).resolve().parents[2] / ".env"


def derive_secret(database_url: str, purpose: str) -> str:
    password = unquote(urlsplit(database_url).password or "")
    if len(password) < 12:
        raise ValueError("DATABASE_URL has no usable password to derive secrets from; set JWT_SECRET")
    return hmac.new(password.encode(), f"worktrace:{purpose}".encode(), hashlib.sha256).hexdigest()


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=ROOT_ENV, extra="ignore")

    ai_service_port: int = 8000
    llm_provider: Literal["ollama", "gemini", "none"] = "ollama"
    ollama_base_url: str = "http://127.0.0.1:11434"
    ollama_model: str = "qwen2.5:3b"
    ollama_embed_model: str = "nomic-embed-text"
    gemini_api_key: str = ""
    gemini_model: str = ""
    llm_timeout_seconds: int = 90

    # Shared with the API to authenticate internal calls (the assistant's compose endpoint)
    jwt_secret: str = ""

    # Database (the worker connects with the restricted worktrace_ai role)
    db_host: str = "127.0.0.1"
    db_port: int = 5432
    db_name: str = "worktrace"
    ai_db_user: str = "worktrace_ai"
    ai_db_password: str = ""
    # Hosted databases (e.g. Neon): a full URL. AI_DATABASE_URL wins; otherwise DATABASE_URL's host is used
    # with the restricted AI role's name and password above, so the worker never connects as the owner.
    ai_database_url: str = ""
    database_url: str = ""

    # Background worker
    worker_enabled: bool = True
    worker_poll_seconds: float = 2.0
    worker_stale_minutes: int = 10
    chunk_max_chars: int = 5000

    @model_validator(mode="after")
    def _derive_hosted_secrets(self) -> "Settings":
        """Hosted setup: the same secrets the API derives from the database password (backend/src/config/env.ts)."""
        if self.database_url:
            if not self.jwt_secret:
                self.jwt_secret = derive_secret(self.database_url, "jwt")
            if not self.ai_db_password and not self.ai_database_url:
                self.ai_db_password = derive_secret(self.database_url, "ai-db")
        return self

    @property
    def dsn(self) -> str:
        if self.ai_database_url:
            return self.ai_database_url
        if self.database_url:
            u = urlsplit(self.database_url)
            netloc = f"{quote(self.ai_db_user, safe='')}:{quote(self.ai_db_password, safe='')}@{u.hostname}" + (f":{u.port}" if u.port else "")
            query = dict(parse_qsl(u.query))
            query.setdefault("sslmode", "require")
            query.pop("channel_binding", None)  # tied to the owner's password; the AI role authenticates separately
            return urlunsplit((u.scheme, netloc, u.path, urlencode(query), ""))
        return f"host={self.db_host} port={self.db_port} dbname={self.db_name} user={self.ai_db_user} password={self.ai_db_password}"


settings = Settings()
