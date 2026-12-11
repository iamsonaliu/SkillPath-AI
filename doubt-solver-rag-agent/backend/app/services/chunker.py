"""Sentence-aware configurable token chunking with preserved source metadata."""

from __future__ import annotations

import re
from dataclasses import dataclass

from app.services.document_processor import PageContent

_TOKEN_PATTERN = re.compile(r"\w+|[^\w\s]")
_SENTENCE_SPLIT_PATTERN = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9`\"'(\[])|\n{2,}")


@dataclass(frozen=True)
class ChunkRecord:
    """Single text chunk and its complete provenance metadata."""

    chunk_id: str
    doc_id: str
    topic_id: str
    title: str
    chunk_index: int
    page_number: int | None
    text: str
    token_count: int

    def to_chroma_metadata(self) -> dict[str, str | int]:
        """Serialize metadata for ChromaDB (excluding None values)."""
        meta: dict[str, str | int] = {
            "chunkId": self.chunk_id,
            "docId": self.doc_id,
            "topicId": self.topic_id,
            "title": self.title,
            "chunkIndex": self.chunk_index,
        }
        if self.page_number is not None:
            meta["pageNumber"] = self.page_number
        return meta


def count_tokens(text: str) -> int:
    """Deterministic local token counter over words and punctuation."""
    if not text:
        return 0
    return len(_TOKEN_PATTERN.findall(text))


def split_into_sentences(text: str) -> list[str]:
    """Split cleaned text into logical sentences/paragraphs while preserving structure."""
    if not text.strip():
        return []
    raw_parts = _SENTENCE_SPLIT_PATTERN.split(text.strip())
    return [part.strip() for part in raw_parts if part and part.strip()]


def _split_oversized_segment(segment: str, chunk_size: int, chunk_overlap: int) -> list[str]:
    """Split a single segment exceeding ``chunk_size`` tokens into overlapping token windows."""
    words = segment.split()
    if not words:
        return []

    pieces: list[str] = []
    start = 0
    while start < len(words):
        end = start
        window: list[str] = []
        token_total = 0
        while end < len(words):
            word_tokens = max(1, count_tokens(words[end]))
            if window and token_total + word_tokens > chunk_size:
                break
            window.append(words[end])
            token_total += word_tokens
            end += 1

        pieces.append(" ".join(window))
        if end >= len(words):
            break

        # Step backwards from `end` until overlap budget is reached
        overlap_tokens = 0
        next_start = end
        while next_start > start + 1 and overlap_tokens < chunk_overlap:
            next_start -= 1
            overlap_tokens += max(1, count_tokens(words[next_start]))
        start = max(start + 1, next_start)

    return pieces


def chunk_pages(
    pages: list[PageContent],
    doc_id: str,
    topic_id: str,
    title: str,
    chunk_size: int = 500,
    chunk_overlap: int = 100,
) -> list[ChunkRecord]:
    """Chunk extracted pages into sentence-aware token-bounded chunks with metadata."""
    if chunk_size <= 0:
        raise ValueError("chunk_size must be positive.")
    if chunk_overlap < 0 or chunk_overlap >= chunk_size:
        raise ValueError("chunk_overlap must be >= 0 and strictly less than chunk_size.")

    chunks: list[ChunkRecord] = []
    chunk_index = 0

    for page in pages:
        sentences = split_into_sentences(page.text)
        if not sentences:
            continue

        # Normalize any single sentence that exceeds chunk_size
        units: list[tuple[str, int]] = []
        for sentence in sentences:
            tok = count_tokens(sentence)
            if tok <= chunk_size:
                units.append((sentence, tok))
            else:
                for sub in _split_oversized_segment(sentence, chunk_size, chunk_overlap):
                    units.append((sub, count_tokens(sub)))

        current_units: list[tuple[str, int]] = []
        current_tokens = 0

        for unit_text, unit_tokens in units:
            if current_units and current_tokens + unit_tokens > chunk_size:
                chunk_text = " ".join(text for text, _ in current_units).strip()
                chunks.append(
                    ChunkRecord(
                        chunk_id=f"{doc_id}_chunk_{chunk_index}",
                        doc_id=doc_id,
                        topic_id=topic_id,
                        title=title,
                        chunk_index=chunk_index,
                        page_number=page.page_number,
                        text=chunk_text,
                        token_count=count_tokens(chunk_text),
                    )
                )
                chunk_index += 1

                # Retain trailing units up to chunk_overlap tokens
                overlap_units: list[tuple[str, int]] = []
                overlap_total = 0
                for prev_text, prev_tok in reversed(current_units):
                    if overlap_units and overlap_total + prev_tok > chunk_overlap:
                        break
                    if prev_tok <= chunk_overlap or not overlap_units:
                        if overlap_total + prev_tok <= chunk_overlap:
                            overlap_units.insert(0, (prev_text, prev_tok))
                            overlap_total += prev_tok
                        else:
                            break
                current_units = overlap_units
                current_tokens = overlap_total

            current_units.append((unit_text, unit_tokens))
            current_tokens += unit_tokens

        if current_units:
            chunk_text = " ".join(text for text, _ in current_units).strip()
            chunks.append(
                ChunkRecord(
                    chunk_id=f"{doc_id}_chunk_{chunk_index}",
                    doc_id=doc_id,
                    topic_id=topic_id,
                    title=title,
                    chunk_index=chunk_index,
                    page_number=page.page_number,
                    text=chunk_text,
                    token_count=count_tokens(chunk_text),
                )
            )
            chunk_index += 1

    return chunks
