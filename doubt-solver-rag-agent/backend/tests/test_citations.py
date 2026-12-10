"""Tests for deterministic citation generation from retrieved metadata."""

from app.services.citations import CitationService
from app.services.retriever import RetrievedChunk


def test_citation_formats_pdf_page_and_markdown_chunk():
    service = CitationService()
    chunks = [
        RetrievedChunk(
            chunk_id="doc_1_chunk_4",
            doc_id="doc_1",
            topic_id="python",
            title="Python Notes.pdf",
            chunk_index=4,
            page_number=5,
            similarity=0.88,
            content="Decorators wrap functions to extend behavior without modifying source code.",
        ),
        RetrievedChunk(
            chunk_id="doc_2_chunk_2",
            doc_id="doc_2",
            topic_id="python",
            title="Python Notes.md",
            chunk_index=2,
            page_number=None,
            similarity=0.79,
            content="List comprehensions offer concise syntax for transforming iterables.",
        ),
    ]

    citations = service.build_citations(chunks)
    assert len(citations) == 2
    assert citations[0].display == "Source: Python Notes.pdf — Page 5"
    assert citations[0].chunk_id == "doc_1_chunk_4"
    assert citations[1].display == "Source: Python Notes.md — Chunk 2"
    assert citations[1].chunk_id == "doc_2_chunk_2"


def test_citation_deduplicates_same_pdf_page():
    service = CitationService()
    chunks = [
        RetrievedChunk(
            chunk_id="doc_1_chunk_0",
            doc_id="doc_1",
            topic_id="dsa",
            title="Notes.pdf",
            chunk_index=0,
            page_number=3,
            similarity=0.91,
            content="First paragraph on page 3.",
        ),
        RetrievedChunk(
            chunk_id="doc_1_chunk_1",
            doc_id="doc_1",
            topic_id="dsa",
            title="Notes.pdf",
            chunk_index=1,
            page_number=3,
            similarity=0.82,
            content="Second paragraph on page 3.",
        ),
    ]
    citations = service.build_citations(chunks)
    assert len(citations) == 1
    assert citations[0].display == "Source: Notes.pdf — Page 3"
