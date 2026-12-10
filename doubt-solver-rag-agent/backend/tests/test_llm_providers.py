"""Tests for config validation and Gemini, Groq, and Mock LLM adapters."""

from __future__ import annotations

import httpx
import pytest

from app.config import Settings
from app.services.llm.base import LLMProviderError
from app.services.llm.factory import create_llm_provider
from app.services.llm.gemini import GeminiProvider
from app.services.llm.groq import GroqProvider
from app.services.llm.mock import GENERAL_KNOWLEDGE_LABEL, MockLLMProvider


def test_settings_fail_clearly_on_missing_provider_keys():
    cfg_gemini = Settings(_env_file=None, llm_provider="gemini", gemini_api_key="")
    with pytest.raises(ValueError, match="GEMINI_API_KEY is missing"):
        create_llm_provider(cfg_gemini)

    cfg_groq = Settings(_env_file=None, llm_provider="groq", groq_api_key=None)
    with pytest.raises(ValueError, match="GROQ_API_KEY is missing"):
        create_llm_provider(cfg_groq)

    cfg_mock = Settings(_env_file=None, llm_provider="mock")
    provider = create_llm_provider(cfg_mock)
    assert provider.is_mock is True


def test_settings_never_expose_secrets_in_safe_dict():
    cfg = Settings(
        _env_file=None,
        llm_provider="gemini",
        gemini_api_key="super-secret-gemini-key",
        groq_api_key="super-secret-groq-key",
    )
    safe = cfg.to_safe_dict()
    serialized = str(safe)
    assert "super-secret-gemini-key" not in serialized
    assert "super-secret-groq-key" not in serialized
    assert safe["gemini_configured"] is True
    assert safe["groq_configured"] is True


def test_mock_provider_marks_mock_and_general_knowledge():
    mock = MockLLMProvider()
    grounded = mock.generate(
        "sys",
        "usr",
        has_context=True,
        question="What is a stack?",
        context_text="[Excerpt 1]\nA stack is a LIFO data structure.",
    )
    assert grounded.is_mock is True
    assert "Mock Mode" in grounded.text
    assert "LIFO data structure" in grounded.text

    ungrounded = mock.generate(
        "sys",
        "usr",
        has_context=False,
        question="What is dark energy?",
        context_text="",
    )
    assert GENERAL_KNOWLEDGE_LABEL in ungrounded.text


def test_gemini_provider_success_and_error_without_leaking_key():
    secret_key = "AIzaTestSecretNeverLeak123"

    def ok_handler(request: httpx.Request) -> httpx.Response:
        assert request.headers["x-goog-api-key"] == secret_key
        assert secret_key not in str(request.url)
        return httpx.Response(
            200,
            json={"candidates": [{"content": {"parts": [{"text": "Step 1: Use binary search."}]}}]},
        )

    client = httpx.Client(transport=httpx.MockTransport(ok_handler))
    provider = GeminiProvider(api_key=secret_key, model_name="gemini-2.5-flash", http_client=client)
    resp = provider.generate("sys", "user")
    assert resp.text == "Step 1: Use binary search."
    assert resp.provider == "gemini"
    assert resp.is_mock is False

    def err_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"error": {"message": "API key invalid"}})

    err_client = httpx.Client(transport=httpx.MockTransport(err_handler))
    err_provider = GeminiProvider(api_key=secret_key, http_client=err_client)
    with pytest.raises(LLMProviderError) as exc_info:
        err_provider.generate("sys", "user")
    assert secret_key not in str(exc_info.value)


def test_groq_provider_success_and_timeout():
    secret_key = "gsk_test_secret_never_leak"

    def ok_handler(request: httpx.Request) -> httpx.Response:
        assert request.headers["authorization"] == f"Bearer {secret_key}"
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": "Dynamic programming memoizes subproblems."}}]},
        )

    client = httpx.Client(transport=httpx.MockTransport(ok_handler))
    provider = GroqProvider(api_key=secret_key, http_client=client)
    resp = provider.generate("sys", "user")
    assert resp.provider == "groq"
    assert "Dynamic programming" in resp.text

    def timeout_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timed out")

    to_client = httpx.Client(transport=httpx.MockTransport(timeout_handler))
    to_provider = GroqProvider(api_key=secret_key, timeout_seconds=5.0, http_client=to_client)
    with pytest.raises(LLMProviderError, match="timed out"):
        to_provider.generate("sys", "user")
