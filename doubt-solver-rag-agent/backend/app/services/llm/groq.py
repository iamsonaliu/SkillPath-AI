"""Groq LLM provider adapter using OpenAI-compatible chat completions REST endpoint."""

from __future__ import annotations

import httpx

from app.services.llm.base import BaseLLMProvider, LLMProviderError, LLMResponse


class GroqProvider(BaseLLMProvider):
    """Calls Groq chat completions API with configurable model, timeout, and error handling."""

    provider_name = "groq"
    is_mock = False
    ENDPOINT = "https://api.groq.com/openai/v1/chat/completions"

    def __init__(
        self,
        api_key: str,
        model_name: str = "llama-3.3-70b-versatile",
        timeout_seconds: float = 30.0,
        http_client: httpx.Client | None = None,
    ) -> None:
        if not api_key or not api_key.strip():
            raise ValueError("Groq API key is required.")
        self._api_key = api_key.strip()
        self.model_name = model_name.strip() or "llama-3.3-70b-versatile"
        self.timeout_seconds = timeout_seconds
        self._external_client = http_client

    def generate(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        has_context: bool = True,
        question: str = "",
        context_text: str = "",
    ) -> LLMResponse:
        payload = {
            "model": self.model_name,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "temperature": 0.3,
            "max_tokens": 1536,
        }
        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {self._api_key}",
        }

        try:
            if self._external_client is not None:
                response = self._external_client.post(
                    self.ENDPOINT,
                    headers=headers,
                    json=payload,
                    timeout=self.timeout_seconds,
                )
            else:
                with httpx.Client(timeout=self.timeout_seconds) as client:
                    response = client.post(
                        self.ENDPOINT,
                        headers=headers,
                        json=payload,
                    )
        except httpx.TimeoutException as exc:
            raise LLMProviderError(
                f"Groq request timed out after {self.timeout_seconds:.0f}s."
            ) from exc
        except httpx.HTTPError as exc:
            raise LLMProviderError(
                f"Network error contacting Groq API ({type(exc).__name__})."
            ) from exc

        if response.status_code >= 400:
            detail = _safe_error_detail(response)
            raise LLMProviderError(
                f"Groq API returned HTTP {response.status_code}: {detail}"
            )

        try:
            data = response.json()
            choices = data.get("choices") or []
            if not choices:
                raise LLMProviderError("Groq API returned no completion choices.")
            text = ((choices[0].get("message") or {}).get("content") or "").strip()
            if not text:
                raise LLMProviderError("Groq API returned an empty response.")
        except LLMProviderError:
            raise
        except Exception as exc:
            raise LLMProviderError(f"Failed to parse Groq API response: {exc}") from exc

        return LLMResponse(
            text=text,
            provider=self.provider_name,
            model=self.model_name,
            is_mock=False,
        )


def _safe_error_detail(response: httpx.Response) -> str:
    try:
        err = response.json().get("error") or {}
        message = err.get("message")
        if isinstance(message, str) and message.strip():
            return message.strip()[:240]
    except Exception:
        pass
    return "Upstream request failed."
