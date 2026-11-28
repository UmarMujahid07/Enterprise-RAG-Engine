"""
core/vector_store.py

Persistent ChromaDB collection manager with per-user data isolation.

Isolation model: ONE shared collection, but every chunk carries a
`user_id` in its metadata, and every search filters on it. ChromaDB
applies the `where` filter BEFORE ranking by similarity, so a user's
query can never even see another user's chunks.
"""

import chromadb
from core.config import settings
from core.embedding_function import GeminiEmbeddingFunction


class VectorStore:
    def __init__(self):
        # PersistentClient writes to disk, so data survives restarts.
        self.client = chromadb.PersistentClient(path=str(settings.VECTOR_DB_DIR))
        self.collection = self.client.get_or_create_collection(
            name=settings.COLLECTION_NAME,
            embedding_function=GeminiEmbeddingFunction(),
        )
        print("COLLECTION CONFIG:", self.collection.configuration)

    def add_documents(
        self,
        chunks: list[str],
        metadatas: list[dict],
        ids: list[str],
        user_id: int,
    ) -> None:
        """Stores chunks stamped with the owner's user_id."""
        # Stamp ownership onto every chunk's metadata. Callers can't
        # forget it, because this is the only way chunks get in.
        owned_metadatas = [{**meta, "user_id": user_id} for meta in metadatas]

        # Prefix IDs with the user id so two users uploading identically
        # named files can never overwrite each other's chunks
        # (ChromaDB overwrites on duplicate IDs).
        owned_ids = [f"u{user_id}_{chunk_id}" for chunk_id in ids]

        self.collection.add(
            documents=chunks,
            metadatas=owned_metadatas,
            ids=owned_ids,
        )

    def debug_user_documents(self, user_id: int) -> dict:
        """Temporary diagnostic method for checking stored metadata."""
        results = self.collection.get(
            where={"user_id": user_id},
            limit=5,
            include=["metadatas", "documents"],
        )

        return {
            "user_id_checked": user_id,
            "matching_chunks": len(results["ids"]),
            "sample_metadata": results["metadatas"],
            "sample_documents": results["documents"],
        }

        
    def query(
        self,
        query_embedding: list[float],
        user_id: int,
        n_results: int = None,
        document_ids: list[str] | None = None,
    ) -> dict:
        """
        Search only the authenticated user's documents.
        If document_ids are provided, restrict search to those documents.
        Otherwise, search across all documents owned by the user.
        """

        where_filter = {"user_id": user_id}

        if document_ids:
            where_filter = {
                "$and": [
                    {"user_id": user_id},
                    {"document_id": {"$in": document_ids}},
                ]
            }

        return self.collection.query(
            query_embeddings=[query_embedding],
            n_results=n_results or settings.TOP_K_RESULTS,
            where=where_filter,
            include=["documents", "metadatas", "distances"],
        )
        
    
    def get_document_chunks(
        self,
        user_id: int,
        document_ids: list[str] | None = None,
    ) -> dict:
        """
        Retrieve all chunks from the authenticated user's documents.
        Optionally restrict retrieval to selected document IDs.
        """
        where_filter = {"user_id": user_id}

        if document_ids:
            where_filter = {
                "$and": [
                    {"user_id": user_id},
                    {"document_id": {"$in": document_ids}},
                ]
            }

        return self.collection.get(
            where=where_filter,
            include=["documents", "metadatas"],
        )



    def document_count(self, user_id: int = None) -> int:
        """Total chunks, or only one user's chunks if user_id is given."""
        if user_id is None:
            return self.collection.count()
        # include=[] fetches IDs only (cheap), then we count them.
        return len(self.collection.get(where={"user_id": user_id}, include=[])["ids"])
    
    
    def list_documents(self, user_id: int) -> list[dict]:
        """List unique documents belonging to one user."""
        import re

        result = self.collection.get(
            where={"user_id": user_id},
            include=["metadatas"],
        )

        documents = {}

        for metadata in result.get("metadatas") or []:
            source = metadata.get("source")

            if not source:
                continue

            # Existing source values are UUID-prefixed stored filenames.
            document_id = metadata.get("document_id") or source
            original_filename = metadata.get("original_filename")

            # Backward compatibility for chunks ingested before Step 12.4.
            if not original_filename:
                match = re.match(r"^[0-9a-fA-F]{32}_(.+)$", source)
                original_filename = match.group(1) if match else source

            if document_id not in documents:
                documents[document_id] = {
                    "id": document_id,
                    "filename": original_filename,
                    "chunks_count": 0,
                    "pages": set(),
                }

            documents[document_id]["chunks_count"] += 1

            page = metadata.get("page")
            if page is not None:
                documents[document_id]["pages"].add(page)

        return [
            {
                **document,
                "pages": sorted(document["pages"]),
            }
            for document in sorted(
                documents.values(),
                key=lambda item: item["filename"].lower(),
            )
        ]

       
    def delete_document(self, document_id: str, user_id: int) -> bool:
        """Delete one document's chunks, restricted to its owner."""
    
        result = self.collection.get(
            where={"user_id": user_id},
            include=["metadatas"],
        )
    
        chunk_ids = []
    
        for chunk_id, metadata in zip(
            result.get("ids") or [],
            result.get("metadatas") or [],
        ):
            source = metadata.get("source")
            stored_document_id = metadata.get("document_id") or source
    
            if stored_document_id == document_id:
                chunk_ids.append(chunk_id)
    
        if not chunk_ids:
            return False
    
        self.collection.delete(ids=chunk_ids)
        return True

 


# Singleton shared by the whole app.
vector_store = VectorStore()