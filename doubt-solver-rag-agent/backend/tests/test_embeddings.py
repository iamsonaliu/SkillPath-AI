"""Tests for embedding service singleton loading, batching, and error handling."""

from __future__ import annotations

import pytest

from app.services.embeddings import EmbeddingError, EmbeddingService


class SpyEmbeddingBackend:
    """Tracks encode calls and instantiation count."""

    def __init__(self) -> None:
        self.calls: list[tuple[list[str], int]] = []

    def encode(
        self,
        sentences: list[str],
        batch_size: int = 32,
        normalize_embeddings: bool = True,
        show_progress_bar: bool = False,
    ):
        self.calls.append((list(sentences), batch_size))
        return [[0.5, 0.5, 0.5, 0.5] for _ in sentences]


def test_embedding_service_reuses_model_across_queries():
    spy = SpyEmbeddingBackend()
    svc = EmbeddingService(backend=spy)
    assert svc.is_loaded is True

    doc_vecs = svc.embed_documents(["Chunk one", "Chunk two"], batch_size=16)
    q1 = svc.embed_query("First doubt")
    q2 = svc.embed_query("Second doubt")

    assert len(doc_vecs) == 2
    assert len(q1) == 4
    assert len(q2) == 4
    assert spy.calls[0] == (["Chunk one", "Chunk two"], 16)
    assert len(spy.calls) == 3


def test_embedding_service_handles_empty_inputs():
    svc = EmbeddingService(backend=SpyEmbeddingBackend())
    assert svc.embed_documents([]) == []

    with pytest.raises(EmbeddingError):
        svc.embed_query("   ")
