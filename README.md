# Document Analyzer

Ask questions about a PDF, and see the exact sentences behind each answer highlighted on the page.

**[Open the app](https://ai-rag-analyzer.vercel.app)**. It comes with a sample PDF, so you can try it without one of your own.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/screenshot.webp">
  <img src="docs/demo.webp" width="1000" alt="The start screen shows a page of a staff handbook. Pointing at a question marks its answer on the page. Clicking “Can I fly to a meeting?” opens the chat, with the answer next to the marked page. In the next answer, pointing at a citation shows the sentence behind it, and clicking it marks that sentence on the page.">
</picture>

## What it does

- **Answers you can check.** Statements come with numbered citations. Point at a number to read the sentence behind it, or click it to see that sentence marked on the page.
- **An overview of every PDF.** A chat opens with what the document is and its main facts, with citations too.
- **A check of the figures.** The app looks for the numbers and dates of an answer in the passages it cites, and underlines any that aren’t there. This is ordinary code, not another question to the AI.
- **Questions about a part of the page.** Select some text to have it explained, or to ask about it.
- **Summaries of the whole document.** “Summarize this” reads all of the PDF. Other questions use the eight passages that match best.
- **Follow-up questions.** “Explain the second point” works, because the earlier messages count too.
- **It says when it doesn’t know.** If something isn’t in the PDF, the answer tells you so.
- **Something to keep.** Export a copy of the PDF with the cited sentences highlighted and your questions and answers as comments, or the chat as Markdown. The chat also survives a reload.

It works on phones and in dark mode, and has keyboard shortcuts.

## How it works

The app uses retrieval-augmented generation (RAG): it finds the relevant parts of the PDF first, and the model answers from those.

1. **Reading.** The server extracts the text, splits it into overlapping passages of up to 2,000 characters, and stores an embedding of each one in Pinecone. Meanwhile, Gemini writes the overview. Every upload gets a namespace of its own, so a question only searches the PDF it is about.
2. **Finding.** Gemini rewrites the question so it makes sense without the rest of the chat. Pinecone then returns the passages closest to it. Most questions don’t need rewriting, so the original is looked up in the meantime.
3. **Answering.** Every sentence in those passages gets a tag, such as `[2c]`. Gemini cites the tags of the sentences it uses, and the answer is streamed while it is being written.
4. **Highlighting.** The browser draws the PDF with PDF.js, finds the cited sentences in the text of the page, and marks them. The server and the browser don’t extract text in quite the same way, so the search ignores differences in spacing and joined letters.
5. **Checking.** When the answer is complete, the browser compares its figures with the cited passages, however they are written: 1,200 and 1.200 are the same number, and so are 62 and sixty-two. The Passages view also shows what was searched for, how close each passage was, and how long it took.

[ARCHITECTURE.md](./ARCHITECTURE.md) has diagrams and the reasons behind these choices.

## Good to know

- **The server sleeps.** It runs on a free plan and can take a minute to wake up. The page tells you when that happens. The sample works right away, because the answers to its suggested questions are saved with the page.
- **There are limits.** A PDF can have up to 5 MB and about 30 pages, and each visitor can add 10 PDFs and ask 60 questions an hour. That keeps the app within its free AI quota. Scanned pages can’t be read.
- **Your PDF is deleted.** The server deletes the file once its text is stored, and the text when you change to another PDF. If you just close the tab, the text is deleted the next time someone adds a PDF, once it is a day old. Gemini and Pinecone process the text. On Gemini’s free plan, Google may use it to improve its products, and people may read it, so don’t upload anything private.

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
