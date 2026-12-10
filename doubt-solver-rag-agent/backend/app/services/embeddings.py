"""Local SentenceTransformer embedding service with singleton/lazy initialization."""

from __future__ import annotations

import logging
import threading
from typing import Protocol

logger = logging.getLogger(__name__)


class EmbeddingBackend(Protocol):
    """Protocol for embedding backends (SentenceTransformer or deterministic test double)."""

    def encode(
        self,
        sentences: list[str],
        batch_size: int = 32,
        normalize_embeddings: bool = True,
        show_progress_bar: bool = False,
    ) -> object: ...


class EmbeddingError(RuntimeError):
    """Raised when embedding model loading or inference fails."""


class EmbeddingService:
    """Reusable embedding service backed by sentence-transformers/all-MiniLM-L6-v2."""

    def __init__(
        self,
        model_name: str = "sentence-transformers/all-MiniLM-L6-v2",
        backend: EmbeddingBackend | None = None,
    ) -> None:
        self.model_name = model_name
        self._model: EmbeddingBackend | None = backend
        self._lock = threading.Lock()

    @property
    def is_loaded(self) -> bool:
        return self._model is not None

    def _get_model(self) -> EmbeddingBackend:
        if self._model is not None:
            return self._model
        with self._lock:
            if self._model is not None:
                return self._model
            try:
                from sentence_transformers import SentenceTransformer

                logger.info("Loading embedding model '%s'...", self.model_name)
                self._model = SentenceTransformer(self.model_name)
                logger.info("Embedding model '%s' loaded.", self.model_name)
            except Exception as exc:
                raise EmbeddingError(
                    f"Failed to load embedding model '{self.model_name}': {exc}"
                ) from exc
        return self._model

    def preload(self) -> None:
        """Eagerly load the embedding model during startup."""
        self._get_model()

    def embed_documents(self, texts: list[str], batch_size: int = 32) -> list[list[float]]:
        """Generate normalized dense embeddings for a list of document chunks."""
        if not texts:
            return []
        try:
            model = self._get_model()
            vectors = model.encode(
                texts,
                batch_size=batch_size,
                normalize_embeddings=True,
                show_progress_bar=False,
            )
            return [list(map(float, row)) for row in vectors]
        except EmbeddingError:
            raise
        except Exception as exc:
            raise EmbeddingError(f"Failed to embed document chunks: {exc}") from exc

    def embed_query(self, query: str) -> list[float]:
        """Generate a normalized dense embedding for a single student question."""
        cleaned = (query or "").strip()
        if not cleaned:
            raise EmbeddingError("Query text cannot be empty.")
        try:
            model = self._get_model()
            vectors = model.encode(
                [cleaned],
                batch_size=1,
                normalize_embeddings=True,
                show_progress_bar=False,
            )
            return list(map(float, vectors[0]))
        except EmbeddingError:
            raise
        except Exception as exc:
            raise EmbeddingError(f"Failed to embed query: {exc}") from exc
