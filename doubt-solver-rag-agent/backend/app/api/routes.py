"""REST API endpoints for the Doubt Solver RAG Agent."""

from __future__ import annotations

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile, status

from app.schemas import (
    AskDoubtRequest,
    AskDoubtResponse,
    ConversationDetailSchema,
    ConversationSummarySchema,
    CreateConversationRequest,
    DeleteDocumentResponse,
    DocumentRecordSchema,
    DoubtHistoryItemSchema,
    FeedbackRequest,
    HealthResponse,
    IngestResponse,
)
from app.services.document_processor import DocumentExtractionError, DocumentValidationError
from app.services.llm.base import LLMProviderError
from app.services.rag_service import RagService, ResourceNotFoundError

router = APIRouter(prefix="/api", tags=["Doubt Solver RAG"])


def get_rag_service(request: Request) -> RagService:
    return request.app.state.rag_service


@router.get("/health", response_model=HealthResponse)
def health_check(request: Request) -> HealthResponse:
    service: RagService = request.app.state.rag_service
    settings = service.settings
    provider_error: str | None = None
    provider_ready = True
    try:
        settings.validate_selected_provider()
    except ValueError as exc:
        provider_ready = False
        provider_error = str(exc)

    vector_status = service.vector_store.health_status()
    overall = "ok" if provider_ready and vector_status == "ready" else "degraded"

    return HealthResponse(
        status=overall,
        backend="running",
        llm_provider=settings.llm_provider,
        mock_mode=settings.is_mock_mode,
        provider_ready=provider_ready,
        provider_error=provider_error,
        embedding_model=settings.embedding_model,
        embedding_loaded=service.embeddings.is_loaded,
        vector_db_status=vector_status,
        vector_chunk_count=service.vector_store.count(),
        mongodb_status=service.mongo.mode,
        settings=settings.to_safe_dict(),
    )


@router.get("/settings")
def get_public_settings(service: RagService = Depends(get_rag_service)) -> dict[str, object]:
    """Return non-secret RAG configuration for the frontend Settings view."""
    return service.settings.to_safe_dict()


@router.post("/doubts/ask", response_model=AskDoubtResponse)
def ask_doubt(
    payload: AskDoubtRequest,
    service: RagService = Depends(get_rag_service),
) -> AskDoubtResponse:
    try:
        return service.ask_doubt(
            question=payload.question,
            conversation_id=payload.conversation_id,
            topic_id=payload.topic_id,
            top_k=payload.top_k,
            similarity_threshold=payload.similarity_threshold,
        )
    except ResourceNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except LLMProviderError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from exc


@router.post("/rag/ingest", response_model=IngestResponse, status_code=status.HTTP_201_CREATED)
async def ingest_document(
    file: UploadFile = File(...),
    topic_id: str = Form(default="general"),
    title: str | None = Form(default=None),
    service: RagService = Depends(get_rag_service),
) -> IngestResponse:
    content = await file.read()
    try:
        return service.ingest_document(
            filename=file.filename,
            content=content,
            topic_id=topic_id,
            title=title,
        )
    except DocumentValidationError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except DocumentExtractionError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc


@router.get("/rag/documents", response_model=list[DocumentRecordSchema])
def list_documents(
    topic_id: str | None = Query(default=None),
    service: RagService = Depends(get_rag_service),
) -> list[DocumentRecordSchema]:
    return service.list_documents(topic_id=topic_id)


@router.delete("/rag/documents/{document_id}", response_model=DeleteDocumentResponse)
def delete_document(
    document_id: str,
    service: RagService = Depends(get_rag_service),
) -> DeleteDocumentResponse:
    try:
        return service.delete_document(document_id)
    except ResourceNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.get("/doubts/history/{topic_id}", response_model=list[DoubtHistoryItemSchema])
def doubt_history(
    topic_id: str,
    service: RagService = Depends(get_rag_service),
) -> list[DoubtHistoryItemSchema]:
    return service.get_doubt_history(topic_id=topic_id)


@router.get("/conversations", response_model=list[ConversationSummarySchema])
def list_conversations(
    service: RagService = Depends(get_rag_service),
) -> list[ConversationSummarySchema]:
    return service.list_conversations()


@router.post(
    "/conversations",
    response_model=ConversationDetailSchema,
    status_code=status.HTTP_201_CREATED,
)
def create_conversation(
    payload: CreateConversationRequest | None = None,
    service: RagService = Depends(get_rag_service),
) -> ConversationDetailSchema:
    req = payload or CreateConversationRequest()
    return service.create_conversation(title=req.title, topic_id=req.topic_id)


@router.get("/conversations/{conversation_id}", response_model=ConversationDetailSchema)
def get_conversation(
    conversation_id: str,
    service: RagService = Depends(get_rag_service),
) -> ConversationDetailSchema:
    try:
        return service.get_conversation(conversation_id)
    except ResourceNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.delete("/conversations/{conversation_id}")
def delete_conversation(
    conversation_id: str,
    service: RagService = Depends(get_rag_service),
) -> dict[str, str]:
    try:
        return service.delete_conversation(conversation_id)
    except ResourceNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc


@router.patch("/conversations/{conversation_id}/messages/{message_id}/feedback")
def update_feedback(
    conversation_id: str,
    message_id: str,
    payload: FeedbackRequest,
    service: RagService = Depends(get_rag_service),
) -> dict[str, object]:
    try:
        return service.set_message_feedback(
            conversation_id=conversation_id,
            message_id=message_id,
            feedback=payload.feedback,
        )
    except ResourceNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
