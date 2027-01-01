import itertools
import json
import os
import re
import time
import uuid
from bisect import bisect_right
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from typing import Iterator, Literal

from fastapi import BackgroundTasks, Depends, FastAPI, UploadFile, File, HTTPException, Form, Path, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pinecone import Pinecone
from pinecone.exceptions import NotFoundException
from pydantic import BaseModel, Field
from pypdf import PdfReader
from pypdf.errors import FileNotDecryptedError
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
# Characters. Gemini's free plan embeds 30,000 tokens a minute, and this is about 25,000, leaving some for questions
MAX_TEXT_LENGTH = 85_000
# Only accept ids the frontend generates, so an empty id can never reach the shared default namespace
SESSION_ID_PATTERN = r"^session-[A-Za-z0-9-]+$"
# With its creation time. The sample's id (session-sample) has none, so nobody can replace or delete the sample
UPLOAD_ID_PATTERN = r"^session-\d{13}-[A-Za-z0-9-]+$"
# Older sessions are deleted at the next upload. A session's id starts with its creation time
SESSION_LIFETIME_HOURS = 24
# Passages retrieved for a specific question, and for one about the document as a whole
QUESTION_PASSAGES = 8
WHOLE_DOCUMENT_PASSAGES = 100
FOLLOW_UPS_MARKER = "---FOLLOW_UPS---"
# Where a sentence starts: after a full stop, unless it ends a short capitalized word such as "Dr." or "No.",
# and at a bullet or numbered clause
SENTENCE_START = re.compile(
    r"""(?<!\b[A-Z])(?<!\b[A-Z][a-z])(?<!\b[A-Z][a-z]{2})(?<!\.[a-z])
        [.!?…।؟]["'”’)\]]*\s+ (?=["'“‘(\[•●–—-]*[^\W\d_a-z] | \d+(?:\.\d+)*[.)]?\s+[^\W\d_a-z])
      | [。！？][”’）」』]*
      | \n (?=\s*(?: [•●▪◦‣*–—-]\s | \d+(?:\.\d+)*[.)]?\s+[^\W\d_] | \(?[a-z0-9]{1,3}\)\s ))""",
    re.VERBOSE
)
# A citation of tagged sentences, such as [2c] or [1a, 3b]. The model sometimes leaves the letters out, or writes a range.
# At most three digits, so years aren't taken for one
CITATION = re.compile(r"\[((?:source\s+)?\d{1,3}[a-z]*(?:\s*[,;–-]\s*(?:source\s+)?\d{1,3}[a-z]*)*)\]", re.IGNORECASE)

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

class HourlyLimit:
    """
    A dependency that refuses a visitor's requests past a number per hour.
    The counts are kept in memory, so they start again when the server restarts.
    """
    def __init__(self, limit: int, name: str):
        self.limit, self.name = limit, name
        self.hour, self.counts = None, Counter()

    async def __call__(self, request: Request):
        hour = int(time.time() // 3600)
        if hour != self.hour:
            self.hour, self.counts = hour, Counter()
        # Every request comes from Render's proxy, which passes on the visitor's address
        address = request.headers.get("cf-connecting-ip") or request.headers.get("x-forwarded-for", "").split(",")[0]
        visitor = address or request.client.host
        self.counts[visitor] += 1
        if self.counts[visitor] > self.limit:
            raise HTTPException(status_code=429, detail=f"You’ve reached the limit of {self.limit} {self.name} an hour. Try again later.")

# Nobody can use up the free Gemini quota alone
upload_limit = HourlyLimit(10, "PDFs")
question_limit = HourlyLimit(60, "questions")

def to_http_error(error: Exception) -> HTTPException:
    """Turns a failure into the response for it."""
    if isinstance(error, HTTPException):
        return error
    print(f"CRITICAL ERROR: {error}")
    if "RESOURCE_EXHAUSTED" in str(error):
        return HTTPException(status_code=429, detail="The free AI quota this app runs on is used up for now. Wait a minute, then try again.")
    return HTTPException(status_code=500, detail="Something went wrong on the server. Try again.")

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
            reader = PdfReader(file)
            return [page.extract_text() or "" for page in reader.pages]
    except FileNotDecryptedError:
        raise HTTPException(
            status_code=400,
            detail="This PDF needs a password, so it can't be read. Save a copy without the password and try that."
        )
    except Exception as e:
        print(f"WARNING: Could not read a PDF: {e!r}")
        raise HTTPException(status_code=400, detail="This PDF can't be read. The file may be damaged.")
    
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
        page = bisect_right(page_starts, start)
        end_page = bisect_right(page_starts, start + len(chunk.page_content) - 1)
        chunk.metadata["page"], chunk.metadata["end_page"] = page, end_page
        # Where the following pages start in the chunk. As text, because Pinecone stores no lists of numbers
        chunk.metadata["page_breaks"] = [str(page_start - start) for page_start in page_starts[page:end_page]]
    return chunks

def label_sentences(text: str, shortest: int = 20, longest: int = 600) -> dict[str, str]:
    """
    Splits a passage into sentences, list items, table rows and headings, so an answer can cite exactly
    the ones it is based on.

    Args:
        text (str): The text of the passage.
        shortest (int): Anything shorter is joined to what follows, unless it is a line of its own.
        longest (int): Anything longer is split every three lines.

    Returns:
        dict[str, str]: Each part of the text, unchanged, by its label: a to z, then aa, bb, and so on.
    """
    lines = text.splitlines(keepends=True)
    full_line = sorted(map(len, lines))[len(lines) * 4 // 5]
    starts = {match.end() for match in SENTENCE_START.finditer(text)}
    position = 0
    for line, following in zip(lines, lines[1:]):
        position += len(line)
        # The text wasn't wrapped here, so this is a heading, a table row, or the end of a paragraph
        if len(line) < full_line * 0.7 and not following.lstrip()[:1].islower():
            starts.add(position)

    parts, start = [], 0
    for end in [*sorted(starts - {len(text)}), len(text)]:
        part = text[start:end]
        if len(part.strip()) < shortest and end < len(text) and not re.search(r"[^\W\d_]{3}.*\n$", part):
            continue
        part_lines = part.splitlines(keepends=True)
        step = 3 if len(part) > longest else len(part_lines)
        parts += ["".join(part_lines[i:i + step]) for i in range(0, len(part_lines), step)]
        start = end
    return {chr(ord("a") + i % 26) * (i // 26 + 1): part for i, part in enumerate(parts)}

def format_docs(docs) -> str:
    """Formats passages for the prompt, one sentence per line, each with the tag to cite it by."""
    passages, seen = [], set()
    for number, doc in enumerate(docs, start=1):
        lines = []
        for label, sentence in label_sentences(doc.page_content).items():
            sentence = " ".join(sentence.split())
            # Neighbouring passages overlap. Leaving out repeats keeps the model from citing both
            if sentence not in seen:
                lines.append(f"[{number}{label}] {sentence}")
                seen.add(sentence)
        passages.append("\n".join(lines))
    return "\n\n".join(passages)

@lru_cache
def get_index():
    """Connects to the Pinecone index. That takes over a second, so the connection is kept."""
    return Pinecone(api_key=PINECONE_API_KEY).Index(PINECONE_INDEX_NAME, pool_threads=4)

def get_vectorstore(session_id: str) -> PineconeVectorStore:
    """Opens the Pinecone namespace that belongs to a session."""
    return PineconeVectorStore(
        index=get_index(),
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

def get_pages(doc) -> dict:
    """The first and last page of a passage. Sessions from before pages were recorded have none."""
    # Pinecone returns numbers as floats
    return {key: int(doc.metadata[key]) if key in doc.metadata else None for key in ("page", "end_page")}

def retrieve_passages(request: ChatRequest) -> tuple[list, dict]:
    """
    Finds the passages needed to answer a question, scoped to the session's namespace.

    Returns:
        tuple[list, dict]: The passages, and how they were found.
    """
    start = time.monotonic()
    vectorstore = get_vectorstore(request.session_id)
    query, whole_document = request.question, request.whole_document
    if not whole_document:
        # Most questions aren't rewritten, so the question is looked up as it is in the meantime
        with ThreadPoolExecutor() as pool:
            lookup = pool.submit(vectorstore.similarity_search_with_score, request.question, k=QUESTION_PASSAGES)
            query, whole_document = plan_search(request.question, request.history)
    if whole_document:
        matches = vectorstore.similarity_search_with_score(query, k=WHOLE_DOCUMENT_PASSAGES)
        # Reading order, not relevance order, so the model sees the document as written
        matches.sort(key=lambda match: match[0].metadata.get("start_index", 0))
    elif query == request.question:
        matches = lookup.result()
    else:
        matches = vectorstore.similarity_search_with_score(query, k=QUESTION_PASSAGES)
    if not matches:
        raise HTTPException(status_code=404, detail="No document found for this session. Upload the PDF again.")
    return [doc for doc, _ in matches], {
        "query": query,
        "whole_document": whole_document,
        "passages": [
            {"id": number, **get_pages(doc), "score": round(float(score), 2)}
            for number, (doc, score) in enumerate(matches, start=1)
        ],
        "seconds": round(time.monotonic() - start, 1)
    }

def stream_answer(request: ChatRequest, docs: list) -> Iterator[str]:
    """Generates the raw model answer, including the follow-up questions block, piece by piece."""
    template = """Use the following passages from a document to answer the question. 
        If they don't contain the answer, just say that the document doesn't seem to mention it. 
        Keep the answer concise, informative, and professional.
        If you are asked for a summary, give the main points themselves with their key figures, not a list of the topics.
        
        Every line of the passages starts with its tag, like [1a] or [2c]. Cite your facts immediately after key statements, using the tags of the lines that state them, like [2c] or [1a, 2c]. Cite only lines that contain the fact itself.
        
        At the very end of your response, provide exactly two concise follow-up questions that the user might want to explore next. The passages answer them, but your answer and the conversation so far don't. Format them strictly like this:
        ---FOLLOW_UPS---
        - [First follow-up question]
        - [Second follow-up question]
        
        Passages:
        {context}
        
        Conversation so far (its citations do not match the tags above):
        {history}
        
        Question: {question}
        
        Answer:"""
    chain = PromptTemplate.from_template(template) | llm | StrOutputParser()
    yield from chain.stream({
        "context": format_docs(docs),
        "history": format_history(request.history),
        "question": request.question
    })

def introduce_document(docs: list) -> dict:
    """
    Says what a document is, with its main facts and three questions worth asking. It has the form
    of an answer, so every fact comes with the sentences that state it.
    """
    prompt = PromptTemplate.from_template(
        """Below is a document. Every line starts with its tag, like [1a] or [2c].

{document}

---

Introduce this document to someone who has just opened it. Reply in the language of the document, in exactly this form:

<what the document is and whom or what it is about, in one sentence of at most 20 words> [tag]

- **<label>:** <fact> [tag]
- **<label>:** <fact> [tag]
- **<label>:** <fact> [tag]
- **<label>:** <fact> [tag]
- **<label>:** <fact> [tag]
---FOLLOW_UPS---
- <question>
- <question>
- <question>

The sentence doesn't start with "This document".

The five facts are the most useful ones of the whole document: what its readers look up first, such as the main amounts, dates, deadlines, limits or results. Prefer facts with figures. Each is about a different topic. A label has one to three words. A fact has at most 12 words, is not a full sentence, has no full stop, and copies numbers, names and dates exactly. After it come the tags of the lines that state it. Give fewer facts if the document doesn't have five.

The three questions are what a reader would want to know next. The document answers them, they are specific to it, and they are about other topics than the facts. Each has at most 10 words. Do not ask for a summary."""
    )
    chain = prompt | llm | StrOutputParser()
    return parse_answer(chain.invoke({"document": format_docs(docs)}), docs)

def delete_old_sessions() -> None:
    """Deletes sessions past their lifetime, such as those of tabs that were closed."""
    try:
        index = get_index()
        oldest = (time.time() - SESSION_LIFETIME_HOURS * 3600) * 1000
        for namespace in index.describe_index_stats().namespaces:
            created = re.match(r"^session-(\d{13})-", namespace)
            if created and int(created[1]) < oldest:
                index.delete(delete_all=True, namespace=namespace)
    except Exception as e:
        print(f"WARNING: Could not delete old sessions: {e}")

def make_source(number: int, doc, labels: set[str]) -> dict:
    """Describes a passage and the sentences an answer cites from it, which are none if it cites the whole passage."""
    page, end_page = get_pages(doc).values()
    page_breaks = [int(position) for position in doc.metadata.get("page_breaks", [])]

    content, sentences, pages, position = "", {}, set(), 0
    for label, part in label_sentences(doc.page_content).items():
        # Without the line breaks that only wrapped the text on the page
        text = " ".join(part.split())
        content += text + ("\n" if part.endswith("\n") else " ")
        if label in labels:
            sentences[label] = text
            pages.add((page or 0) + bisect_right(page_breaks, position))
        position += len(part)
    return {
        "id": number,
        "content": content.strip(),
        "sentences": sentences,
        "page": page,
        "end_page": end_page,
        "pages": sorted(pages) if page and sentences else [],
        "metadata": doc.metadata
    }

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

    labels = {}  # The labels cited from each passage, by the passage's number
    for group in CITATION.findall(answer):
        for number, label in re.findall(r"(\d+)([a-z]*)", group.lower()):
            labels.setdefault(int(number), set()).add(label)

    return {
        "answer": answer.strip(),
        "sources": [make_source(idx, doc, labels[idx]) for idx, doc in enumerate(docs, start=1) if idx in labels],
        "follow_ups": follow_ups[:3]
    }

# The endpoints below are plain functions, not async: they make blocking calls, and FastAPI
# runs plain functions in worker threads so one slow request doesn't hold up the others.

@app.post("/upload", dependencies=[Depends(upload_limit)])
def upload_file(
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    session_id: str = Form(..., pattern=UPLOAD_ID_PATTERN)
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
        
        if sum(map(len, pages)) > MAX_TEXT_LENGTH:
            raise HTTPException(
                status_code=413,
                detail="This PDF has too much text for the free AI quota this app runs on. Try one of up to about 30 pages."
            )
        
        print(f"INFO: Created {len(document_chunks)} total chunks. Generating vectors...")
        
        # Written while the vectors are being stored, so it adds little to the wait
        pool = ThreadPoolExecutor(max_workers=1)
        introduction = pool.submit(introduce_document, document_chunks)
        pool.shutdown(wait=False)

        # Ingest into Pinecone under the unique session namespace
        get_vectorstore(session_id).add_documents(document_chunks)
        print("INFO: Vectors successfully uploaded to Pinecone!")
        
    except Exception as e:
        raise to_http_error(e)
    finally:
        # Clean up temporary uploaded file to prevent server storage bloat
        if os.path.exists(filepath):
            try:
                os.remove(filepath)
            except Exception as cleanup_err:
                print(f"WARNING: Could not remove temporary file {filepath}: {cleanup_err}")
    
    try:
        introduced = introduction.result(timeout=10)
        overview, questions = {"text": introduced["answer"], "sources": introduced["sources"]}, introduced["follow_ups"]
    except Exception as e:
        # The document is ready without them, so the frontend falls back to general questions
        print(f"WARNING: Could not introduce the document: {e!r}")
        overview, questions = None, []

    background_tasks.add_task(delete_old_sessions)
    return {
        "message": "File successfully uploaded and processed.",
        "filename": file.filename,
        "total_chunks": len(document_chunks),
        "overview": overview,
        "questions": questions
    }
    
@app.post("/chat", dependencies=[Depends(question_limit)])
def chat_with_document(request: ChatRequest):
    """
    Endpoint to handle user questions. Retrieves relevant context from Pinecone 
    and generates an AI response using the RAG architecture, returning both
    the synthesized answer and the grounding context sources.
    """
    try:
        docs, search = retrieve_passages(request)
        return {**parse_answer("".join(stream_answer(request, docs)), docs), "search": search}
    except Exception as e:
        raise to_http_error(e)

@app.post("/chat/stream", dependencies=[Depends(question_limit)])
def stream_chat_with_document(request: ChatRequest):
    """
    Same as /chat, but sends the answer as server-sent events while it is generated:
    {"delta": text} for each piece, then {"sources": [...], "follow_ups": [...], "search": {...}}, then [DONE].
    A failure part-way through is sent as {"error": message}.
    """
    try:
        docs, search = retrieve_passages(request)
        pieces = stream_answer(request, docs)
        first_piece = next(pieces, "")  # If Gemini refuses, it does so here, while the response can still say so
    except Exception as e:
        raise to_http_error(e)

    def event(payload: dict) -> str:
        return f"data: {json.dumps(payload)}\n\n"

    def events() -> Iterator[str]:
        raw_answer, sent = "", 0
        try:
            for piece in itertools.chain([first_piece], pieces):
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
            yield event({"sources": result["sources"], "follow_ups": result["follow_ups"], "search": search})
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
def delete_session(session_id: str = Path(pattern=UPLOAD_ID_PATTERN)):
    """Deletes everything stored for a session."""
    try:
        get_vectorstore(session_id).delete(delete_all=True)
    except NotFoundException:
        raise HTTPException(status_code=404, detail="Session not found.")
    except Exception as e:
        raise to_http_error(e)
    return {"message": "Session namespace successfully flushed.", "session_id": session_id}
    
@app.get("/wakeup")
async def wake_up(background_tasks: BackgroundTasks):
    """Lightweight endpoint to wake up the Render free tier container, and have the connection to Pinecone ready."""
    background_tasks.add_task(get_index)
    return {"status": "awake"}
