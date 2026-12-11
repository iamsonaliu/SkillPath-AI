"""Tests for ChromaDB persistence, cosine retrieval, threshold filtering, and deletion."""

from pathlib import Path

from app.services.chunker import ChunkRecord
from app.services.embeddings import EmbeddingService
from app.services.retriever import RetrieverService, distance_to_cosine_similarity
from app.services.vector_store import VectorStoreService
from tests.conftest import DeterministicHashEmbedder


def test_distance_to_cosine_similarity():
    assert distance_to_cosine_similarity(0.0) == 1.0
    assert distance_to_cosine_similarity(0.35) == 0.65
    assert distance_to_cosine_similarity(1.0) == 0.0
    assert distance_to_cosine_similarity(1.5) == 0.0


def test_vector_store_persists_across_restarts_and_handles_duplicates(tmp_path: Path):
    persist_dir = tmp_path / "chroma_persist"
    embedder = EmbeddingService(backend=DeterministicHashEmbedder())

    store1 = VectorStoreService(persist_dir=persist_dir, collection_name="persist_test")
    chunk = ChunkRecord(
        chunk_id="doc_1_chunk_0",
        doc_id="doc_1",
        topic_id="os",
        title="OS Notes.txt",
        chunk_index=0,
        page_number=None,
        text="A deadlock occurs when processes wait indefinitely for resources held by each other.",
        token_count=13,
    )
    emb = embedder.embed_documents([chunk.text])
    store1.upsert_chunks([chunk], emb)
    # Re-upserting same chunk ID should not duplicate count
    store1.upsert_chunks([chunk], emb)
    assert store1.count() == 1

    # Re-open PersistentClient from disk
    store2 = VectorStoreService(persist_dir=persist_dir, collection_name="persist_test")
    assert store2.count() == 1

    deleted = store2.delete_by_doc_id("doc_1")
    assert deleted == 1
    assert store2.count() == 0


def test_retriever_applies_similarity_threshold_and_topic_filter(
    test_embeddings: EmbeddingService,
    test_vector_store: VectorStoreService,
):
    chunks = [
        ChunkRecord(
            chunk_id="doc_a_chunk_0",
            doc_id="doc_a",
            topic_id="dsa",
            title="Graphs.md",
            chunk_index=0,
            page_number=None,
            text="Dijkstra algorithm finds shortest paths in weighted graphs with non-negative edges.",
            token_count=11,
        ),
        ChunkRecord(
            chunk_id="doc_b_chunk_0",
            doc_id="doc_b",
            topic_id="dbms",
            title="Normalization.md",
            chunk_index=0,
            page_number=None,
            text="Third normal form eliminates transitive dependencies in relational database schemas.",
            token_count=10,
        ),
    ]
    vecs = test_embeddings.embed_documents([c.text for c in chunks])
    test_vector_store.upsert_chunks(chunks, vecs)

    retriever = RetrieverService(
        embedding_service=test_embeddings,
        vector_store=test_vector_store,
        default_top_k=4,
        default_threshold=0.65,
    )

    # Exact-topic relevant query passes high threshold
    res_dsa = retriever.retrieve(
        "Dijkstra algorithm shortest paths weighted graphs",
        topic_id="dsa",
        similarity_threshold=0.5,
    )
    assert res_dsa.retrieval_status == "grounded"
    assert len(res_dsa.chunks) == 1
    assert res_dsa.chunks[0].doc_id == "doc_a"

    # Unrelated query fails 0.65 threshold
    res_unrelated = retriever.retrieve(
        "quantum entanglement thermodynamics photon spin",
        similarity_threshold=0.65,
    )
    assert res_unrelated.retrieval_status == "insufficient_context"
    assert res_unrelated.chunks == []
