import json
import os
import re
import time
import uuid
from bisect import bisect_right
from concurrent.futures import ThreadPoolExecutor
from typing import Iterator, Literal

import PyPDF2
from fastapi import BackgroundTasks, FastAPI, UploadFile, File, HTTPException, Form, Path
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pinecone import Pinecone
from pinecone.exceptions import NotFoundException
from pydantic import BaseModel, Field
from dotenv import load_dotenv

from langchain_text_splitters import RecursiveCharacterTextSplitter
from langchain_pinecone import PineconeVectorStore
from langchain_google_genai import ChatGoogleGenerativeAI, GoogleGenerativeAIEmbeddings
from langchain_core.prompts import PromptTemplate
from langchain_core.output_parsers import StrOutputParser

# Initialize environment variables
load_dotenv()
PINECONE_API_KEY = os.getenv("PINECONE_API_KEY")
PINECONE_INDEX_NAME = os.getenv("PINECONE_INDEX_NAME")

# Initialize FastAPI application
app = FastAPI(
    title="AI RAG Analyzer API",
    description="Backend API for processing PDFs and querying them using RAG and Google Gemini.",
    version="1.0.0"
)

# Configure CORS for frontend communication (supports deployed production and local development)
cors_origins_env = os.getenv(
    "CORS_ORIGINS",
    "https://ai-rag-analyzer.vercel.app,http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000"
)
allowed_origins = [origin.strip() for origin in cors_origins_env.split(",") if origin.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Ensure temporary upload directory exists
UPLOAD_FOLDER = 'temp_uploads'
os.makedirs(UPLOAD_FOLDER, exist_ok=True)

# Initialize AI Models
# Note: models/gemini-embedding-001 generates 3072-dimensional vectors matching the Pinecone index
embeddings = GoogleGenerativeAIEmbeddings(model="models/gemini-embedding-001")

# Use stable production Gemini 3.5 Flash-Lite for fast responses
# Note: temperature is left unset because Gemini 3.5 deprecates sampling parameters
DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
GEMINI_MODEL = os.getenv("GEMINI_MODEL", DEFAULT_GEMINI_MODEL)
llm = ChatGoogleGenerativeAI(model=GEMINI_MODEL)

MAX_UPLOAD_MB = 5
# Only accept ids the frontend generates, so an empty id can never reach the shared default namespace
SESSION_ID_PATTERN = r"^session-[A-Za-z0-9-]+$"
# Older sessions are deleted at the next upload. A session's id starts with its creation time
SESSION_LIFETIME_HOURS = 24
# Passages retrieved for a specific question, and for one about the document as a whole
QUESTION_PASSAGES = 8
WHOLE_DOCUMENT_PASSAGES = 100
FOLLOW_UPS_MARKER = "---FOLLOW_UPS---"

class ChatMessage(BaseModel):
    """An earlier message in the conversation."""
    role: Literal["user", "ai"]
    content: str

class ChatRequest(BaseModel):
    """Pydantic model for incoming chat requests."""
    question: str
    session_id: str = Field(pattern=SESSION_ID_PATTERN)
    history: list[ChatMessage] = Field(default=[], max_length=20)
    whole_document: bool = False

def extract_pages_from_pdf(filepath: str) -> list[str]:
    """
    Extracts the text of each page of a saved PDF file.
    
    Args:
        filepath (str): The local path to the PDF file.
        
    Returns:
        list[str]: The text of every page, in order. Empty for pages without text.
    """
    try:
        with open(filepath, "rb") as file:
            reader = PyPDF2.PdfReader(file)
            return [page.extract_text() or "" for page in reader.pages]
    except Exception as e:
        raise Exception(f"Failed to read PDF text: {str(e)}")
    
def chunk_pages(pages: list[str]) -> list:
    """
    Splits a document into smaller, overlapping chunks for vectorization.
    A chunk may run over a page break, so each one records its first and last page.

    Args:
        pages (list[str]): The text of every page.

    Returns:
        list: A list of Document objects containing the chunked text.
    """
    text_splitter = RecursiveCharacterTextSplitter(
        chunk_size=2000,
        chunk_overlap=200,
        length_function=len,
        add_start_index=True
    )
    raw_text = ""
    page_starts = []
    for page in pages:
        page_starts.append(len(raw_text))
        if page:
            raw_text += page + "\n"
    chunks = text_splitter.create_documents([raw_text])
    for chunk in chunks:
        start = chunk.metadata["start_index"]
        chunk.metadata["page"] = bisect_right(page_starts, start)
        chunk.metadata["end_page"] = bisect_right(page_starts, start + len(chunk.page_content) - 1)
    return chunks

def format_docs(docs) -> str:
    """Helper function to format retrieved LangChain documents with explicit index tags."""
    return "\n\n".join(f"[Source {idx+1}]:\n{doc.page_content}" for idx, doc in enumerate(docs))

def get_vectorstore(session_id: str) -> PineconeVectorStore:
    """Opens the Pinecone namespace that belongs to a session."""
    return PineconeVectorStore(
        index_name=PINECONE_INDEX_NAME,
        embedding=embeddings,
        namespace=session_id
    )

def format_history(history: list[ChatMessage]) -> str:
    """Formats earlier messages for use in a prompt."""
    return "\n".join(f"{'User' if m.role == 'user' else 'Assistant'}: {m.content}" for m in history)

def plan_search(question: str, history: list[ChatMessage]) -> tuple[str, bool]:
    """
    Decides how to look up the answer to a question.

    Returns:
        tuple[str, bool]: The question, rewritten so a follow-up like "explain the second point" can be
        searched for on its own, and whether it needs the whole document rather than a few passages.
    """
    prompt = PromptTemplate.from_template(
        """You prepare questions about one document for a search engine that finds a few matching passages in it.

If a few passages can't answer the last question because it is about the document as a whole, reply only with
WHOLE_DOCUMENT. Examples: a summary, the main points, what the document is about, or a list of every date in it.

Otherwise, rewrite the last question so it makes sense without the conversation. Keep its language and meaning.
If it already does, repeat it unchanged. Reply with the question only.

Conversation:
{history}

Last question: {question}"""
    )
    chain = prompt | llm | StrOutputParser()
    plan = chain.invoke({"history": format_history(history), "question": question}).strip()
    if "WHOLE_DOCUMENT" in plan:
        return question, True
    return plan or question, False

def retrieve_passages(request: ChatRequest) -> list:
    """Finds the passages needed to answer a question, scoped to the session's namespace."""
    vectorstore = get_vectorstore(request.session_id)
    query, whole_document = request.question, request.whole_document
    if not whole_document:
        query, whole_document = plan_search(request.question, request.history)
    if whole_document:
        docs = vectorstore.similarity_search(query, k=WHOLE_DOCUMENT_PASSAGES)
        # Reading order, not relevance order, so the model sees the document as written
        docs.sort(key=lambda doc: doc.metadata.get("start_index", 0))
    else:
        docs = vectorstore.similarity_search(query, k=QUESTION_PASSAGES)
    if not docs:
        raise HTTPException(status_code=404, detail="No document found for this session. Upload the PDF again.")
    return docs

def stream_answer(request: ChatRequest, docs: list) -> Iterator[str]:
    """Generates the raw model answer, including the follow-up questions block, piece by piece."""
    template = """Use the following pieces of retrieved context to answer the question. 
        If you don't know the answer, just say that you don't know. 
        Keep the answer concise, informative, and professional.
        
        Cite your facts using bracketed citation numbers like [1], [2], or [3] immediately after key statements corresponding to the numbered Sources provided below.
        
        At the very end of your response, provide exactly two concise, relevant follow-up questions that the user might want to explore next based on this document context. Format them strictly like this:
        ---FOLLOW_UPS---
        - [First follow-up question]
        - [Second follow-up question]
        
        Context:
        {context}
        
        Conversation so far (its citation numbers do not match the Sources above):
        {history}
        
        Question: {question}
        
        Answer:"""
    chain = PromptTemplate.from_template(template) | llm | StrOutputParser()
    yield from chain.stream({
        "context": format_docs(docs),
        "history": format_history(request.history),
        "question": request.question
    })

def suggest_questions(raw_text: str) -> list[str]:
    """Writes three questions worth asking about a document, based on how it starts."""
    prompt = PromptTemplate.from_template(
        """Below is the start of a document. Write three questions that a reader of this document would want answered
and that the text below answers. Each must be specific to it, about a different topic, and at most 10 words long.
Do not ask for a summary. Write in the language of the document. Reply with one question per line and nothing else.

Document:
{text}"""
    )
    chain = prompt | llm | StrOutputParser()
    lines = [line.strip().lstrip("-*•0123456789. ") for line in chain.invoke({"text": raw_text[:20000]}).splitlines()]
    return [line for line in lines if line][:3]

def delete_old_sessions() -> None:
    """Deletes sessions past their lifetime, such as those of tabs that were closed."""
    try:
        index = Pinecone(api_key=PINECONE_API_KEY).Index(PINECONE_INDEX_NAME)
        oldest = (time.time() - SESSION_LIFETIME_HOURS * 3600) * 1000
        for namespace in index.describe_index_stats().namespaces:
            created = re.match(r"^session-(\d{13})-", namespace)
            if created and int(created[1]) < oldest:
                index.delete(delete_all=True, namespace=namespace)
    except Exception as e:
        print(f"WARNING: Could not delete old sessions: {e}")

def parse_answer(raw_answer: str, docs: list) -> dict:
    """Splits a raw model answer into the answer, the passages it cites, and follow-up questions."""
    answer, _, follow_up_block = raw_answer.partition(FOLLOW_UPS_MARKER)

    follow_ups = []
    for line in follow_up_block.strip().split("\n"):
        line_clean = line.strip().lstrip("-*•0123456789. ").strip("[]")
        if len(line_clean) > 5:
            if not line_clean.endswith("?"):
                line_clean += "?"
            follow_ups.append(line_clean)

    cited = set()
    for group in re.findall(r"\[((?:source\s+)?\d+(?:\s*,\s*(?:source\s+)?\d+)*)\]", answer, re.IGNORECASE):
        cited.update(int(number) for number in re.findall(r"\d+", group))

    return {
        "answer": answer.strip(),
        "sources": [
            {
                "id": idx,
                "content": doc.page_content.strip(),
                # Pinecone returns numbers as floats. Sessions from before pages were recorded have none
                "page": int(doc.metadata["page"]) if "page" in doc.metadata else None,
                "end_page": int(doc.metadata["end_page"]) if "end_page" in doc.metadata else None,
                "metadata": doc.metadata
            }
            for idx, doc in enumerate(docs, start=1) if idx in cited
        ],
        "follow_ups": follow_ups[:2]
    }

# The endpoints below are plain functions, not async: they make blocking calls, and FastAPI
# runs plain functions in worker threads so one slow request doesn't hold up the others.

@app.post("/upload")
def upload_file(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    session_id: str = Form(..., pattern=SESSION_ID_PATTERN)
):
    """
    Endpoint to handle PDF uploads, extract text, vectorize chunks, 
    and store them in the Pinecone vector database.
    """
    content = file.file.read(MAX_UPLOAD_MB * 1024 * 1024 + 1)
    if len(content) > MAX_UPLOAD_MB * 1024 * 1024:
        raise HTTPException(status_code=413, detail=f"This PDF is too large. The limit is {MAX_UPLOAD_MB} MB.")
    # The PDF header may be preceded by a few stray bytes, which readers tolerate
    if not file.filename.lower().endswith(".pdf") or b"%PDF-" not in content[:1024]:
        raise HTTPException(status_code=400, detail="Invalid file type. Only PDFs are allowed.")
    
    # Never build the path from the client-supplied filename (prevents path traversal)
    filepath = os.path.join(UPLOAD_FOLDER, f"{uuid.uuid4().hex}.pdf")
    
    try:
        with open(filepath, "wb") as buffer:
            buffer.write(content)
        pages = extract_pages_from_pdf(filepath)
        document_chunks = chunk_pages(pages)
        if not document_chunks:
            raise HTTPException(
                status_code=400,
                detail="No text found in this PDF. It may be a scan, which can't be read. Try a PDF with selectable text."
            )
        
        print(f"INFO: Created {len(document_chunks)} total chunks. Generating vectors...")
        
        # Written while the vectors are being stored, so it adds little to the wait
        pool = ThreadPoolExecutor(max_workers=1)
        suggestions = pool.submit(suggest_questions, "\n".join(pages))
        pool.shutdown(wait=False)

        # Ingest into Pinecone under the unique session namespace
        PineconeVectorStore.from_documents(
            document_chunks,
            embeddings,
            index_name=PINECONE_INDEX_NAME,
            namespace=session_id
        )
        print("INFO: Vectors successfully uploaded to Pinecone!")
        
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        # Clean up temporary uploaded file to prevent server storage bloat
        if os.path.exists(filepath):
            try:
                os.remove(filepath)
            except Exception as cleanup_err:
                print(f"WARNING: Could not remove temporary file {filepath}: {cleanup_err}")
    
    try:
        questions = suggestions.result(timeout=5)
    except Exception as e:
        # The document is ready without them, so the frontend falls back to general questions
        print(f"WARNING: Could not suggest questions: {e!r}")
        questions = []

    background_tasks.add_task(delete_old_sessions)
    return {
        "message": "File successfully uploaded and processed.",
        "filename": file.filename,
        "total_chunks": len(document_chunks),
        "questions": questions
    }
    
@app.post("/chat")
def chat_with_document(request: ChatRequest):
    """
    Endpoint to handle user questions. Retrieves relevant context from Pinecone 
    and generates an AI response using the RAG architecture, returning both
    the synthesized answer and the grounding context sources.
    """
    try:
        docs = retrieve_passages(request)
        return parse_answer("".join(stream_answer(request, docs)), docs)
    except HTTPException:
        raise
    except Exception as e:
        print(f"CRITICAL ERROR: {str(e)}") 
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/chat/stream")
def stream_chat_with_document(request: ChatRequest):
    """
    Same as /chat, but sends the answer as server-sent events while it is generated:
    {"delta": text} for each piece, then {"sources": [...], "follow_ups": [...]}, then [DONE].
    A failure part-way through is sent as {"error": message}.
    """
    try:
        docs = retrieve_passages(request)
    except HTTPException:
        raise
    except Exception as e:
        print(f"CRITICAL ERROR: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))

    def event(payload: dict) -> str:
        return f"data: {json.dumps(payload)}\n\n"

    def events() -> Iterator[str]:
        raw_answer, sent = "", 0
        try:
            for piece in stream_answer(request, docs):
                raw_answer += piece
                marker_at = raw_answer.find(FOLLOW_UPS_MARKER)
                # Hold back the tail, which could be the start of the follow-ups marker
                end = marker_at if marker_at >= 0 else len(raw_answer) - len(FOLLOW_UPS_MARKER)
                if end > sent:
                    yield event({"delta": raw_answer[sent:end]})
                    sent = end
            remaining = raw_answer.partition(FOLLOW_UPS_MARKER)[0][sent:]
            if remaining:
                yield event({"delta": remaining})
            result = parse_answer(raw_answer, docs)
            yield event({"sources": result["sources"], "follow_ups": result["follow_ups"]})
            yield "data: [DONE]\n\n"
        except Exception as e:
            print(f"CRITICAL ERROR: {str(e)}")
            yield event({"error": "The answer could not be completed."})

    return StreamingResponse(
        events(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}
    )

@app.delete("/session/{session_id}")
def delete_session(session_id: str = Path(pattern=SESSION_ID_PATTERN)):
    """Deletes everything stored for a session."""
    try:
        get_vectorstore(session_id).delete(delete_all=True)
    except NotFoundException:
        raise HTTPException(status_code=404, detail="Session not found.")
    except Exception as e:
        print(f"CRITICAL ERROR: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))
    return {"message": "Session namespace successfully flushed.", "session_id": session_id}
    
@app.get("/wakeup")
async def wake_up():
    """Lightweight endpoint to wake up the Render free tier container."""
    return {"status": "awake"}
