# Local Development & Setup Guide

This guide provides instructions for setting up, developing, testing, and troubleshooting the **AI-Powered RAG Document Analyzer** locally.

---

## 1. Prerequisites

Ensure the following runtimes and credentials are ready on your machine:
* **Python:** 3.11 or higher (`python --version`)
* **Node.js:** 22 or higher with npm (`node --version`, `npm --version`)
* **Pinecone Account:** An active Pinecone account with a serverless index created:
  * **Dimensions:** `3072` (must match `models/gemini-embedding-001`)
  * **Metric:** `cosine`
* **Google Gemini API Key:** An active key from [Google AI Studio](https://aistudio.google.com/).

---

## 2. Backend Setup

### 2.1 Virtual Environment & Dependencies
Navigate to the `backend/` directory:

```bash
cd backend
```

Create and activate a virtual environment:

**Windows (PowerShell):**
```powershell
python -m venv venv
.\venv\Scripts\Activate.ps1
```

**macOS / Linux:**
```bash
python3 -m venv venv
source venv/bin/activate
```

Install Python dependencies:
```bash
pip install -r requirements.txt
```

### 2.2 Configure Environment Variables
Create a `.env` file in the `backend/` directory (refer to `.env.example`):

```env
PINECONE_API_KEY=your_pinecone_api_key_here
PINECONE_INDEX_NAME=rag-analyzer
GOOGLE_API_KEY=your_gemini_api_key_here
GEMINI_MODEL=gemini-3.5-flash-lite
# Optional: Allowed CORS origins (comma-separated)
CORS_ORIGINS=https://ai-rag-analyzer.vercel.app,http://localhost:5173,http://127.0.0.1:5173
```

### 2.3 Run the Development Server
Start the FastAPI server with live reloading:

```powershell
# If your virtual environment is active:
uvicorn main:app --reload --host 127.0.0.1 --port 8000

# OR direct invocation via venv Python (avoids PowerShell script execution restrictions):
.\venv\Scripts\python.exe -m uvicorn main:app --reload --host 127.0.0.1 --port 8000
```

Verify the server is running:
* **Interactive API Docs (Swagger UI):** Open [http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs) in your browser.
* **Keepalive endpoint:** Open [http://127.0.0.1:8000/wakeup](http://127.0.0.1:8000/wakeup).

---

## 3. Frontend Setup

### 3.1 Install Node Dependencies
Open a second terminal window and navigate to the `frontend/` directory:

```bash
cd frontend
npm install
```

### 3.2 Configure Environment Variables
In the `frontend/` directory, configure your `.env` or create `.env.local` to point to your local backend server:

```env
# For local development with local backend:
VITE_API_BASE_URL=http://127.0.0.1:8000

# For local development targeting the deployed Render backend:
# VITE_API_BASE_URL=https://ai-rag-analyzer-backend.onrender.com
```

### 3.3 Start the Vite Dev Server
```bash
npm run dev
```

The frontend will be available at [http://localhost:5173](http://localhost:5173).

---

## 4. Full-Stack End-to-End Testing

1. Open [http://localhost:5173](http://localhost:5173) in your browser.
2. Confirm no "server is starting" notice stays on screen once the backend is up.
3. Drag & drop a digital PDF (under 5MB). It uploads straight away:
   * Observe backend console logs: `INFO: Created N total chunks. Generating vectors...`
   * Confirm vectors are successfully upserted to Pinecone under the generated session namespace.
   * The chat opens with an overview of the document, and its citations are marked on the pages.
4. In the chat interface, enter a query about the document content.
5. Click a citation number and check the answer against the sentences highlighted on the PDF's page.
6. Select some text on a page and choose "Explain".
7. Export the PDF with highlights, and open it in another PDF reader.
8. Reload the tab. The chat and the PDF should still be there.

> **Note:** Each upload also deletes every session in the Pinecone index that is more than 24 hours old, including from a local backend that shares the production index.

### Automated tests
```powershell
cd backend
pip install -r requirements-dev.txt
pytest

cd ..\frontend
npm test
npm run lint
```
The backend tests stub Gemini and Pinecone, so they need no API keys and use no quota. GitHub runs all of this and the build on every push (`.github/workflows/tests.yml`).

### The sample PDF
The sample's suggested questions are answered from `frontend/src/lib/sample.json`. Your own questions about it need its text in your Pinecone index, so run this once:

```powershell
cd backend
python make_sample.py
```

It also asks Gemini the suggested questions again and saves the answers, which takes about two minutes on the free plan. Read them before you commit them. Run it again after changing the sample, the prompts or the models. The sample's source is `docs/sample-handbook.html`, which says how to print it.

The start screen shows page 4 with its answers marked. If that page changes, replace the picture of it, `frontend/src/assets/sample-page.webp` (800 pixels wide, with the first answer marked), and check `EXAMPLE_PAGE` and `EXAMPLES` in `frontend/src/lib/sample.js`. `npm test` fails if an answer isn't on that page.

---

## 5. Troubleshooting & Common Issues

### Issue 1: CORS Error in Browser Console
* **Symptom:** `Access to fetch at 'http://127.0.0.1:8000/upload' has been blocked by CORS policy: No 'Access-Control-Allow-Origin' header is present on the requested resource.`
* **Cause:** The backend's `CORSMiddleware` in `backend/main.py` is configured with `allow_origins=["https://ai-rag-analyzer.vercel.app"]` and does not include your local origin (`http://localhost:5173` or `http://127.0.0.1:5173`).
* **Fix:** `backend/main.py` now reads `CORS_ORIGINS` from `.env`, defaulting to both production and local origins. Ensure `CORS_ORIGINS` includes your local port.

### Issue 2: Pinecone Vector Dimension Mismatch
* **Symptom:** `PineconeApiException: Vector dimension 3072 does not match index dimension 1536.`
* **Cause:** The Pinecone index was created with a dimension count different from the embedding model's output.
* **Fix:** Ensure the Pinecone index is created with:
  * **Dimension:** `3072` (matching `models/gemini-embedding-001`)
  * **Metric:** `cosine`

### Issue 3: Empty Text or Poor Extraction on Scanned PDFs
* **Symptom:** The upload is refused with `No text found in this PDF`, or answers miss parts of the document.
* **Cause:** pypdf extracts text characters from the PDF document object stream. If the PDF consists of scanned raster images (e.g. photocopied pages), pypdf returns empty strings because it does not perform OCR (Optical Character Recognition).
* **Fix:** Upload digital text PDFs, or run the file through an OCR tool first.

### Issue 4: Rate Limit Exceeded (Google AI Studio 429)
* **Symptom:** The app says `The free AI quota this app runs on is used up for now`, and the backend logs `429 RESOURCE_EXHAUSTED`.
* **Cause:** In December 2026, Gemini's free plan allowed 15 model calls and 30,000 embedded tokens a minute. A question takes two calls, and a 30-page document nearly all of the tokens. A local backend shares the quota with the live site if both use the same Google project.
* **Fix:** Wait a minute. With a paid plan, raise `MAX_TEXT_LENGTH` in `backend/main.py` to accept longer documents.
