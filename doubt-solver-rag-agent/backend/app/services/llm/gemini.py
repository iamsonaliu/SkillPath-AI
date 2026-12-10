"""Google Gemini LLM provider adapter using direct REST integration."""

from __future__ import annotations

import httpx

from app.services.llm.base import BaseLLMProvider, LLMProviderError, LLMResponse


class GeminiProvider(BaseLLMProvider):
    """Calls Google Gemini generateContent API with explicit timeouts and safe error handling."""

    provider_name = "gemini"
    is_mock = False

    def __init__(
        self,
        api_key: str,
        model_name: str = "gemini-2.5-flash",
        timeout_seconds: float = 30.0,
        http_client: httpx.Client | None = None,
    ) -> None:
        if not api_key or not api_key.strip():
            raise ValueError("Gemini API key is required.")
        self._api_key = api_key.strip()
        self.model_name = model_name.strip() or "gemini-2.5-flash"
        self.timeout_seconds = timeout_seconds
        self._external_client = http_client

    def _endpoint(self) -> str:
        return (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{self.model_name}:generateContent"
        )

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
            "systemInstruction": {"parts": [{"text": system_prompt}]},
            "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
            "generationConfig": {
                "temperature": 0.3,
                "maxOutputTokens": 1536,
            },
        }
        headers = {
            "Content-Type": "application/json",
            "x-goog-api-key": self._api_key,
        }

        try:
            if self._external_client is not None:
                response = self._external_client.post(
                    self._endpoint(),
                    headers=headers,
                    json=payload,
                    timeout=self.timeout_seconds,
                )
            else:
                with httpx.Client(timeout=self.timeout_seconds) as client:
                    response = client.post(
                        self._endpoint(),
                        headers=headers,
                        json=payload,
                    )
        except httpx.TimeoutException as exc:
            raise LLMProviderError(
                f"Gemini request timed out after {self.timeout_seconds:.0f}s."
            ) from exc
        except httpx.HTTPError as exc:
            raise LLMProviderError(
                f"Network error contacting Gemini API ({type(exc).__name__})."
            ) from exc

        if response.status_code >= 400:
            detail = _safe_error_detail(response)
            raise LLMProviderError(
                f"Gemini API returned HTTP {response.status_code}: {detail}"
            )

        try:
            data = response.json()
            candidates = data.get("candidates") or []
            if not candidates:
                raise LLMProviderError("Gemini API returned no answer candidates.")
            parts = (candidates[0].get("content") or {}).get("parts") or []
            text = "\n".join(p.get("text", "") for p in parts if p.get("text")).strip()
            if not text:
                raise LLMProviderError("Gemini API returned an empty response.")
        except LLMProviderError:
            raise
        except Exception as exc:
            raise LLMProviderError(f"Failed to parse Gemini API response: {exc}") from exc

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
