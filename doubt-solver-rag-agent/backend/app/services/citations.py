"""Deterministic citation generation derived exclusively from retrieved chunk metadata."""

from __future__ import annotations

from app.schemas import CitationSchema
from app.services.retriever import RetrievedChunk


class CitationService:
    """Builds structured and human-readable citations without relying on LLM output."""

    @staticmethod
    def format_display(title: str, page_number: int | None, chunk_index: int) -> str:
        """Format citation string according to available PDF page or chunk index."""
        if page_number is not None:
            return f"Source: {title} — Page {page_number}"
        return f"Source: {title} — Chunk {chunk_index}"

    def build_citations(self, chunks: list[RetrievedChunk]) -> list[CitationSchema]:
        """Generate deduplicated citations preserving descending relevance order."""
        citations: list[CitationSchema] = []
        seen_keys: set[tuple[str, int | None, int]] = set()

        for chunk in chunks:
            dedup_key = (
                (chunk.doc_id, chunk.page_number, -1)
                if chunk.page_number is not None
                else (chunk.doc_id, None, chunk.chunk_index)
            )
            if dedup_key in seen_keys:
                continue
            seen_keys.add(dedup_key)

            excerpt = chunk.content[:220].strip()
            if len(chunk.content) > 220:
                excerpt += "..."

            citations.append(
                CitationSchema(
                    chunk_id=chunk.chunk_id,
                    doc_id=chunk.doc_id,
                    title=chunk.title,
                    page_number=chunk.page_number,
                    chunk_index=chunk.chunk_index,
                    similarity=chunk.similarity,
                    display=self.format_display(
                        title=chunk.title,
                        page_number=chunk.page_number,
                        chunk_index=chunk.chunk_index,
                    ),
                    excerpt=excerpt,
                )
            )

        return citations
