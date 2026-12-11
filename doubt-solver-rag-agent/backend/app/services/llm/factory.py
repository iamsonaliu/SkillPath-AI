"""Factory for constructing the configured LLM provider."""

from __future__ import annotations

from app.config import Settings
from app.services.llm.base import BaseLLMProvider
from app.services.llm.gemini import GeminiProvider
from app.services.llm.groq import GroqProvider
from app.services.llm.mock import MockLLMProvider


def create_llm_provider(settings: Settings) -> BaseLLMProvider:
    """Instantiate the configured LLM provider after validating required credentials."""
    settings.validate_selected_provider()

    if settings.llm_provider == "gemini":
        assert settings.gemini_api_key is not None
        return GeminiProvider(
            api_key=settings.gemini_api_key.get_secret_value(),
            model_name=settings.gemini_model,
            timeout_seconds=settings.llm_timeout_seconds,
        )

    if settings.llm_provider == "groq":
        assert settings.groq_api_key is not None
        return GroqProvider(
            api_key=settings.groq_api_key.get_secret_value(),
            model_name=settings.groq_model,
            timeout_seconds=settings.llm_timeout_seconds,
        )

    return MockLLMProvider()
