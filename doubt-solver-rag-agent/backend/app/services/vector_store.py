"""Persistent ChromaDB vector store for document chunk embeddings."""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any

import chromadb
from chromadb.api import ClientAPI

from app.services.chunker import ChunkRecord

logger = logging.getLogger(__name__)


class VectorStoreError(RuntimeError):
    """Raised when ChromaDB initialization or query operations fail."""


class VectorStoreService:
    """Manages persistent ChromaDB storage, upsert, cosine search, and deletion."""

    def __init__(
        self,
        persist_dir: Path | str,
        collection_name: str = "skillpath_doubt_solver_chunks",
        client: ClientAPI | None = None,
    ) -> None:
        self.persist_dir = Path(persist_dir)
        self.collection_name = collection_name
        try:
            if client is not None:
                self._client = client
            else:
                self.persist_dir.mkdir(parents=True, exist_ok=True)
                self._client = chromadb.PersistentClient(path=str(self.persist_dir))
            self._collection = self._client.get_or_create_collection(
                name=self.collection_name,
                metadata={"hnsw:space": "cosine"},
            )
        except Exception as exc:
            raise VectorStoreError(f"Failed to initialize ChromaDB: {exc}") from exc

    def upsert_chunks(
        self,
        chunks: list[ChunkRecord],
        embeddings: list[list[float]],
    ) -> int:
        """Insert or update chunk embeddings and metadata cleanly (idempotent on duplicate chunk IDs)."""
        if not chunks:
            return 0
        if len(chunks) != len(embeddings):
            raise VectorStoreError("Chunks count does not match embeddings count.")

        try:
            self._collection.upsert(
                ids=[c.chunk_id for c in chunks],
                documents=[c.text for c in chunks],
                embeddings=embeddings,
                metadatas=[c.to_chroma_metadata() for c in chunks],
            )
            return len(chunks)
        except Exception as exc:
            raise VectorStoreError(f"Failed to upsert chunks into ChromaDB: {exc}") from exc

    def query(
        self,
        query_embedding: list[float],
        top_k: int = 4,
        topic_id: str | None = None,
    ) -> list[dict[str, Any]]:
        """Perform dense cosine similarity search with optional topic metadata filtering."""
        try:
            total = self._collection.count()
            if total == 0:
                return []

            n_results = min(top_k, total)
            query_kwargs: dict[str, Any] = {
                "query_embeddings": [query_embedding],
                "n_results": n_results,
                "include": ["documents", "metadatas", "distances"],
            }
            if topic_id and topic_id.strip() and topic_id.strip().lower() != "all":
                query_kwargs["where"] = {"topicId": topic_id.strip()}

            raw = self._collection.query(**query_kwargs)
            ids = (raw.get("ids") or [[]])[0]
            docs = (raw.get("documents") or [[]])[0]
            metas = (raw.get("metadatas") or [[]])[0]
            distances = (raw.get("distances") or [[]])[0]

            results: list[dict[str, Any]] = []
            for chunk_id, doc_text, meta, distance in zip(ids, docs, metas, distances):
                meta = meta or {}
                results.append(
                    {
                        "chunk_id": meta.get("chunkId", chunk_id),
                        "doc_id": meta.get("docId", ""),
                        "topic_id": meta.get("topicId", "general"),
                        "title": meta.get("title", "Untitled Document"),
                        "chunk_index": int(meta.get("chunkIndex", 0)),
                        "page_number": (
                            int(meta["pageNumber"])
                            if meta.get("pageNumber") is not None
                            else None
                        ),
                        "content": doc_text or "",
                        "distance": float(distance),
                    }
                )
            return results
        except Exception as exc:
            raise VectorStoreError(f"ChromaDB query failed: {exc}") from exc

    def delete_by_doc_id(self, doc_id: str) -> int:
        """Delete all vector chunks belonging to ``doc_id`` and return removed count."""
        try:
            existing = self._collection.get(where={"docId": doc_id}, include=[])
            ids = existing.get("ids") or []
            if not ids:
                return 0
            self._collection.delete(where={"docId": doc_id})
            return len(ids)
        except Exception as exc:
            raise VectorStoreError(f"Failed to delete chunks for document '{doc_id}': {exc}") from exc

    def count(self) -> int:
        try:
            return int(self._collection.count())
        except Exception:
            return 0

    def health_status(self) -> str:
        try:
            self._collection.count()
            return "ready"
        except Exception as exc:
            return f"error: {type(exc).__name__}"
