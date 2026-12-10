"""Common abstract interface for modular LLM providers."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass


class LLMProviderError(RuntimeError):
    """Raised when an LLM provider fails to produce a completion."""


@dataclass(frozen=True)
class LLMResponse:
    """Normalized completion payload returned by any LLM provider."""

    text: str
    provider: str
    model: str
    is_mock: bool = False


class BaseLLMProvider(ABC):
    """Abstract base class for Gemini, Groq, and Mock LLM adapters."""

    provider_name: str
    model_name: str
    is_mock: bool = False

    @abstractmethod
    def generate(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        has_context: bool = True,
        question: str = "",
        context_text: str = "",
    ) -> LLMResponse:
        """Generate an explanation given system and user prompts."""
