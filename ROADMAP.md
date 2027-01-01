# Project Improvement Roadmap & Backlog

This document serves as the tactical engineering backlog for the **AI-Powered RAG Document Analyzer**. It classifies known architectural limitations, technical debt, and prioritized milestones to guide future development and agent-driven enhancements.

---

## 1. Codebase Audit & Gap Analysis

An inspection of the current implementation reveals the following priority areas for improvement:

| Category | Current State | Risk / Limitation | Recommended Action |
| :--- | :--- | :--- | :--- |
| **Scanned PDFs** | Refused, because they contain pictures of text | Common for signed contracts and old documents | Read them with OCR, or with Gemini's document input. |
| **One PDF per chat** | A session holds a single document | Two versions of a contract can't be compared | Keep a document name with each passage, and cite it. |

---

## 2. Prioritized Roadmap Phases

* **Done:** configurable CORS, upload validation and cleanup, session deletion, cited passages, streaming, the PDF beside the chat, whole-document questions, chats that survive a reload, follow-up questions, markdown rendering, citations of exact sentences, a sample PDF, usage limits, tests on every push, the move to `pypdf`, general error messages, an overview of each PDF, a check of the figures in answers, questions about selected text, a PDF export with highlights, and details on how an answer was found.
* **Next:** several PDFs in one chat, and scanned PDFs.
* **Later:** containers, and a deep health check.

---

## 3. Phase Breakdown & Implementation Specs

### Production hardening
* **Containerization:**
  * Create `backend/Dockerfile` using `python:3.11-slim` with a non-root user.
  * Create `docker-compose.yml` to spin up local backend + frontend with a single command.
* **Monitoring:**
  * Add health check endpoint `GET /health` reporting memory usage and dependency connectivity.

