# API Specification & Endpoint Documentation

This document describes the REST API contract for the **AI-Powered RAG Document Analyzer** backend service.

---

## 1. Base URLs & Environment

| Environment | Base URL | Notes |
| :--- | :--- | :--- |
| **Production** | `https://ai-rag-analyzer-backend.onrender.com` | Hosted on Render Free Tier (subject to 30-60s cold start) |
| **Local Development** | `http://127.0.0.1:8000` | Default FastAPI ASGI server via Uvicorn |

---

## 2. Global Request & Response Formats

* All JSON request bodies must include `Content-Type: application/json`.
* File uploads require `multipart/form-data`.
* Standardized error response body format:
  ```json
  {
    "detail": "Descriptive error message explaining the failure condition."
  }
  ```

---

## 3. Endpoints (Current Implementation)

### 3.1 Document Ingestion
Uploads a PDF, extracts text content, splits it into semantic chunks, generates vector embeddings, and stores them in Pinecone under the given session namespace.

* **Method:** `POST`
* **Path:** `/upload`
* **Content-Type:** `multipart/form-data`

#### Request Parameters
| Name | Type | In | Required | Description |
| :--- | :--- | :--- | :--- | :--- |
| `file` | `binary` | Form-Data | Yes | Digital text PDF document (max 5 MB and 85,000 characters of text, which is about 30 pages). |
| `session_id` | `string` | Form-Data | Yes | Unique client-generated session identifier for Pinecone namespace isolation. Must match `^session-\d{13}-[A-Za-z0-9-]+$`, where the 13 digits are the creation time in milliseconds. |

#### Responses

* **`200 OK` — Processing Successful**
  ```json
  {
    "message": "File successfully uploaded and processed.",
    "filename": "sample_document.pdf",
    "total_chunks": 14,
    "overview": {
      "text": "A lease for a flat [1a]\n\n- **Ends:** 31 March 2031 [1b]",
      "sources": [{ "id": 1, "content": "...", "sentences": { "a": "...", "b": "..." }, "pages": [1] }]
    },
    "questions": ["Who pays for repairs?", "Are pets allowed?", "When is the deposit returned?"]
  }
  ```
  * `overview` says what the document is, with up to five of its main facts. Its `text` and `sources` have the same form as an answer and its sources in [`/chat`](#32-conversational-retrieval-chat). It is `null` if it couldn't be written.
  * `questions` holds up to three questions suggested for this document. It is empty if they couldn't be written.

* **`400 Bad Request` — Not a PDF, or one that can't be read: a scan, a damaged file, or one that needs a password**
  ```json
  {
    "detail": "Invalid file type. Only PDFs are allowed."
  }
  ```

* **`413 Content Too Large` — Over 5 MB, or too much text for the free Gemini quota**

* **`422 Unprocessable Entity` — Missing field or invalid `session_id`**

* **`429 Too Many Requests` — More than 10 PDFs an hour from one visitor, or the Gemini quota is used up**

* **`500 Internal Server Error` — Indexing Failure**
  ```json
  {
    "detail": "Something went wrong on the server. Try again."
  }
  ```
  The cause is only in the server's log.

#### Example Usage

**cURL:**
```bash
curl -X POST "http://127.0.0.1:8000/upload" \
  -F "file=@/path/to/contract.pdf" \
  -F "session_id=session-1730000000000-abc123"
```

**JavaScript (Fetch):**
```javascript
const formData = new FormData();
formData.append("file", fileInput.files[0]);
formData.append("session_id", "session-1730000000000-abc123");

const response = await fetch("http://127.0.0.1:8000/upload", {
  method: "POST",
  body: formData,
});
const result = await response.json();
```

---

### 3.2 Conversational Retrieval (Chat)
Retrieves the 8 most relevant text chunks from the session's vector namespace (up to 100 for questions about the whole document), constructs an augmented prompt, and queries Google Gemini for a grounded answer.

* **Method:** `POST`
* **Path:** `/chat`
* **Content-Type:** `application/json`

#### Request Body Schema
```json
{
  "question": "string (non-empty query string)",
  "session_id": "string (the session namespace where vectors reside)",
  "history": [{ "role": "user | ai", "content": "string" }],
  "whole_document": false
}
```

* `history` (optional, max 20): earlier messages, oldest first. Lets follow-ups like "explain the second point" work.
* `whole_document` (optional): always read the whole document. If left out, the backend decides from the question, so a typed "summarize this" is covered too.

#### Responses

* **`200 OK` — Answer Generated**
  ```json
  {
    "answer": "The agreement terminates on December 31, 2026 [2c].",
    "sources": [
      {
        "id": 2,
        "content": "Full text of the cited passage",
        "sentences": { "c": "This agreement ends on December 31, 2026." },
        "page": 1,
        "end_page": 2,
        "pages": [2],
        "metadata": { "start_index": 1800, "page": 1, "end_page": 2, "page_breaks": ["640"] }
      }
    ],
    "follow_ups": ["Can the agreement be renewed?", "What notice is required?"],
    "search": {
      "query": "When does the agreement end?",
      "whole_document": false,
      "passages": [{ "id": 1, "page": 1, "end_page": 1, "score": 0.71 }, { "id": 2, "page": 1, "end_page": 2, "score": 0.69 }],
      "seconds": 0.9
    }
  }
  ```
  In a citation such as `[2c]` or `[1a, 2c]`, the number is a passage and the letters are sentences in it. `sources` holds only the passages the answer cites:

  * `id` is the passage's number.
  * `sentences` has the text of the cited sentences by their letters. It is empty if the answer cites the whole passage, as in `[2]`.
  * `pages` are the pages with the cited sentences, counted from 1. `page` and `end_page` are the ones the whole passage starts and ends on.

  `search` tells how the passages were found: the question that was looked up, which may be rewritten, whether the whole document was read, every passage that was found with its similarity to the question (`score`), and the time it took.

* **`404 Not Found` — No document stored for this session**

* **`429 Too Many Requests` — More than 60 questions an hour from one visitor, or the Gemini quota is used up**

* **`422 Unprocessable Entity` — Missing or Invalid Payload**
  ```json
  {
    "detail": [
      {
        "loc": ["body", "question"],
        "msg": "field required",
        "type": "value_error.missing"
      }
    ]
  }
  ```

* **`500 Internal Server Error` — Pinecone/LLM Failure**, with the same general message as above

#### Example Usage

**cURL:**
```bash
curl -X POST "http://127.0.0.1:8000/chat" \
  -H "Content-Type: application/json" \
  -d '{"question": "What is the primary topic of this document?", "session_id": "session-1730000000000-abc123"}'
```

**JavaScript (Fetch):**
```javascript
const response = await fetch("http://127.0.0.1:8000/chat", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    question: "What is the primary topic of this document?",
    session_id: "session-1730000000000-abc123"
  })
});
const { answer } = await response.json();
```

---

### 3.3 Streaming Chat
Same request body and errors as `POST /chat`, but the answer is sent while it is generated. The frontend uses this endpoint.

* **Method:** `POST`
* **Path:** `/chat/stream`
* **Response `200 OK`:** `text/event-stream`
  ```text
  data: {"delta": "The agreement terminates "}

  data: {"delta": "on December 31, 2026 [2c]."}

  data: {"sources": [{"id": 2, "content": "...", "sentences": {"c": "..."}, "pages": [2], "metadata": {}}], "follow_ups": ["..."], "search": {"query": "...", "whole_document": false, "passages": [], "seconds": 0.9}}

  data: [DONE]
  ```
  If generation fails part-way, the stream ends with `data: {"error": "..."}` instead. A stream that ends without `[DONE]` is incomplete.

---

### 3.4 Session Teardown
Deletes all vectors stored for a session. Called when the user changes PDF. Sessions older than 24 hours are also deleted after the next upload. The `session_id` must match the same pattern as for uploads, so the permanent `session-sample` can't be deleted.

* **Method:** `DELETE`
* **Path:** `/session/{session_id}`
* **Responses:** `200 OK`, `404 Not Found` if nothing is stored for the session
  ```json
  {
    "message": "Session namespace successfully flushed.",
    "session_id": "session-1730000000000-abc123"
  }
  ```

---

### 3.5 Backend Keepalive / Cold-Start Probe
Lightweight, resource-free health probe used by frontend polling to initiate spin-up of idle cloud containers.

* **Method:** `GET`
* **Path:** `/wakeup`

#### Responses

* **`200 OK` — Container Active**
  ```json
  {
    "status": "awake"
  }
  ```

---

## 4. Planned Endpoints (Roadmap Specifications)

The following endpoints are specified for future phases of the project:

### 4.1 Deep Health Check (`GET /health`)
Evaluates operational readiness of all downstream dependencies (Pinecone index connectivity, Gemini API reachability).
* **Method:** `GET`
* **Path:** `/health`
* **Response `200 OK`:**
  ```json
  {
    "status": "healthy",
    "pinecone": "connected",
    "gemini": "connected",
    "version": "1.0.0"
  }
  ```

