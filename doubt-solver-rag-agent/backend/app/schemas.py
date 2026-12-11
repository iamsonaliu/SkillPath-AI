"""Pydantic request and response schemas for the Doubt Solver RAG Agent API."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field


class CitationSchema(BaseModel):
    """Grounded citation derived exclusively from retrieved chunk metadata."""

    chunk_id: str
    doc_id: str
    title: str
    page_number: int | None = None
    chunk_index: int
    similarity: float
    display: str
    excerpt: str = ""


class RetrievedSourceSchema(BaseModel):
    """Metadata and score for a retrieved document chunk."""

    chunk_id: str
    doc_id: str
    topic_id: str
    title: str
    chunk_index: int
    page_number: int | None = None
    similarity: float
    content: str


class AskDoubtRequest(BaseModel):
    """Request body for asking a doubt."""

    question: str = Field(..., min_length=1, max_length=4000)
    conversation_id: str | None = None
    topic_id: str | None = None
    top_k: int | None = Field(default=None, ge=1, le=20)
    similarity_threshold: float | None = Field(default=None, ge=0.0, le=1.0)


class AskDoubtResponse(BaseModel):
    """Response payload for an answered doubt."""

    doubt_id: str
    conversation_id: str
    question: str
    answer: str
    citations: list[CitationSchema] = Field(default_factory=list)
    retrieved_sources: list[RetrievedSourceSchema] = Field(default_factory=list)
    topic_id: str
    provider: str
    model: str
    is_mock: bool
    retrieval_status: Literal["grounded", "insufficient_context"]
    is_general_knowledge: bool = False
    timestamp: datetime


class DocumentRecordSchema(BaseModel):
    """Persisted metadata for an ingested document."""

    document_id: str
    filename: str
    title: str
    file_type: Literal["pdf", "txt", "md"]
    upload_timestamp: datetime
    processing_status: Literal["processing", "completed", "failed"]
    chunk_count: int = 0
    topic_id: str = "general"
    error_info: str | None = None
    file_size_bytes: int = 0


class IngestResponse(BaseModel):
    """Response payload returned after document upload and ingestion."""

    document: DocumentRecordSchema
    message: str


class DeleteDocumentResponse(BaseModel):
    """Response payload after deleting a document."""

    document_id: str
    deleted_chunks: int
    message: str


class MessageSchema(BaseModel):
    """Single message within a conversation."""

    message_id: str
    role: Literal["user", "assistant"]
    content: str
    citations: list[CitationSchema] = Field(default_factory=list)
    provider: str | None = None
    model: str | None = None
    is_mock: bool = False
    retrieval_status: str | None = None
    is_general_knowledge: bool = False
    feedback: Literal["helpful", "not_helpful"] | None = None
    timestamp: datetime


class CreateConversationRequest(BaseModel):
    """Request body for creating a new conversation."""

    title: str | None = Field(default=None, max_length=120)
    topic_id: str | None = Field(default="general", max_length=100)


class ConversationSummarySchema(BaseModel):
    """Lightweight conversation item for sidebar listing."""

    conversation_id: str
    title: str
    topic_id: str
    created_at: datetime
    updated_at: datetime
    message_count: int = 0


class ConversationDetailSchema(BaseModel):
    """Full conversation payload including messages."""

    conversation_id: str
    title: str
    topic_id: str
    created_at: datetime
    updated_at: datetime
    messages: list[MessageSchema] = Field(default_factory=list)


class FeedbackRequest(BaseModel):
    """User feedback payload on an assistant message."""

    feedback: Literal["helpful", "not_helpful"] | None = None


class DoubtHistoryItemSchema(BaseModel):
    """Saved doubt history record."""

    doubt_id: str
    conversation_id: str
    question: str
    answer: str
    citations: list[CitationSchema] = Field(default_factory=list)
    retrieved_sources: list[RetrievedSourceSchema] = Field(default_factory=list)
    topic_id: str
    timestamp: datetime
    provider: str
    retrieval_status: str


class HealthResponse(BaseModel):
    """System health and component status."""

    status: Literal["ok", "degraded"]
    backend: str = "running"
    llm_provider: str
    mock_mode: bool
    provider_ready: bool
    provider_error: str | None = None
    embedding_model: str
    embedding_loaded: bool
    vector_db_status: str
    vector_chunk_count: int
    mongodb_status: str
    settings: dict[str, object]
