"""Application configuration with validation and secret-safe inspection."""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


BASE_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    """Validated runtime settings loaded from `.env` and environment variables."""

    model_config = SettingsConfigDict(
        env_file=str(BASE_DIR / ".env"),
        env_file_encoding="utf-8",
        case_sensitive=False,
        extra="ignore",
    )

    llm_provider: Literal["gemini", "groq", "mock"] = "gemini"

    gemini_api_key: SecretStr | None = None
    gemini_model: str = "gemini-2.5-flash"

    groq_api_key: SecretStr | None = None
    groq_model: str = "llama-3.3-70b-versatile"

    embedding_model: str = "sentence-transformers/all-MiniLM-L6-v2"

    chunk_size: int = Field(default=500, ge=50, le=4000)
    chunk_overlap: int = Field(default=100, ge=0, le=2000)
    top_k: int = Field(default=4, ge=1, le=20)
    similarity_threshold: float = Field(default=0.65, ge=0.0, le=1.0)

    mongodb_uri: str = "mongodb://localhost:27017"
    mongodb_db_name: str = "skillpath_doubt_solver"
    allow_in_memory_db_fallback: bool = True

    chroma_persist_dir: str = "./data/chroma_db"
    upload_dir: str = "./data/uploads"
    chroma_collection_name: str = "skillpath_doubt_solver_chunks"

    host: str = "127.0.0.1"
    port: int = Field(default=8000, ge=1, le=65535)
    max_upload_size_mb: int = Field(default=10, ge=1, le=100)
    llm_timeout_seconds: float = Field(default=30.0, ge=1.0, le=180.0)
    debug: bool = True

    @field_validator("llm_provider", mode="before")
    @classmethod
    def _normalize_provider(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip().lower()
        return value

    @field_validator("gemini_model", mode="before")
    @classmethod
    def _default_gemini_model(cls, value: object) -> str:
        if value is None or (isinstance(value, str) and not value.strip()):
            return "gemini-2.5-flash"
        return str(value).strip()

    @field_validator("groq_model", mode="before")
    @classmethod
    def _default_groq_model(cls, value: object) -> str:
        if value is None or (isinstance(value, str) and not value.strip()):
            return "llama-3.3-70b-versatile"
        return str(value).strip()

    @field_validator("gemini_api_key", "groq_api_key", mode="before")
    @classmethod
    def _empty_secret_to_none(cls, value: object) -> object:
        if isinstance(value, str) and not value.strip():
            return None
        return value

    @model_validator(mode="after")
    def _validate_relationships(self) -> "Settings":
        if self.chunk_overlap >= self.chunk_size:
            raise ValueError(
                f"CHUNK_OVERLAP ({self.chunk_overlap}) must be strictly less than CHUNK_SIZE ({self.chunk_size})."
            )
        return self

    def validate_selected_provider(self) -> None:
        """Fail clearly if the configured provider requires an API key that is missing."""
        if self.llm_provider == "gemini" and not self.has_gemini_key:
            raise ValueError(
                "LLM_PROVIDER is set to 'gemini' but GEMINI_API_KEY is missing. "
                "Add a valid GEMINI_API_KEY in backend/.env or set LLM_PROVIDER=mock for offline mode."
            )
        if self.llm_provider == "groq" and not self.has_groq_key:
            raise ValueError(
                "LLM_PROVIDER is set to 'groq' but GROQ_API_KEY is missing. "
                "Add a valid GROQ_API_KEY in backend/.env or set LLM_PROVIDER=mock for offline mode."
            )

    @property
    def has_gemini_key(self) -> bool:
        return bool(self.gemini_api_key and self.gemini_api_key.get_secret_value().strip())

    @property
    def has_groq_key(self) -> bool:
        return bool(self.groq_api_key and self.groq_api_key.get_secret_value().strip())

    @property
    def is_mock_mode(self) -> bool:
        return self.llm_provider == "mock"

    @property
    def resolved_chroma_dir(self) -> Path:
        path = Path(self.chroma_persist_dir)
        return path if path.is_absolute() else (BASE_DIR / path).resolve()

    @property
    def resolved_upload_dir(self) -> Path:
        path = Path(self.upload_dir)
        return path if path.is_absolute() else (BASE_DIR / path).resolve()

    @property
    def max_upload_size_bytes(self) -> int:
        return self.max_upload_size_mb * 1024 * 1024

    def to_safe_dict(self) -> dict[str, object]:
        """Return public non-secret configuration suitable for API/UI display."""
        active_model = {
            "gemini": self.gemini_model,
            "groq": self.groq_model,
            "mock": "offline-mock-adapter",
        }[self.llm_provider]
        return {
            "llm_provider": self.llm_provider,
            "active_model": active_model,
            "gemini_model": self.gemini_model,
            "groq_model": self.groq_model,
            "gemini_configured": self.has_gemini_key,
            "groq_configured": self.has_groq_key,
            "mock_mode": self.is_mock_mode,
            "embedding_model": self.embedding_model,
            "chunk_size": self.chunk_size,
            "chunk_overlap": self.chunk_overlap,
            "top_k": self.top_k,
            "similarity_threshold": self.similarity_threshold,
            "max_upload_size_mb": self.max_upload_size_mb,
            "debug": self.debug,
        }


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()
