# Project Improvement Roadmap & Backlog

This document serves as the tactical engineering backlog for the **AI-Powered RAG Document Analyzer**. It classifies known architectural limitations, technical debt, and prioritized milestones to guide future development and agent-driven enhancements.

---

## 1. Codebase Audit & Gap Analysis

An inspection of the current implementation reveals the following priority areas for improvement:

| Category | Current State | Risk / Limitation | Recommended Action |
| :--- | :--- | :--- | :--- |
| **PDF Library** | PyPDF2 | Deprecated, no longer maintained | Move to `pypdf`. |
| **Error Details** | 500 responses include the raw exception text | Can expose internals to API callers | Log the detail and return a general message. |
| **Rate Limiting** | None | Anyone can use up the Gemini quota | Add per-IP limits. |

---

## 2. Prioritized Roadmap Phases

* **Done:** configurable CORS, upload validation and cleanup, session deletion, cited passages, streaming, the PDF beside the chat, whole-document questions, chats that survive a reload, follow-up questions, markdown rendering, and tests.
* **Next:** the `pypdf` move, general error messages, and rate limiting.
* **Later:** several PDFs in one chat, scanned PDFs, containers, and a deep health check.

---

## 3. Phase Breakdown & Implementation Specs

### Production hardening
* **Containerization:**
  * Create `backend/Dockerfile` using `python:3.11-slim` with a non-root user.
  * Create `docker-compose.yml` to spin up local backend + frontend with a single command.
* **Rate Limiting & Monitoring:**
  * Add `slowapi` rate limiting to protect Google Gemini API quotas (e.g., 20 requests per minute per IP).
  * Add health check endpoint `GET /health` reporting memory usage and dependency connectivity.

