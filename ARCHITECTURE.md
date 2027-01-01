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
        Parser[pypdf Text Extraction]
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
    participant Ext as pypdf Reader
    participant Split as Text Splitter
    participant Embed as Gemini Embeddings API
    participant Pine as Pinecone Vector Store

    User->>UI: Choose or drop a PDF
    UI->>UI: Client validation (Size <= 5MB, MIME type)
    UI->>UI: Generate session_id (e.g., session-1730000000000-xyz)
    UI->>API: POST /upload (file: Binary, session_id: String)
    API->>API: Check the visitor's hourly limit, the size and the PDF header
    API->>FS: Save under a generated name in temp_uploads/
    API->>Ext: extract_pages_from_pdf(filepath)
    Ext-->>API: Text of each page
    API->>Split: RecursiveCharacterTextSplitter(chunk_size=2000, overlap=200)
    Split-->>API: List of Document chunks with their page numbers
    API->>API: Refuse documents over 85,000 characters
    Note over API: Gemini writes an overview and three questions while the chunks are stored
    API->>Embed: Embed document chunk text batches
    Embed-->>API: Vector arrays (3072 dimensions)
    API->>Pine: PineconeVectorStore.add_documents (namespace=session_id)
    Pine-->>API: Indexing confirmed
    API->>FS: Clean up temp file (os.remove)
    API-->>UI: 200 OK { message, filename, total_chunks, overview, questions }
    API->>Pine: Delete sessions older than 24 hours (in the background)
    UI->>User: Open the conversation
```

### Ingestion Details & Parameter Choices
* **Chunk Size (`2000` chars):** Balances conversational semantic granularity with context preservation for Gemini's large attention window.
* **Chunk Overlap (`200` chars):** Prevents information fragmentation across boundaries, ensuring sentence continuity.
* **Embedding Model:** `models/gemini-embedding-001` generates 3072-dimensional dense vector embeddings.
* **Document Limit (`85000` chars, about 30 pages):** Gemini's free plan embeds 30,000 tokens a minute, so a longer document could never be stored in one go.
* **Storage Target:** Pinecone index (`PINECONE_INDEX_NAME`), partitioned by `namespace=session_id` (3072-dim, Cosine metric).
* **Overview:** `introduce_document` sends the whole text to Gemini in one call, which returns a sentence about the document, up to five main facts, and three questions worth asking. It has the form of an answer, with the same sentence tags, so its citations work like all others. It runs while the chunks are stored, so it adds little to the wait. If it fails, the chat opens without it.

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
        par
            API->>LLM: Rewrite as a standalone question, or recognise it as about the whole document
        and
            API->>Pine: similarity_search_with_score(the question as asked, k=8)
        end
    end
    opt Question rewritten, or about the whole document
        API->>Pine: similarity_search_with_score(k=8, or 100 for the whole document)
    end
    Pine-->>API: Matching Document chunks and their similarity
    API->>API: Split the chunks into sentences and tag each one ([1a], [1b], [2a], ...)
    API->>LLM: PromptTemplate(Tagged sentences + History + Question)
    loop While generating
        LLM-->>API: Text
        API-->>UI: {"delta": "..."}
    end
    API-->>UI: {"sources": [cited passages with their cited sentences], "follow_ups": [...], "search": {...}} then [DONE]
    UI->>UI: Look for the answer's figures in the cited passages
    UI->>User: Show the answer beside the PDF page it cites, with the cited sentences highlighted
```

### Citing exact sentences
1. `label_sentences` splits a chunk into sentences, list items, table rows and headings when a question is asked, so nothing extra is stored.
2. `format_docs` writes one per line, each with its tag. Neighbouring chunks overlap, and a sentence that appeared before is left out so the model can't cite it twice.
3. The model cites tags, such as `[2c]`. `parse_answer` returns the text and pages of those sentences. The interface shows only the passage number.
4. The browser looks for the sentences in the text of the page (`passageMarks.js`) and draws the highlighter over them. All sentences that an answer cites are marked, and those of the citation that was opened stand out. If it can't find them, it marks the whole passage.
5. The same positions are used to export the PDF (`highlightPdf.js`). The browser adds the highlights to a copy of the file as normal PDF annotations, with the questions and answers as their comments.

### Checking the figures
A model can copy a number wrongly or work one out itself, and a reader wouldn't notice. When an answer is complete, `checkFigures.js` looks for each of its numbers and dates in the passages it cites, in the question, and in what was cited before. It is a plain comparison in the browser without AI:

* Numbers match however they are written: 1,200 and 1.200, 62 and sixty-two, 800 million and $800M.
* A number with a unit must have the same unit, so two months doesn't match two weeks. Dates are compared as a whole.
* Figures that aren't found are underlined, with a note to check them. In the overview, a fact with such a figure is left out.

It can't tell whether a figure that is found was used for the right thing. That is what the highlighted sentences are for.

### Showing how an answer was found
`retrieve_passages` also returns how it searched: the question it looked up, the pages and similarity of every passage it found, and the time that took. The Passages view shows this under "How this answer was found", with the result of the figure check.

### Prompt Engineering Template
See `stream_answer` in `backend/main.py`. The prompt asks for answers based only on the passages, a citation such as `[2c]` after each statement, and two follow-up questions after a `---FOLLOW_UPS---` marker, which the backend strips before sending text to the client. The follow-ups are questions that the passages answer and the chat hasn't.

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
   `"The server is starting up, which can take about a minute. The sample PDF works right away."`  
   The second sentence is only on the start screen.
5. Upon response receipt (or error), the banner is automatically dismissed.

### The sample PDF
Visitors can open a made-up staff handbook instead of uploading a PDF, even while the server is starting:
* The PDF is served with the frontend, and its overview and the model's answers to ten questions are saved in `frontend/src/lib/sample.json`. They need no server, and "Ask it live" asks the same question again.
* The start screen offers three of these questions, and marks the answer to each on a page of the PDF. A picture of the page (`sample-page.webp`) is shown until the PDF viewer has loaded.
* Other questions go to the server. Its text is stored for good in the namespace `session-sample`. Uploads and deletions only accept ids with a creation time, so nobody can change it.
* `backend/make_sample.py` stores the text and writes the answers.

---

## 6. Architectural Tradeoffs & Constraints

1. **Sessions without accounts:**
   * *Current:* A session belongs to one tab and survives a reload. The browser keeps the PDF and the chat; the server keeps only vectors.
   * *Tradeoff:* No user management or database, but a page can't tell a reload from a closed tab, so a closed tab's vectors stay for up to a day, or longer if nobody uploads.
2. **Conversation memory:**
   * *Current:* The browser sends the last 6 messages with each question. Before retrieval, a model call rewrites follow-ups as standalone questions and recognises whole-document ones.
   * *Tradeoff:* The server stays stateless, at the cost of one extra model call per question (about 0.8 seconds). The original question is looked up in the meantime, because most aren't rewritten.
3. **Whole-document questions:**
   * *Current:* Questions about the whole document (such as "summarize this") read all of its chunks in document order. Others use the 8 best matches.
   * *Tradeoff:* This works because documents are limited to 85,000 characters. At most 100 chunks are read, so a much higher limit needs a higher `WHOLE_DOCUMENT_PASSAGES` too.
4. **Marking sentences on the page:**
   * *Current:* The browser draws its own copy of the PDF with PDF.js and finds the cited sentences by comparing text without spaces, so the server never stores the file.
   * *Tradeoff:* PDFs have no sentences, only lines, so they are told apart by punctuation and line lengths. In formulas and unusual layouts a mark can start or end a few words off.
5. **Usage limits:**
   * *Current:* Each visitor can add 10 PDFs and ask 60 questions an hour, so nobody can use up the free Gemini quota alone. The counts are kept in memory.
   * *Tradeoff:* They start again when the server restarts, and people who share an internet connection share a limit.
