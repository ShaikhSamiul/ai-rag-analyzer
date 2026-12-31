# Frontend — AI Document Analyzer UI

The frontend client for the **AI Document Analyzer** is a React 19 Single Page Application (SPA) built with Vite. It provides an interface for uploading PDFs, managing server cold starts, and conversing with an AI powered by RAG.

---

## 1. Component Architecture & State Hierarchy

The component tree is structured as follows:

```mermaid
graph TD
    App[App.jsx<br/>Current session]
    App --> ServerStatusBanner[ServerStatusBanner.jsx<br/>Cold Start Monitor]
    App --> FileUpload[FileUpload.jsx<br/>Drag & Drop PDF Ingestion]
    App --> ChatInterface[ChatInterface.jsx<br/>Conversation]
    ChatInterface --> Answer[Answer.jsx<br/>Markdown & citations]
    ChatInterface --> PassagesPanel[PassagesPanel.jsx<br/>Pages & passages]
    ChatInterface --> QuestionEditor[QuestionEditor.jsx<br/>Edit the last question]
    PassagesPanel --> PdfPages[PdfPages.jsx<br/>PDF with the sentences marked]
```

### Component Breakdown
* **`App.jsx`:** Holds the current PDF (`{ sessionId, name, questions }`) and shows either the upload screen or the chat. Restores both after a reload, and deletes the session when the user changes PDF.
* **`ServerStatusBanner.jsx`:** Pings `GET /wakeup` on page load and shows a notice if the backend takes longer than 3 seconds.
* **`FileUpload.jsx`:** Drag-and-drop or file picker. Checks type and size (5 MB), then sends the file to `POST /upload` straight away. Can be cancelled. Also offers the sample PDF.
* **`ChatInterface.jsx`:** Message list, question box, and export, clear and change actions. Streams answers from `POST /chat/stream`, or shows the saved ones for the sample's suggested questions.
* **`Answer.jsx`:** Renders an answer's markdown and turns a citation such as `[2c]` into a button that opens the PDF at the cited sentence.
* **`QuestionEditor.jsx`:** Turns the last question into a box, so it can be corrected and asked again.
* **`PassagesPanel.jsx`:** Where an answer comes from: the PDF's pages, or the text of each passage. A column on wide screens, a sheet on small ones.
* **`PdfPages.jsx`:** Draws the pages near the visible area with PDF.js and marks the cited sentences. Loaded on demand, because the viewer is large. `vite.config.js` copies the fonts and decoders it needs to `/pdfjs/`.
* **`lib/`:** Backend calls, citation parsing, passage marking, the sample PDF, reload storage, markdown export, and motion helpers.

Keyboard: `/` or `Ctrl+K` focuses the question box, `Ctrl+B` shows or hides the PDF, and `Escape` returns from a passage to its citation.

---

## 2. Environment Variables

The frontend relies on Vite environment variables prefixed with `VITE_`:

| Variable | Description | Example |
| :--- | :--- | :--- |
| `VITE_API_BASE_URL` | Base URL of the FastAPI backend service | `https://ai-rag-analyzer-backend.onrender.com` (Prod)<br/>`http://127.0.0.1:8000` (Dev) |

> **Note:** For local development, create a `.env.local` file in this directory to override `VITE_API_BASE_URL` without altering production configuration.

---

## 3. Development Scripts

Run the following commands from the `frontend/` directory:

| Command | Action |
| :--- | :--- |
| `npm install` | Installs all package dependencies from `package.json` |
| `npm run dev` | Launches the local Vite development server with HMR at `http://localhost:5173` |
| `npm run build` | Compiles the production-ready bundle into the `dist/` directory |
| `npm run preview` | Locally serves the compiled production build from `dist/` |
| `npm test` | Runs the unit tests in `src/lib/` |
| `npm run lint` | Runs ESLint to check for code quality and React hook rules |

---

## 4. Styling Architecture

All styles are in `App.css`. Colours are tokens at the top of the file, with dark values under `prefers-color-scheme: dark`. Highlighter yellow (`--mark`) is the only accent, kept for citations and the text they point to. The font, Instrument Sans, is served from `src/assets/`.

### Motion
* Durations and the single easing curve are tokens (`--ease`, `--quick`, `--move`) in `App.css`.
* Screen changes use the browser's View Transitions through `withTransition` in `lib/motion.js`. Browsers without it switch instantly.
* `useSmoothText` evens out streamed text, and `useFollowScroll` keeps the latest text in view until the reader scrolls up.
* With "reduce motion" turned on in the system settings, everything changes instantly.
