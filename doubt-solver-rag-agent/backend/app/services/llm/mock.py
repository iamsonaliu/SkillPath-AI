"""Deterministic offline mock LLM adapter for development and automated testing."""

from __future__ import annotations

import re

from app.services.llm.base import BaseLLMProvider, LLMResponse

GENERAL_KNOWLEDGE_LABEL = "**General Knowledge — Not verified against your uploaded materials**"


class MockLLMProvider(BaseLLMProvider):
    """Offline mock adapter that clearly marks responses as mock and avoids fake LLM claims."""

    provider_name = "mock"
    model_name = "offline-mock-adapter"
    is_mock = True

    def generate(
        self,
        system_prompt: str,
        user_prompt: str,
        *,
        has_context: bool = True,
        question: str = "",
        context_text: str = "",
    ) -> LLMResponse:
        clean_question = (question or "").strip() or "your question"

        if not has_context or not context_text.strip():
            text = (
                f"**[Mock Mode — Offline Response]**\n\n"
                f"I could not find relevant excerpts in your uploaded study materials that meet the "
                f"similarity threshold for: *\"{clean_question}\"*.\n\n"
                f"{GENERAL_KNOWLEDGE_LABEL}\n\n"
                f"No real LLM is active right now (`LLM_PROVIDER=mock`). To get full AI explanations "
                f"when your uploaded notes do not cover a topic, add a `GEMINI_API_KEY` (or `GROQ_API_KEY`) "
                f"in `backend/.env` and set `LLM_PROVIDER=gemini` (or `groq`)."
            )
            return LLMResponse(
                text=text,
                provider=self.provider_name,
                model=self.model_name,
                is_mock=True,
            )

        snippets = _extract_clean_snippets(context_text)
        bullet_summary = "\n".join(f"{idx}. {snippet}" for idx, snippet in enumerate(snippets, start=1))

        text = (
            f"**[Mock Mode — Offline Response]**\n\n"
            f"Based on the retrieved excerpts from your uploaded materials for *\"{clean_question}\"*, "
            f"here is a structured summary generated deterministically without calling an external LLM:\n\n"
            f"### Key Retrieved Concepts\n"
            f"{bullet_summary}\n\n"
            f"### Step-by-Step Study Guidance\n"
            f"1. Review the cited source excerpts listed below to verify exact definitions and constraints.\n"
            f"2. Connect the key points above directly to the specific example or edge case in your doubt.\n"
            f"3. For richer natural-language synthesis, configure `GEMINI_API_KEY` in `backend/.env` and switch `LLM_PROVIDER=gemini`."
        )
        return LLMResponse(
            text=text,
            provider=self.provider_name,
            model=self.model_name,
            is_mock=True,
        )


def _extract_clean_snippets(context_text: str, max_snippets: int = 3) -> list[str]:
    blocks = [block.strip() for block in context_text.split("\n\n---\n\n") if block.strip()]
    snippets: list[str] = []
    for block in blocks[:max_snippets]:
        lines = block.splitlines()
        body = "\n".join(lines[1:] if len(lines) > 1 and lines[0].startswith("[Excerpt") else lines).strip()
        body = re.sub(r"\s+", " ", body)
        if len(body) > 260:
            body = body[:257].rstrip() + "..."
        if body:
            snippets.append(body)
    return snippets or ["Retrieved context was empty."]
