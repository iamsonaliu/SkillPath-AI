"""Shared test fixtures using isolated in-memory MongoDB, ephemeral ChromaDB, and deterministic embeddings."""

from __future__ import annotations

import hashlib
import io
import math
import re
from pathlib import Path

import chromadb
import mongomock
import pytest
from fastapi.testclient import TestClient
from pypdf import PdfWriter

from app.config import Settings
from app.db.mongo import MongoManager
from app.main import build_rag_service, create_app
from app.services.embeddings import EmbeddingService
from app.services.llm.mock import MockLLMProvider
from app.services.vector_store import VectorStoreService


class DeterministicHashEmbedder:
    """Fast local bag-of-words hash embedder producing unit-normalized 64-d vectors for tests."""

    dim = 64

    def encode(
        self,
        sentences: list[str],
        batch_size: int = 32,
        normalize_embeddings: bool = True,
        show_progress_bar: bool = False,
    ) -> list[list[float]]:
        vectors: list[list[float]] = []
        for sentence in sentences:
            vec = [0.0] * self.dim
            tokens = re.findall(r"[a-z0-9]+", sentence.lower())
            for token in tokens:
                digest = hashlib.sha256(token.encode("utf-8")).digest()
                bucket = int.from_bytes(digest[:2], "big") % self.dim
                sign = 1.0 if digest[2] % 2 == 0 else -1.0
                vec[bucket] += sign
            norm = math.sqrt(sum(v * v for v in vec)) or 1.0
            if normalize_embeddings:
                vec = [v / norm for v in vec]
            vectors.append(vec)
        return vectors


def make_test_pdf_bytes(pages: list[str]) -> bytes:
    """Create a real multi-page PDF byte payload with text streams using pypdf + minimal PDF content."""
    # Build a valid PDF with actual selectable text using minimal PDF syntax so pypdf extracts exact pages
    objects: list[bytes] = []

    def add_obj(body: bytes) -> int:
        objects.append(body)
        return len(objects)

    catalog_id = add_obj(b"<< /Type /Catalog /Pages 2 0 R >>")
    assert catalog_id == 1
    pages_id = add_obj(b"")  # placeholder for /Pages
    font_id = add_obj(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")

    page_ids: list[int] = []
    for page_text in pages:
        escaped = (
            page_text.replace("\\", "\\\\")
            .replace("(", "\\(")
            .replace(")", "\\)")
        )
        stream_data = f"BT /F1 12 Tf 72 720 Td ({escaped}) Tj ET".encode("latin-1", errors="replace")
        content_body = (
            f"<< /Length {len(stream_data)} >>\nstream\n".encode("ascii")
            + stream_data
            + b"\nendstream"
        )
        content_id = add_obj(content_body)
        page_body = (
            f"<< /Type /Page /Parent {pages_id} 0 R /MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F1 {font_id} 0 R >> >> /Contents {content_id} 0 R >>"
        ).encode("ascii")
        page_ids.append(add_obj(page_body))

    kids = " ".join(f"{pid} 0 R" for pid in page_ids)
    objects[pages_id - 1] = f"<< /Type /Pages /Kids [{kids}] /Count {len(page_ids)} >>".encode("ascii")

    buf = io.BytesIO()
    buf.write(b"%PDF-1.4\n")
    offsets: list[int] = [0]
    for idx, obj in enumerate(objects, start=1):
        offsets.append(buf.tell())
        buf.write(f"{idx} 0 obj\n".encode("ascii"))
        buf.write(obj)
        buf.write(b"\nendobj\n")

    xref_pos = buf.tell()
    buf.write(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    buf.write(b"0000000000 65535 f \n")
    for offset in offsets[1:]:
        buf.write(f"{offset:010d} 00000 n \n".encode("ascii"))
    buf.write(
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("ascii")
    )
    return buf.getvalue()


@pytest.fixture
def test_settings(tmp_path: Path) -> Settings:
    return Settings(
        _env_file=None,
        llm_provider="mock",
        gemini_api_key=None,
        groq_api_key=None,
        chunk_size=500,
        chunk_overlap=100,
        top_k=4,
        similarity_threshold=0.65,
        chroma_persist_dir=str(tmp_path / "chroma_db"),
        upload_dir=str(tmp_path / "uploads"),
        max_upload_size_mb=2,
        debug=True,
    )


@pytest.fixture
def test_mongo() -> MongoManager:
    client = mongomock.MongoClient()
    return MongoManager(
        uri="mongodb://localhost:27017",
        db_name="skillpath_test",
        client=client,
    )


@pytest.fixture
def test_embeddings() -> EmbeddingService:
    return EmbeddingService(
        model_name="sentence-transformers/all-MiniLM-L6-v2",
        backend=DeterministicHashEmbedder(),
    )


@pytest.fixture
def test_vector_store(tmp_path: Path) -> VectorStoreService:
    return VectorStoreService(
        persist_dir=tmp_path / "chroma_ephemeral",
        collection_name=f"test_col_{tmp_path.name}",
        client=chromadb.EphemeralClient(),
    )


@pytest.fixture
def test_rag_service(
    test_settings: Settings,
    test_mongo: MongoManager,
    test_embeddings: EmbeddingService,
    test_vector_store: VectorStoreService,
):
    return build_rag_service(
        settings=test_settings,
        mongo=test_mongo,
        embeddings=test_embeddings,
        vector_store=test_vector_store,
        llm_provider=MockLLMProvider(),
    )


@pytest.fixture
def api_client(test_settings: Settings, test_rag_service):
    app = create_app(
        settings=test_settings,
        rag_service=test_rag_service,
        preload_embeddings=False,
    )
    with TestClient(app) as client:
        yield client
