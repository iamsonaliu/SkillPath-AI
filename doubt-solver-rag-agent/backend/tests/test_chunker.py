"""Tests for sentence-aware chunking and chunk metadata preservation."""

from app.services.chunker import chunk_pages, count_tokens
from app.services.document_processor import PageContent


def test_chunk_pages_preserves_metadata_and_pdf_page_numbers():
    pages = [
        PageContent(page_number=1, text="Binary search divides sorted arrays in half. Each step discards half of the elements."),
        PageContent(page_number=2, text="Its worst-case time complexity is O(log n) because the search space halves every iteration."),
    ]
    chunks = chunk_pages(
        pages=pages,
        doc_id="doc_abc",
        topic_id="dsa",
        title="Algorithms.pdf",
        chunk_size=500,
        chunk_overlap=100,
    )

    assert len(chunks) == 2
    assert chunks[0].chunk_id == "doc_abc_chunk_0"
    assert chunks[0].doc_id == "doc_abc"
    assert chunks[0].topic_id == "dsa"
    assert chunks[0].title == "Algorithms.pdf"
    assert chunks[0].chunk_index == 0
    assert chunks[0].page_number == 1

    assert chunks[1].chunk_index == 1
    assert chunks[1].page_number == 2
    assert chunks[1].to_chroma_metadata()["pageNumber"] == 2


def test_chunk_pages_omits_page_number_for_text_or_markdown():
    pages = [
        PageContent(
            page_number=None,
            text="Python generators yield values lazily using the yield keyword. They save memory on large streams.",
        )
    ]
    chunks = chunk_pages(
        pages=pages,
        doc_id="doc_md",
        topic_id="python",
        title="Python Notes.md",
        chunk_size=500,
        chunk_overlap=100,
    )

    assert len(chunks) == 1
    assert chunks[0].page_number is None
    meta = chunks[0].to_chroma_metadata()
    assert "pageNumber" not in meta
    assert meta["chunkId"] == "doc_md_chunk_0"
    assert meta["docId"] == "doc_md"
    assert meta["topicId"] == "python"
    assert meta["title"] == "Python Notes.md"
    assert meta["chunkIndex"] == 0


def test_chunk_pages_respects_size_and_overlap_on_long_document():
    sentences = [
        f"Sentence number {i} explains how dynamic programming caches overlapping subproblems efficiently."
        for i in range(40)
    ]
    pages = [PageContent(page_number=None, text=" ".join(sentences))]
    chunks = chunk_pages(
        pages=pages,
        doc_id="doc_long",
        topic_id="dp",
        title="DP Guide.txt",
        chunk_size=80,
        chunk_overlap=25,
    )

    assert len(chunks) > 2
    for chunk in chunks:
        assert count_tokens(chunk.text) <= 85  # within configured budget
    # Verify overlap carries sentence continuity between adjacent chunks
    first_tail_words = set(chunks[0].text.split()[-8:])
    second_head_words = set(chunks[1].text.split()[:16])
    assert len(first_tail_words.intersection(second_head_words)) > 0
