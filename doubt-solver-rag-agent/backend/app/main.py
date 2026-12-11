"""FastAPI application entry point and dependency wiring."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import router
from app.config import Settings, get_settings
from app.db.mongo import MongoManager
from app.services.citations import CitationService
from app.services.embeddings import EmbeddingService
from app.services.llm.base import BaseLLMProvider
from app.services.llm.factory import create_llm_provider
from app.services.rag_service import RagService
from app.services.retriever import RetrieverService
from app.services.vector_store import VectorStoreService

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(levelname)s | %(name)s | %(message)s",
)
logger = logging.getLogger(__name__)


def build_rag_service(
    settings: Settings,
    *,
    mongo: MongoManager | None = None,
    embeddings: EmbeddingService | None = None,
    vector_store: VectorStoreService | None = None,
    llm_provider: BaseLLMProvider | None = None,
) -> RagService:
    """Assemble RagService with explicit or default production dependencies."""
    mongo_mgr = mongo or MongoManager(
        uri=settings.mongodb_uri,
        db_name=settings.mongodb_db_name,
        allow_in_memory_fallback=settings.allow_in_memory_db_fallback,
    )
    emb_svc = embeddings or EmbeddingService(model_name=settings.embedding_model)
    vec_store = vector_store or VectorStoreService(
        persist_dir=settings.resolved_chroma_dir,
        collection_name=settings.chroma_collection_name,
    )
    retriever = RetrieverService(
        embedding_service=emb_svc,
        vector_store=vec_store,
        default_top_k=settings.top_k,
        default_threshold=settings.similarity_threshold,
    )
    provider = llm_provider or create_llm_provider(settings)
    return RagService(
        settings=settings,
        mongo=mongo_mgr,
        embeddings=emb_svc,
        vector_store=vec_store,
        retriever=retriever,
        citations=CitationService(),
        llm_provider=provider,
    )


def create_app(
    settings: Settings | None = None,
    rag_service: RagService | None = None,
    preload_embeddings: bool = False,
) -> FastAPI:
    """Create and configure the FastAPI application."""
    cfg = settings or get_settings()

    @asynccontextmanager
    async def lifespan(application: FastAPI):
        if not hasattr(application.state, "rag_service"):
            application.state.rag_service = rag_service or build_rag_service(cfg)
        if preload_embeddings and not application.state.rag_service.embeddings.is_loaded:
            try:
                application.state.rag_service.embeddings.preload()
            except Exception as exc:
                logger.warning("Deferred embedding model loading due to startup error: %s", exc)
        yield
        application.state.rag_service.mongo.close()

    app = FastAPI(
        title="SkillPath AI — Doubt Solver RAG Agent",
        description="Grounded RAG-based Doubt Solver backend with local embeddings, ChromaDB, MongoDB, and modular LLM providers.",
        version="1.0.0",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    if rag_service is not None:
        app.state.rag_service = rag_service

    app.include_router(router)

    @app.get("/", include_in_schema=False)
    def root() -> dict[str, str]:
        return {
            "service": "SkillPath AI — Doubt Solver RAG Agent API",
            "status": "running",
            "health": "/api/health",
            "docs": "/docs",
            "frontend_note": "Serve frontend/ separately (e.g. python -m http.server 5500) and open http://127.0.0.1:5500",
        }

    return app


app = create_app()
