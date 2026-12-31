# System Architecture & Technical Design

This document details the architectural design, component interactions, data ingestion pipelines, and retrieval mechanisms of the **AI-Powered RAG Document Analyzer**.

---

## 1. High-Level Architecture

The system is designed as a decoupled, microservice-style full-stack application leveraging modern cloud platforms and managed AI APIs:

```mermaid
graph TD
    User([User Browser]) -->|HTTPS / UI| Frontend[React 19 + Vite SPA<br/>Hosted on Vercel]
    Frontend -->|POST /upload<br/>POST /chat/stream<br/>DELETE /session<br/>GET /wakeup| Backend[FastAPI ASGI Backend<br/>Hosted on Render]
    
    subgraph "FastAPI Server (Python 3.11+)"
        Router[API Endpoints]
        Parser[PyPDF2 Text Extraction]
        Splitter[RecursiveCharacterTextSplitter<br/>chunk_size: 2000, overlap: 200]
        LCEL[LangChain Expression Language<br/>RAG Chain]
    end

    Backend --> Router
    Router --> Parser --> Splitter
    
    subgraph "External AI & Vector Cloud"
        EmbeddingsAPI[Google Generative AI<br/>gemini-embedding-001]
        PineconeDB[(Pinecone Vector DB<br/>Serverless 3072-dim)]
        LLM[Google Gemini LLM<br/>gemini-3.5-flash-lite]
    end

    Splitter -->|Raw Chunks| EmbeddingsAPI
    EmbeddingsAPI -->|3072-dim Vectors| PineconeDB
    
    Router --> LCEL
    LCEL -->|Top-k Similarity Search| PineconeDB
    PineconeDB -->|Relevant Context| LCEL
    LCEL -->|Prompt + Context| LLM
    LLM -->|Synthesized Answer| LCEL
    LCEL -->|Event stream| Frontend
```

---

## 2. Ingestion & Vectorization Flow

When a user selects and submits a PDF, the document travels through the ingestion pipeline:

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant UI as React Frontend
    participant API as FastAPI (/upload)
    participant FS as Temp Storage (temp_uploads/)
    participant Ext as PyPDF2 Reader
    participant Split as Text Splitter
    participant Embed as Gemini Embeddings API
    participant Pine as Pinecone Vector Store

    User->>UI: Choose or drop a PDF
    UI->>UI: Client validation (Size <= 5MB, MIME type)
    UI->>UI: Generate session_id (e.g., session-173000-xyz)
    UI->>API: POST /upload (file: Binary, session_id: String)
    API->>API: Check size and PDF header
    API->>FS: Save under a generated name in temp_uploads/
    API->>Ext: extract_pages_from_pdf(filepath)
    Ext-->>API: Text of each page
    API->>Split: RecursiveCharacterTextSplitter(chunk_size=2000, overlap=200)
    Split-->>API: List of Document chunks with their page numbers
    Note over API: Gemini suggests three questions while the chunks are stored
    API->>Embed: Embed document chunk text batches
    Embed-->>API: Vector arrays (3072 dimensions)
    API->>Pine: PineconeVectorStore.from_documents(namespace=session_id)
    Pine-->>API: Indexing confirmed
    API->>FS: Clean up temp file (os.remove)
    API-->>UI: 200 OK { message, filename, total_chunks, questions }
    API->>Pine: Delete sessions older than 24 hours (in the background)
    UI->>User: Open the conversation
```

### Ingestion Details & Parameter Choices
* **Chunk Size (`2000` chars):** Balances conversational semantic granularity with context preservation for Gemini's large attention window.
* **Chunk Overlap (`200` chars):** Prevents information fragmentation across boundaries, ensuring sentence continuity.
* **Embedding Model:** `models/gemini-embedding-001` generates 3072-dimensional dense vector embeddings.
* **Storage Target:** Pinecone index (`PINECONE_INDEX_NAME`), partitioned by `namespace=session_id` (3072-dim, Cosine metric).

---

## 3. Query & Retrieval (RAG) Flow

Once processed, queries are executed via a LangChain Expression Language (LCEL) chain:

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant UI as ChatInterface (React)
    participant API as FastAPI (/chat)
    participant Pine as Pinecone Vector Store
    participant LLM as Google Gemini LLM (gemini-3.5-flash-lite)

    User->>UI: Types question & hits Send
    UI->>UI: Optimistic UI update (render user message bubble)
    UI->>API: POST /chat/stream { question, session_id, history, whole_document }
    opt whole_document not set
        API->>LLM: Rewrite as a standalone question, or recognise it as about the whole document
    end
    API->>Pine: similarity_search(k=8, or 100 for whole-document questions)
    Pine-->>API: Matching Document chunks
    API->>LLM: PromptTemplate(Context + History + Question)
    loop While generating
        LLM-->>API: Text
        API-->>UI: {"delta": "..."}
    end
    API-->>UI: {"sources": [cited passages], "follow_ups": [...]} then [DONE]
    UI->>User: Show the answer beside the PDF page it cites, with the passage highlighted
```

### Prompt Engineering Template
See `stream_answer` in `backend/main.py`. The prompt asks for answers based only on the context, `[1]`-style citations, and two follow-up questions after a `---FOLLOW_UPS---` marker, which the backend strips before sending text to the client.

---

## 4. Multi-Tenant Data Isolation Strategy

Data isolation is a core security requirement for public document analyzer platforms.

| Layer | Implementation | Isolation Guarantee |
| :--- | :--- | :--- |
| **Client Session** | Generated randomly upon document selection (`session-${Date.now()}-${crypto.randomUUID()}`) | Unique to the browser tab/session instance |
| **Vector Storage** | Pinecone `namespace=session_id` | Queries executed against namespace $N$ are physically isolated from namespace $M$; cross-contamination is impossible. |
| **Ephemeral File** | Uploaded to `temp_uploads/{uuid}.pdf` | Automatically deleted in a `finally` block immediately after vectorization. |
| **Session end** | `DELETE /session/{session_id}` | Vectors are removed when the user changes PDF. Sessions left behind, such as by closing the tab, are deleted after the first upload once they are 24 hours old. |
| **Browser copy** | PDF in the Cache API, chat in `sessionStorage` | Lets a reload carry on. The chat goes when the tab closes. The PDF is removed on changing PDF, or the next time the app is opened after a day. |

---

## 5. Cold-Start Management (Render Free Tier)

Render's free compute tier enters a dormant state after 15 minutes of inbound inactivity. Spin-up latency typically ranges between 30 and 60 seconds.

### Client-Side Wake-up Protocol:
1. `ServerStatusBanner.jsx` triggers a lightweight fetch to `GET /wakeup` on component mount.
2. A 3-second delay timer is scheduled concurrently.
3. If the backend responds within 3 seconds, the banner never displays.
4. If the request exceeds 3 seconds, a notice renders:  
   `"The server is starting up. This can take about a minute."`
5. Upon response receipt (or error), the banner is automatically dismissed.

---

## 6. Architectural Tradeoffs & Constraints

1. **Sessions without accounts:**
   * *Current:* A session belongs to one tab and survives a reload. The browser keeps the PDF and the chat; the server keeps only vectors.
   * *Tradeoff:* No user management or database, but a page can't tell a reload from a closed tab, so a closed tab's vectors stay for up to a day, or longer if nobody uploads.
2. **Conversation memory:**
   * *Current:* The browser sends the last 6 messages with each question. Before retrieval, a model call rewrites follow-ups as standalone questions and recognises whole-document ones.
   * *Tradeoff:* The server stays stateless, at the cost of one extra model call per question (about 0.8 seconds).
3. **Whole-document questions:**
   * *Current:* Questions about the whole document (such as "summarize this") read up to 100 chunks, about 200,000 characters, in document order. Others use the 8 best matches.
   * *Tradeoff:* Documents over 100 chunks are not covered in full.
4. **Marking passages on the page:**
   * *Current:* The browser draws its own copy of the PDF with PDF.js and finds the passage by comparing text without spaces, so the server never stores the file.
   * *Tradeoff:* The whole passage (up to 2,000 characters) is marked, not the exact sentence.
