# Document Analyzer

Ask questions about a PDF, and see the exact sentences behind each answer highlighted on the page.

**[Open the app](https://ai-rag-analyzer.vercel.app)**. It comes with a sample PDF, so you can try it without one of your own.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/screenshot.webp">
  <img src="docs/demo.webp" width="1200" height="750" alt="A chat about a staff handbook. The question “What happens if I get ill on holiday?” gets an answer, and the sentences behind it are highlighted on the PDF’s page next to it. Clicking a citation leaves only its own sentence highlighted.">
</picture>

## What it does

- **Answers you can check.** Statements come with citations. Click one, and the PDF opens at the sentences it is based on.
- **Summaries of the whole document.** “Summarize this” reads all of the PDF. Other questions use the eight passages that match best.
- **Follow-up questions.** “Explain the second point” works, because the earlier messages count too.
- **It says when it doesn’t know.** If something isn’t in the PDF, the answer tells you so.
- **A chat you can keep.** It survives a reload, and you can export it as Markdown.

It works on phones and in dark mode, and has keyboard shortcuts.

## How it works

The app uses retrieval-augmented generation (RAG): it finds the relevant parts of the PDF first, and the model answers from those.

1. **Reading.** The server extracts the text, splits it into overlapping passages of up to 2,000 characters, and stores an embedding of each one in Pinecone. Every upload gets a namespace of its own, so a question only searches the PDF it is about.
2. **Finding.** Gemini rewrites the question so it makes sense without the rest of the chat. Pinecone then returns the passages closest to it.
3. **Answering.** Every sentence in those passages gets a tag, such as `[2c]`. Gemini cites the tags of the sentences it uses, and the answer is streamed while it is being written.
4. **Highlighting.** The browser draws the PDF with PDF.js, finds the cited sentences in the text of the page, and marks them. The server and the browser don’t extract text in quite the same way, so the search ignores differences in spacing and joined letters.

[ARCHITECTURE.md](./ARCHITECTURE.md) has diagrams and the reasons behind these choices.

## Good to know

- **The server sleeps.** It runs on a free plan and can take a minute to wake up. The page tells you when that happens. The sample works right away, because the answers to its suggested questions are saved with the page.
- **There are limits.** A PDF can have up to 5 MB and about 30 pages, and each visitor can add 10 PDFs and ask 60 questions an hour. That keeps the app within its free AI quota. Scanned pages can’t be read.
- **Your PDF is deleted.** The server deletes the file once its text is stored, and the text when you change to another PDF. If you just close the tab, the text is deleted the next time someone adds a PDF, once it is a day old. Google’s Gemini and Pinecone process the text, so don’t use confidential documents.

## Built with

- **Frontend:** React 19, Vite, PDF.js, on Vercel
- **Backend:** Python, FastAPI, LangChain, on Render
- **AI and search:** Google Gemini for answers and embeddings, Pinecone as the vector database

## Run it yourself

You need Python 3.11 or later, Node.js 22 or later, and free API keys for [Google Gemini](https://aistudio.google.com/) and [Pinecone](https://www.pinecone.io/). Create a Pinecone index with 3072 dimensions and the cosine metric.

Copy `backend/.env.example` to `backend/.env` and add your keys. Then start the backend:

```bash
cd backend
python -m venv venv
source venv/bin/activate    # Windows: .\venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn main:app --reload
```

Create `frontend/.env.local` with this line, so that the frontend finds your backend:

```env
VITE_API_BASE_URL=http://127.0.0.1:8000
```

In a second terminal, start the frontend and open http://localhost:5173:

```bash
cd frontend
npm install
npm run dev
```

[DEVELOPMENT.md](./DEVELOPMENT.md) covers the settings, the sample PDF, and common problems. The API is described in [API_SPECIFICATION.md](./API_SPECIFICATION.md).

## Tests

[![Tests](https://github.com/ShaikhSamiul/ai-rag-analyzer/actions/workflows/tests.yml/badge.svg)](https://github.com/ShaikhSamiul/ai-rag-analyzer/actions/workflows/tests.yml)

GitHub runs the backend tests, the frontend tests, the linter and the build on every push. The tests use stand-ins for Gemini and Pinecone, so they need no keys.
