# Frontend — AI Document Analyzer UI

The frontend client for the **AI Document Analyzer** is a React 19 Single Page Application (SPA) built with Vite. It provides an interface for uploading PDFs, managing server cold starts, and conversing with an AI powered by RAG.

---

## 1. Component Architecture & State Hierarchy

The component tree is structured as follows:

```mermaid
graph TD
    App[App.jsx<br/>Current session]
    App --> ServerStatusBanner[ServerStatusBanner.jsx<br/>Cold Start Monitor]
    App --> FileUpload[FileUpload.jsx<br/>Start screen]
    App --> ChatInterface[ChatInterface.jsx<br/>Conversation]
    FileUpload --> SheetPage[SheetPage.jsx<br/>One page with an answer marked]
    ChatInterface --> Answer[Answer.jsx<br/>Markdown]
    ChatInterface --> QuestionEditor[QuestionEditor.jsx<br/>Edit the last question]
    ChatInterface --> ExportDialog[ExportDialog.jsx<br/>PDF with highlights, or text]
    ChatInterface --> PassagesPanel[PassagesPanel.jsx<br/>Pages & passages]
    Answer --> Citation[Citation.jsx<br/>Number with a preview]
    PassagesPanel --> PdfPages[PdfPages.jsx<br/>PDF with the sentences marked]
    PdfPages --> SelectionMenu[SelectionMenu.jsx<br/>Ask about selected text]
    PdfPages --> PdfPage[PdfPage.jsx<br/>Draws a page and its marks]
    PdfPages --> ReadingLines[ReadingLines.jsx<br/>Highlighter over every line]
    SheetPage --> PdfPage
    SheetPage --> ReadingLines
```

### Component Breakdown
* **`App.jsx`:** Holds the current PDF (`{ sessionId, name, overview, questions, messages }`) and shows either the start screen or the chat. Restores both after a reload, and deletes the session when the user changes PDF.
* **`ServerStatusBanner.jsx`:** Pings `GET /wakeup` on page load and shows a notice if the backend takes longer than 3 seconds.
* **`FileUpload.jsx`:** Start screen. Offers three questions about the sample PDF, and a file picker with drag-and-drop for an own one. Checks type and size (5 MB), then sends the file to `POST /upload` straight away. Can be cancelled.
* **`SheetPage.jsx`:** The page on the start screen. Shows the answer to the question that is pointed at, or the first page of an own PDF while the server reads it.
* **`ReadingLines.jsx`:** A highlighter running over every line of a page, while the PDF is read or searched.
* **`ChatInterface.jsx`:** The overview, the message list, the question box, and export, clear and change actions. Streams answers from `POST /chat/stream`, or shows the saved ones for the sample's suggested questions.
* **`Answer.jsx`:** Renders an answer's markdown and underlines figures that aren't in the passages it cites.
* **`Citation.jsx`:** Turns a citation such as `[2c]` into a button that opens the PDF at the cited sentence, and shows that sentence while it is pointed at.
* **`QuestionEditor.jsx`:** Turns the last question into a box, so it can be corrected and asked again.
* **`ExportDialog.jsx`:** Saves a copy of the PDF with the cited sentences highlighted, or the chat as Markdown.
* **`PassagesPanel.jsx`:** Where an answer comes from: the PDF's pages, or the text of each passage and how it was found. A column on wide screens, a sheet on small ones.
* **`PdfPages.jsx` and `PdfPage.jsx`:** Draw the pages near the visible area with PDF.js and mark the cited sentences. Loaded on demand, because the viewer is large. `vite.config.js` copies the fonts and decoders it needs to `/pdfjs/`.
* **`SelectionMenu.jsx`:** Offers to explain the text that is selected on a page, or to ask about it.
* **`lib/`:** Backend calls, citation parsing, passage marking, the figure check, the sample PDF, reload storage, both exports, text selection, and motion helpers.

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
* Movement shows what the app is doing. The highlighter runs over the page in view while the PDF is searched, the words of an answer fade in as they arrive, and a citation draws the highlight over its sentence.
* When the app opens, the start screen marks the answers to its three questions in turn. Pointing at a question stops that.
* Durations and the single easing curve are tokens (`--ease`, `--quick`, `--move`) in `App.css`.
* Screen changes use the browser's View Transitions through `withTransition` in `lib/motion.js`. The page on the start screen moves into the viewer, and a clicked question becomes the heading. Browsers without View Transitions switch instantly.
* The selectable text of a PDF page is added after a View Transition has ended (`transitionEnded`). PDF.js measures text in the page the first time, and doing that during a transition crashes Safari.
* The background of the passage tabs moves with CSS anchor positioning, and the search details unfold with `interpolate-size`. Other browsers show both without movement.
* `useSmoothText` evens out streamed text, and `useFollowScroll` keeps the latest text in view until the reader scrolls up.
* With "reduce motion" turned on in the system settings, everything changes instantly.
