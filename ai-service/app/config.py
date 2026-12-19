"""Settings for the AI service, read from the shared project-root .env."""
from pathlib import Path
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_ENV = Path(__file__).resolve().parents[2] / ".env"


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

    # Background worker
    worker_enabled: bool = True
    worker_poll_seconds: float = 2.0
    worker_stale_minutes: int = 10
    chunk_max_chars: int = 5000

    @property
    def dsn(self) -> str:
        return f"host={self.db_host} port={self.db_port} dbname={self.db_name} user={self.ai_db_user} password={self.ai_db_password}"


settings = Settings()
