"""End-to-end FastAPI endpoint tests covering upload, ask, delete, conversations, history, and errors."""

from tests.conftest import make_test_pdf_bytes


def test_health_and_settings_endpoints(api_client):
    root = api_client.get("/")
    assert root.status_code == 200
    assert root.json()["status"] == "running"

    health = api_client.get("/api/health")
    assert health.status_code == 200
    body = health.json()
    assert body["status"] == "ok"
    assert body["llm_provider"] == "mock"
    assert body["mock_mode"] is True

    settings_resp = api_client.get("/api/settings")
    assert settings_resp.status_code == 200
    settings_data = settings_resp.json()
    assert settings_data["chunk_size"] == 500
    assert settings_data["chunk_overlap"] == 100
    assert settings_data["top_k"] == 4
    assert settings_data["similarity_threshold"] == 0.65
    assert "gemini_api_key" not in settings_data


def test_upload_ask_history_and_delete_flow(api_client):
    md_content = (
        b"# Python Generators\n\n"
        b"Generators produce items lazily using the yield keyword instead of returning a full list."
    )
    ingest = api_client.post(
        "/api/rag/ingest",
        files={"file": ("Python Notes.md", md_content, "text/markdown")},
        data={"topic_id": "python"},
    )
    assert ingest.status_code == 201
    doc = ingest.json()["document"]
    assert doc["processing_status"] == "completed"
    assert doc["file_type"] == "md"
    doc_id = doc["document_id"]

    docs_list = api_client.get("/api/rag/documents")
    assert docs_list.status_code == 200
    assert len(docs_list.json()) == 1

    ask = api_client.post(
        "/api/doubts/ask",
        json={
            "question": "How do Python generators produce items lazily using yield?",
            "topic_id": "python",
            "similarity_threshold": 0.4,
        },
    )
    assert ask.status_code == 200
    ask_data = ask.json()
    assert ask_data["retrieval_status"] == "grounded"
    assert len(ask_data["citations"]) >= 1
    assert ask_data["citations"][0]["display"] == "Source: Python Notes.md — Chunk 0"
    conv_id = ask_data["conversation_id"]

    history = api_client.get("/api/doubts/history/python")
    assert history.status_code == 200
    assert len(history.json()) == 1
    assert history.json()[0]["doubt_id"] == ask_data["doubt_id"]

    # Delete document and ensure vector chunks are cleaned up
    deleted = api_client.delete(f"/api/rag/documents/{doc_id}")
    assert deleted.status_code == 200
    assert deleted.json()["deleted_chunks"] >= 1

    docs_after = api_client.get("/api/rag/documents")
    assert docs_after.json() == []

    delete_missing = api_client.delete(f"/api/rag/documents/{doc_id}")
    assert delete_missing.status_code == 404

    # Verify conversation saved both user and assistant messages
    conv_detail = api_client.get(f"/api/conversations/{conv_id}")
    assert conv_detail.status_code == 200
    assert len(conv_detail.json()["messages"]) == 2


def test_conversation_crud_and_feedback(api_client):
    created = api_client.post(
        "/api/conversations",
        json={"title": "DSA Study", "topic_id": "dsa"},
    )
    assert created.status_code == 201
    conv_id = created.json()["conversation_id"]

    listed = api_client.get("/api/conversations")
    assert listed.status_code == 200
    assert any(c["conversation_id"] == conv_id for c in listed.json())

    ask = api_client.post(
        "/api/doubts/ask",
        json={"question": "What is BFS?", "conversation_id": conv_id, "topic_id": "dsa"},
    )
    assert ask.status_code == 200

    detail = api_client.get(f"/api/conversations/{conv_id}").json()
    assistant_msg_id = detail["messages"][1]["message_id"]

    fb = api_client.patch(
        f"/api/conversations/{conv_id}/messages/{assistant_msg_id}/feedback",
        json={"feedback": "helpful"},
    )
    assert fb.status_code == 200
    assert fb.json()["feedback"] == "helpful"

    deleted = api_client.delete(f"/api/conversations/{conv_id}")
    assert deleted.status_code == 200
    assert api_client.get(f"/api/conversations/{conv_id}").status_code == 404


def test_upload_validation_errors(api_client):
    bad_ext = api_client.post(
        "/api/rag/ingest",
        files={"file": ("malware.exe", b"MZ...", "application/octet-stream")},
        data={"topic_id": "general"},
    )
    assert bad_ext.status_code == 400

    empty_file = api_client.post(
        "/api/rag/ingest",
        files={"file": ("empty.txt", b"", "text/plain")},
        data={"topic_id": "general"},
    )
    assert empty_file.status_code == 400

    valid_pdf = make_test_pdf_bytes(["Graph traversal uses BFS and DFS."])
    ok_pdf = api_client.post(
        "/api/rag/ingest",
        files={"file": ("graphs.pdf", valid_pdf, "application/pdf")},
        data={"topic_id": "dsa"},
    )
    assert ok_pdf.status_code == 201
