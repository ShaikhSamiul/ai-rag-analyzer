# Backend — FastAPI RAG Service

The backend service for the **AI-Powered RAG Document Analyzer** is built with FastAPI, LangChain, Pinecone, and Google Gemini AI. It orchestrates document parsing, semantic text chunking, dense vector embeddings, vector indexing, and grounded LLM synthesis.

---

## 1. Core Responsibilities

1. **Document Ingestion (`POST /upload`):** Accepts PDF uploads, extracts each page's text using pypdf, segments content using `RecursiveCharacterTextSplitter`, generates vector embeddings via `gemini-embedding-001`, and uploads them to Pinecone partitioned by `session_id`. Also writes an overview with the document's main facts and three questions worth asking, and deletes sessions older than 24 hours.
2. **Contextual Retrieval & Synthesis (`POST /chat/stream`, or `POST /chat` for a single JSON response):** Works out whether the question needs the whole document, performs similarity search against the session namespace in Pinecone, splits the retrieved passages into tagged sentences, and prompts Google's Gemini LLM to synthesize a grounded answer that cites them. Also returns how the passages were found.
3. **Session Teardown (`DELETE /session/{session_id}`):** Deletes a session's vectors.
4. **Container Keepalive (`GET /wakeup`):** Provides a minimal endpoint to wake up serverless/free-tier hosting instances (such as Render) during client load.
5. **Usage Limits:** Each visitor can add 10 PDFs and ask 60 questions an hour, and a PDF can have about 30 pages of text, so the app stays within Gemini's free quota.
6. **Sample PDF (`python make_sample.py`):** Stores the sample in Pinecone for good and saves its overview and the model's answers to its suggested questions for the frontend.

---

## 2. Dependencies & Ecosystem

Key dependencies defined in `requirements.txt`:

* **`fastapi` & `uvicorn`:** Asynchronous web framework and ASGI production server.
* **`python-multipart`:** Required for handling file uploads (`UploadFile` and `File`).
* **`pypdf`:** PDF extraction library for parsing page text streams.
* **`langchain`:** RAG pipeline orchestration framework.
* **`langchain-google-genai`:** Official LangChain integration with Google Generative AI (Gemini Embeddings & Chat models).
* **`langchain-pinecone`:** Integration for querying and updating Pinecone vector indexes.
* **`langchain-text-splitters`:** Semantic text chunking utilities.
* **`python-dotenv` & `pydantic`:** Environment variable parsing and request schema validation.

---

## 3. Environment Variables

Configure the following variables in `backend/.env` (refer to `.env.example`):

```env
PINECONE_API_KEY=your_pinecone_api_key
PINECONE_INDEX_NAME=rag-analyzer
GOOGLE_API_KEY=your_gemini_api_key
# Optional: Comma-delimited list of permitted CORS origins
CORS_ORIGINS=https://ai-rag-analyzer.vercel.app,http://localhost:5173,http://127.0.0.1:5173
```

---

## 4. Local Development

### 4.1 Activate Virtual Environment & Install
```powershell
cd backend
# Activate virtual environment (PowerShell)
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

### 4.2 Run Server
```powershell
# If virtual environment is activated:
uvicorn main:app --reload --host 127.0.0.1 --port 8000

# OR direct invocation without activation (recommended on Windows):
.\venv\Scripts\python.exe -m uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

### 4.3 Run Tests
```powershell
pip install -r requirements-dev.txt
pytest
```

### 4.4 Interactive API Documentation
* **Swagger UI:** [http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs)
* **ReDoc:** [http://127.0.0.1:8000/redoc](http://127.0.0.1:8000/redoc)

---

## 5. Architecture & Enhancement References

* Full pipeline diagrams and data flows: see [ARCHITECTURE.md](../ARCHITECTURE.md)
* Complete endpoint contract schemas: see [API_SPECIFICATION.md](../API_SPECIFICATION.md)
* Backlog of planned features and model upgrades: see [ROADMAP.md](../ROADMAP.md)

