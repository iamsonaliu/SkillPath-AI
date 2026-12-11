"""MongoDB connection manager and modular repositories for documents, conversations, and doubts."""

from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any

import mongomock
from pymongo import ASCENDING, DESCENDING, MongoClient
from pymongo.collection import Collection
from pymongo.database import Database
from pymongo.errors import PyMongoError

logger = logging.getLogger(__name__)


def utc_now() -> datetime:
    """Return timezone-aware UTC timestamp."""
    return datetime.now(timezone.utc)


def _strip_mongo_id(doc: dict[str, Any] | None) -> dict[str, Any] | None:
    if doc is None:
        return None
    cleaned = dict(doc)
    cleaned.pop("_id", None)
    return cleaned


class DocumentRepository:
    """Persistence repository for the `documents` collection."""

    def __init__(self, collection: Collection) -> None:
        self._col = collection

    def ensure_indexes(self) -> None:
        self._col.create_index([("document_id", ASCENDING)], unique=True)
        self._col.create_index([("topic_id", ASCENDING), ("upload_timestamp", DESCENDING)])
        self._col.create_index([("processing_status", ASCENDING)])

    def create(self, record: dict[str, Any]) -> dict[str, Any]:
        payload = dict(record)
        self._col.insert_one(payload)
        return _strip_mongo_id(payload) or payload

    def update(self, document_id: str, updates: dict[str, Any]) -> dict[str, Any] | None:
        self._col.update_one({"document_id": document_id}, {"$set": updates})
        return self.get(document_id)

    def get(self, document_id: str) -> dict[str, Any] | None:
        return _strip_mongo_id(self._col.find_one({"document_id": document_id}))

    def list_all(self, topic_id: str | None = None) -> list[dict[str, Any]]:
        query: dict[str, Any] = {}
        if topic_id:
            query["topic_id"] = topic_id
        cursor = self._col.find(query).sort("upload_timestamp", DESCENDING)
        return [_strip_mongo_id(item) for item in cursor if item is not None]

    def delete(self, document_id: str) -> bool:
        result = self._col.delete_one({"document_id": document_id})
        return result.deleted_count > 0


class ConversationRepository:
    """Persistence repository for the `conversations` collection."""

    def __init__(self, collection: Collection) -> None:
        self._col = collection

    def ensure_indexes(self) -> None:
        self._col.create_index([("conversation_id", ASCENDING)], unique=True)
        self._col.create_index([("updated_at", DESCENDING)])
        self._col.create_index([("topic_id", ASCENDING)])

    def create(self, record: dict[str, Any]) -> dict[str, Any]:
        payload = dict(record)
        self._col.insert_one(payload)
        return _strip_mongo_id(payload) or payload

    def get(self, conversation_id: str) -> dict[str, Any] | None:
        return _strip_mongo_id(self._col.find_one({"conversation_id": conversation_id}))

    def list_all(self) -> list[dict[str, Any]]:
        cursor = self._col.find({}).sort("updated_at", DESCENDING)
        return [_strip_mongo_id(item) for item in cursor if item is not None]

    def append_messages(
        self,
        conversation_id: str,
        messages: list[dict[str, Any]],
        new_title: str | None = None,
        topic_id: str | None = None,
    ) -> dict[str, Any] | None:
        set_fields: dict[str, Any] = {"updated_at": utc_now()}
        if new_title:
            set_fields["title"] = new_title
        if topic_id:
            set_fields["topic_id"] = topic_id

        self._col.update_one(
            {"conversation_id": conversation_id},
            {
                "$push": {"messages": {"$each": messages}},
                "$set": set_fields,
            },
        )
        return self.get(conversation_id)

    def update_message_feedback(
        self,
        conversation_id: str,
        message_id: str,
        feedback: str | None,
    ) -> bool:
        result = self._col.update_one(
            {"conversation_id": conversation_id, "messages.message_id": message_id},
            {"$set": {"messages.$.feedback": feedback, "updated_at": utc_now()}},
        )
        return result.matched_count > 0

    def delete(self, conversation_id: str) -> bool:
        result = self._col.delete_one({"conversation_id": conversation_id})
        return result.deleted_count > 0


class DoubtRepository:
    """Persistence repository for the `doubts` collection."""

    def __init__(self, collection: Collection) -> None:
        self._col = collection

    def ensure_indexes(self) -> None:
        self._col.create_index([("doubt_id", ASCENDING)], unique=True)
        self._col.create_index([("topic_id", ASCENDING), ("timestamp", DESCENDING)])
        self._col.create_index([("conversation_id", ASCENDING), ("timestamp", ASCENDING)])

    def create(self, record: dict[str, Any]) -> dict[str, Any]:
        payload = dict(record)
        self._col.insert_one(payload)
        return _strip_mongo_id(payload) or payload

    def list_by_topic(self, topic_id: str, limit: int = 50) -> list[dict[str, Any]]:
        query: dict[str, Any] = {} if topic_id == "all" else {"topic_id": topic_id}
        cursor = self._col.find(query).sort("timestamp", DESCENDING).limit(limit)
        return [_strip_mongo_id(item) for item in cursor if item is not None]

    def delete_by_conversation(self, conversation_id: str) -> int:
        result = self._col.delete_many({"conversation_id": conversation_id})
        return int(result.deleted_count)


class MongoManager:
    """Manages MongoDB client lifecycle, indexes, and repository access."""

    def __init__(
        self,
        uri: str,
        db_name: str,
        allow_in_memory_fallback: bool = True,
        client: MongoClient | None = None,
    ) -> None:
        self._uri = uri
        self._db_name = db_name
        self._allow_fallback = allow_in_memory_fallback
        self._client: MongoClient | None = client
        self._db: Database | None = None
        self.mode: str = "disconnected"

        if client is not None:
            self._db = client[db_name]
            self.mode = "connected"
            self._init_repositories()
        else:
            self.connect()

    def connect(self) -> None:
        """Connect to MongoDB, falling back to mongomock when configured and unreachable."""
        try:
            client = MongoClient(self._uri, serverSelectionTimeoutMS=2500)
            client.admin.command("ping")
            self._client = client
            self._db = client[self._db_name]
            self.mode = "connected"
            logger.info("Connected to MongoDB database '%s'.", self._db_name)
        except PyMongoError as exc:
            if not self._allow_fallback:
                self.mode = f"error: {type(exc).__name__}"
                raise
            logger.warning(
                "MongoDB unreachable (%s). Falling back to in-memory mongomock store.",
                type(exc).__name__,
            )
            self._client = mongomock.MongoClient()
            self._db = self._client[self._db_name]
            self.mode = "in-memory-fallback"

        self._init_repositories()

    def _init_repositories(self) -> None:
        assert self._db is not None
        self.documents = DocumentRepository(self._db["documents"])
        self.conversations = ConversationRepository(self._db["conversations"])
        self.doubts = DoubtRepository(self._db["doubts"])

        self.documents.ensure_indexes()
        self.conversations.ensure_indexes()
        self.doubts.ensure_indexes()

    def close(self) -> None:
        if self._client is not None:
            self._client.close()
            self._client = None
            self._db = None
