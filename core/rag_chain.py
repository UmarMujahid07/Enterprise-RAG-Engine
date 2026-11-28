"""
core/rag_chain.py

The core RAG orchestration logic: retrieval + grounded generation.

Why this file exists:
This is the layer that turns "search" into "question answering."
vector_store.py can find relevant chunks, but a chunk isn't an answer —
we need to hand those chunks to an LLM with strict instructions to
answer ONLY from what was retrieved. Without this constraint, Gemini
will happily use its own training knowledge to fill gaps, which
defeats the entire purpose of RAG: grounding answers in YOUR documents,
not the model's general knowledge (which may be outdated, wrong, or
simply not what the user is asking about).
"""

import google.generativeai as genai
from pydantic_settings import sources
from core.config import settings
from core.embedding_function import embed_query
from core.vector_store import vector_store
# Reuses the same genai.configure() call made in embedding_function.py —
# safe to call again, it's idempotent (just resets the API key config).
genai.configure(api_key=settings.GOOGLE_API_KEY)



import re


def _display_filename(metadata: dict) -> str:
    """Return the original filename when available, with legacy fallback."""
    original_filename = metadata.get("original_filename")
    if original_filename:
        return original_filename

    source = metadata.get("source", "Unknown document")

    # Older chunks store a UUID followed by an underscore and filename.
    return re.sub(r"^[0-9a-fA-F]{32}_", "", source)

# Initialize the generation model once at import time, not per-request —
# avoids re-instantiating this object on every single query.
generation_model = genai.GenerativeModel(settings.GENERATION_MODEL_NAME)





def _build_grounded_prompt(
    question: str,
    retrieved_chunks: list[str],
    metadatas: list[dict],
    conversation_history: list[dict] | None = None,
) -> str:
    """Build a grounded prompt with document-wise summarization support."""

    context_sections = []

    for i, (chunk, meta) in enumerate(
        zip(retrieved_chunks, metadatas), start=1
    ):
        filename = _display_filename(meta)
        document_id = meta.get("document_id", "Unknown")
        page = meta.get("page", "Unknown")

        context_sections.append(
            f"[Source {i}: Document ID: {document_id} | "
            f"Filename: {filename} | Page: {page}]\n{chunk}"
        )

    context_block = "\n\n".join(context_sections)

    history_block = "No previous conversation."

    if conversation_history:
        history_block = "\n".join(
            f"{message['role'].upper()}: {message['content']}"
            for message in conversation_history
        )

    prompt = f"""You are an enterprise document question-answering assistant.

Your task is to answer the user's question using ONLY the provided document excerpts.

CONVERSATION HISTORY:
{history_block}

INSTRUCTIONS:
1. Carefully examine ALL provided document excerpts.
2. Use conversation history to understand follow-up questions.
3. Treat the latest user question as the main question.
4. Conversation history is context only, not verified evidence.
5. Ground all factual claims ONLY in the provided excerpts.
6. Never use outside knowledge or invent missing information.
7. Identify documents using their Document ID, not filename alone.
8. Documents with identical filenames but different Document IDs
   must be treated as separate documents.
9. For document summarization requests:
   - Create a separate section for EVERY distinct Document ID.
   - Use the original filename as the section heading.
   - If filenames are identical, distinguish them as
     "First upload", "Second upload", etc.
   - Summarize the key points of each document independently.
   - Include relevant details from ALL available chunks of that document.
   - Cite supporting information using this exact format:
     (Source: filename, Page: X).
   - Do not merge two documents just because their filenames match.
   - If a document has insufficient readable content, clearly say so.
10. After individual document summaries, provide an
    "Overall Combined Overview" section.
11. For normal questions, provide a direct answer and cite
    the relevant documents and pages.
12. If information is missing, clearly mention what is missing.
13. Never claim that a document was analyzed if its excerpts
    do not contain usable information.
14. Use clear headings and bullet points.
15. Document IDs are internal identifiers.
    Never display Document IDs in the final answer.
    Use them only to distinguish documents internally.

DOCUMENT EXCERPTS:
{context_block}

LATEST USER QUESTION:
{question}

GROUNDED ANSWER:"""

    return prompt


REFUSAL_TEXT = "I don't have enough information in the provided documents to answer this."



def answer_question(
    question: str,
    user_id: int,
    conversation_history: list[dict] | None = None,
    document_ids: list[str] | None = None,
) -> dict:
    """
    Full RAG pipeline:
    - Summarization: retrieve all chunks from scoped documents.
    - Normal questions: use semantic top-K retrieval.
    """

    # Identify document summarization requests.
    summary_keywords = (
        "summarize",
        "summary",
        "summarise",
        "key points",
        "main points",
        "overview of my documents",
    )

    is_summarization = any(
        keyword in question.lower()
        for keyword in summary_keywords
    )

    if is_summarization:
        print("[RAG] Summarization mode: retrieving all document chunks.", flush=True)

        results = vector_store.get_document_chunks(
            user_id=user_id,
            document_ids=document_ids,
        )

        retrieved_chunks = results.get("documents") or []
        retrieved_metadatas = results.get("metadatas") or []

    else:
        print("[RAG] Normal semantic retrieval mode.", flush=True)

        query_vector = embed_query(question)

        results = vector_store.query(
            query_vector,
            user_id=user_id,
            document_ids=document_ids,
        )

        retrieved_chunks = results["documents"][0]
        retrieved_metadatas = results["metadatas"][0]

    print("\n========== RAG DEBUG ==========")
    print("User ID:", user_id)
    print("Summarization:", is_summarization)
    print("Retrieved chunks:", len(retrieved_chunks))
    print("Retrieved metadata:", retrieved_metadatas)
    print(
        "First retrieved chunk:",
        retrieved_chunks[0][:500] if retrieved_chunks else "NONE"
    )
    print("================================\n")

    if not retrieved_chunks:
        return {
            "answer": "No documents found. Please upload a document first.",
            "sources": [],
        }

    print("[RAG] Building prompt...", flush=True)

    prompt = _build_grounded_prompt(
        question,
        retrieved_chunks,
        retrieved_metadatas,
        conversation_history,
    )

    print("[RAG] Prompt built. Calling Gemini...", flush=True)

    response = generation_model.generate_content(prompt)

    print("[RAG] Gemini response received.", flush=True)

    response_text = response.text.strip()

    if response_text == REFUSAL_TEXT:
        return {"answer": response_text, "sources": []}

    citations = re.findall(
        r"\(Source:\s*(.+?)\)",
        response_text,
    )

    cited_pages = set()

    for citation in citations:
        filename_match = re.match(
            r"(.+?),\s*Page\s+(\d+)",
            citation,
        )

        if not filename_match:
            continue

        filename = filename_match.group(1).strip()

        page_numbers = re.findall(
            r"Page\s+(\d+)",
            citation,
        )

        for page_number in page_numbers:
            cited_pages.add((filename, int(page_number)))

    sources = []
    seen_sources = set()

    for chunk, metadata in zip(
        retrieved_chunks,
        retrieved_metadatas,
    ):
        filename = _display_filename(metadata)
        page = metadata.get("page")
        source_key = (filename, page)

        if source_key in cited_pages and source_key not in seen_sources:
            sources.append({
                "source": filename,
                "page": page,
                "snippet": chunk,
            })
            seen_sources.add(source_key)

    print("CITED PAGES:", cited_pages)
    print(
        "RETURNED SOURCES:",
        [(s["source"], s["page"]) for s in sources]
    )

    return {
        "answer": response_text,
        "sources": sources,
    }
