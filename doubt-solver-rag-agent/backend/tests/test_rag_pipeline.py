"""Tests for end-to-end RAG orchestration, PDF page citations, and failure handling."""

import pytest

from app.services.document_processor import DocumentExtractionError
from app.services.llm.mock import GENERAL_KNOWLEDGE_LABEL
from tests.conftest import make_test_pdf_bytes


def test_rag_ingest_pdf_preserves_pages_and_answers_with_citations(test_rag_service):
    pdf_bytes = make_test_pdf_bytes(
        [
            "Hash tables map keys to array indices using a hash function in average O(1) lookup time.",
            "Collisions in hash tables are resolved via chaining or open addressing.",
        ]
    )
    ingest_res = test_rag_service.ingest_document(
        filename="Hashing Guide.pdf",
        content=pdf_bytes,
        topic_id="dsa",
    )
    assert ingest_res.document.processing_status == "completed"
    assert ingest_res.document.chunk_count == 2

    ask_res = test_rag_service.ask_doubt(
        question="How are collisions in hash tables resolved via chaining or open addressing?",
        topic_id="dsa",
        similarity_threshold=0.4,
    )
    assert ask_res.retrieval_status == "grounded"
    assert ask_res.is_general_knowledge is False
    assert len(ask_res.citations) >= 1
    assert any(c.display == "Source: Hashing Guide.pdf — Page 2" for c in ask_res.citations)


def test_rag_insufficient_context_labels_general_knowledge(test_rag_service):
    ask_res = test_rag_service.ask_doubt(
        question="Explain quantum chromodynamics quark confinement",
        topic_id="physics",
        similarity_threshold=0.65,
    )
    assert ask_res.retrieval_status == "insufficient_context"
    assert ask_res.is_general_knowledge is True
    assert ask_res.citations == []
    assert GENERAL_KNOWLEDGE_LABEL in ask_res.answer


def test_rag_failed_document_is_recorded_as_failed_not_completed(test_rag_service):
    corrupt_pdf = b"%PDF-1.4\nnot-a-valid-pdf-body"
    with pytest.raises(DocumentExtractionError):
        test_rag_service.ingest_document(
            filename="broken.pdf",
            content=corrupt_pdf,
            topic_id="dsa",
        )

    docs = test_rag_service.list_documents()
    assert len(docs) == 1
    assert docs[0].processing_status == "failed"
    assert docs[0].chunk_count == 0
    assert docs[0].error_info
    assert test_rag_service.vector_store.count() == 0
