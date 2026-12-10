"""Dense cosine retrieval with similarity threshold filtering and context construction."""

from __future__ import annotations

from dataclasses import dataclass

from app.services.embeddings import EmbeddingService
from app.services.vector_store import VectorStoreService


@dataclass(frozen=True)
class RetrievedChunk:
    """Single retrieved chunk with interpreted cosine similarity."""

    chunk_id: str
    doc_id: str
    topic_id: str
    title: str
    chunk_index: int
    page_number: int | None
    similarity: float
    content: str


@dataclass(frozen=True)
class RetrievalResult:
    """Outcome of semantic retrieval and threshold filtering."""

    chunks: list[RetrievedChunk]
    candidates: list[RetrievedChunk]
    retrieval_status: str  # "grounded" | "insufficient_context"
    context_text: str


def distance_to_cosine_similarity(distance: float) -> float:
    """Convert ChromaDB cosine distance (`1 - cosine_similarity`) to similarity in [0, 1]."""
    sim = 1.0 - float(distance)
    return round(max(0.0, min(1.0, sim)), 4)


class RetrieverService:
    """Embeds student queries, searches ChromaDB, applies threshold, and builds context."""

    def __init__(
        self,
        embedding_service: EmbeddingService,
        vector_store: VectorStoreService,
        default_top_k: int = 4,
        default_threshold: float = 0.65,
    ) -> None:
        self._embedder = embedding_service
        self._vector_store = vector_store
        self.default_top_k = default_top_k
        self.default_threshold = default_threshold

    def retrieve(
        self,
        question: str,
        top_k: int | None = None,
        similarity_threshold: float | None = None,
        topic_id: str | None = None,
    ) -> RetrievalResult:
        """Retrieve relevant document chunks meeting the cosine similarity threshold."""
        k = top_k if top_k is not None else self.default_top_k
        threshold = (
            similarity_threshold
            if similarity_threshold is not None
            else self.default_threshold
        )

        query_vec = self._embedder.embed_query(question)
        raw_matches = self._vector_store.query(
            query_embedding=query_vec,
            top_k=k,
            topic_id=topic_id,
        )

        candidates: list[RetrievedChunk] = []
        for match in raw_matches:
            sim = distance_to_cosine_similarity(match["distance"])
            candidates.append(
                RetrievedChunk(
                    chunk_id=match["chunk_id"],
                    doc_id=match["doc_id"],
                    topic_id=match["topic_id"],
                    title=match["title"],
                    chunk_index=match["chunk_index"],
                    page_number=match["page_number"],
                    similarity=sim,
                    content=match["content"],
                )
            )

        candidates.sort(key=lambda item: item.similarity, reverse=True)
        passed = [item for item in candidates if item.similarity >= threshold]

        if not passed:
            return RetrievalResult(
                chunks=[],
                candidates=candidates,
                retrieval_status="insufficient_context",
                context_text="",
            )

        context_blocks: list[str] = []
        for idx, chunk in enumerate(passed, start=1):
            location = (
                f"Page {chunk.page_number}"
                if chunk.page_number is not None
                else f"Chunk {chunk.chunk_index}"
            )
            context_blocks.append(
                f"[Excerpt {idx} | Title: {chunk.title} | {location} | "
                f"ChunkID: {chunk.chunk_id} | Similarity: {chunk.similarity:.2f}]\n"
                f"{chunk.content}"
            )

        return RetrievalResult(
            chunks=passed,
            candidates=candidates,
            retrieval_status="grounded",
            context_text="\n\n---\n\n".join(context_blocks),
        )
