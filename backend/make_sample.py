"""
Prepares the sample PDF, which visitors can try without uploading one. Run it again after changing the
sample, the prompts or the models:

    python make_sample.py

It stores the sample in Pinecone under a permanent session, and saves the model's introduction and its answers
to a few questions for the frontend, which shows them without waiting for the server.
"""
import json
import time
from pathlib import Path

from pinecone.exceptions import NotFoundException

import main

SESSION_ID = "session-sample"  # Same as SAMPLE_ID in frontend/src/lib/sample.js
FRONTEND = Path(__file__).resolve().parent.parent / "frontend"
SUMMARY_QUESTION = "Summarize this document"  # Same as in frontend/src/components/ChatInterface.jsx
# The first four are offered at the start, and the last two after an answer. The start screen offers the three about
# travel. The handbook doesn't mention a company car
QUESTIONS = [
    "What happens if I get ill on holiday?",
    "Can I work from another country?",
    "How long is my notice period after three years?",
    "Is there a company car?",
    "What can I spend on a hotel in Paris?",
    "Can I fly to a meeting?",
    "Can I take a taxi from the airport?",
    "How many holidays do I get, and do they expire?",
    "Can I bring my dog to work?",
]

def store_sample(chunks: list) -> None:
    """Replaces the sample's text in Pinecone, and waits until it can be searched."""
    store = main.get_vectorstore(SESSION_ID)
    try:
        store.delete(delete_all=True)
    except NotFoundException:
        pass  # The first run
    store.add_documents(chunks)
    while len(store.similarity_search("handbook", k=len(chunks) + 1)) != len(chunks):
        time.sleep(1)

def keep(result: dict) -> dict:
    """Leaves only what the frontend shows of an answer."""
    sources = [{key: value for key, value in source.items() if key != "metadata"} for source in result["sources"]]
    return {"text": result["answer"], "sources": sources, **({"search": result["search"]} if "search" in result else {})}

def answer(question: str) -> dict:
    """Asks a question the way the API does."""
    request = main.ChatRequest(question=question, session_id=SESSION_ID, whole_document=question == SUMMARY_QUESTION)
    docs, search = main.retrieve_passages(request)
    return keep({**main.parse_answer("".join(main.stream_answer(request, docs)), docs), "search": search})

if __name__ == "__main__":
    chunks = main.chunk_pages(main.extract_pages_from_pdf(FRONTEND / "public" / "sample.pdf"))
    store_sample(chunks)
    overview = keep(main.introduce_document(chunks))
    print(overview["text"])
    answers = {}
    for question in [SUMMARY_QUESTION, *QUESTIONS]:
        answers[question] = answer(question)
        print(f"\n{question}\n{answers[question]['text']}")
        time.sleep(8)  # A question takes two calls, and the free plan allows 15 a minute
    path = FRONTEND / "src" / "lib" / "sample.json"
    sample = {"overview": overview, "answers": answers}
    path.write_text(json.dumps(sample, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
