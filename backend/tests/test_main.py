import json
import os
import threading
import time
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from langchain_core.documents import Document
from langchain_core.language_models import FakeListChatModel
from pinecone.exceptions import NotFoundException

import main

DELETE_OLD_SESSIONS = main.delete_old_sessions  # The fixture below turns it off for the other tests
SESSION = "session-1-abc"
ANSWER = "Rent is 1,200 euros [2].\n---FOLLOW_UPS---\n- What if rent is late?\n- Who pays for repairs"
QUESTION = "What is the rent?"
DOCS = [
    Document(page_content="Second part. " + "x" * 400, metadata={"start_index": 100}),
    Document(page_content="First part.", metadata={"start_index": 0}),
]


def use_llm(monkeypatch, *responses):
    """Replaces Gemini. A question takes two replies: how to search for it, then the answer."""
    monkeypatch.setattr(main, "llm", FakeListChatModel(responses=list(responses)))


class FakeStore:
    """Stands in for one Pinecone namespace and records how it was used."""
    docs = DOCS
    searches = []
    deleted = []

    def __init__(self, namespace, **kwargs):
        self.namespace = namespace

    def similarity_search(self, query, k):
        self.searches.append((self.namespace, query, k))
        return list(self.docs)

    def delete(self, delete_all):
        if self.namespace == "session-missing":
            raise NotFoundException(status=404, reason="Not Found")
        self.deleted.append(self.namespace)

    @classmethod
    def from_documents(cls, docs, embeddings, index_name, namespace):
        cls.docs = docs


@pytest.fixture(autouse=True)
def store(monkeypatch, tmp_path):
    monkeypatch.setattr(FakeStore, "docs", DOCS)
    monkeypatch.setattr(FakeStore, "searches", [])
    monkeypatch.setattr(FakeStore, "deleted", [])
    monkeypatch.setattr(main, "PineconeVectorStore", FakeStore)
    monkeypatch.setattr(main, "UPLOAD_FOLDER", str(tmp_path / "uploads"))
    os.makedirs(main.UPLOAD_FOLDER)
    monkeypatch.setattr(main, "delete_old_sessions", lambda: None)
    use_llm(monkeypatch, QUESTION, ANSWER)
    return FakeStore


@pytest.fixture
def client():
    return TestClient(main.app)


def upload(client, name="doc.pdf", content=b"%PDF-1.4", session_id=SESSION):
    return client.post("/upload", files={"file": (name, content, "application/pdf")}, data={"session_id": session_id})


def ask(client, path="/chat", **extra):
    return client.post(path, json={"question": QUESTION, "session_id": SESSION, **extra})


def read_events(response):
    return [line.removeprefix("data: ") for line in response.text.split("\n\n") if line]


@pytest.mark.parametrize("name", ["doc.pdf", "DOC.PDF", "../escape.pdf", "..\\escape.pdf"])
def test_upload_stays_in_the_upload_folder(client, monkeypatch, tmp_path, name):
    paths = []
    monkeypatch.setattr(main, "extract_pages_from_pdf", lambda path: paths.append(path) or ["Some text"])
    response = upload(client, name)
    assert response.status_code == 200
    assert response.json()["filename"] == name
    assert os.path.dirname(os.path.realpath(paths[0])) == os.path.realpath(main.UPLOAD_FOLDER)
    assert [p for p in tmp_path.rglob("*") if p.is_file()] == []


@pytest.mark.parametrize("name, content, status", [
    ("notes.txt", b"%PDF-1.4", 400),
    ("fake.pdf", b"MZ not a pdf", 400),
    ("big.pdf", b"%PDF-1.4" + b"x" * 5 * 1024 * 1024, 413),
    ("broken.pdf", b"%PDF-1.4 nonsense", 500),
])
def test_upload_rejects_bad_files(client, name, content, status):
    assert upload(client, name, content).status_code == status
    assert os.listdir(main.UPLOAD_FOLDER) == []


def test_upload_rejects_a_pdf_without_text(client, monkeypatch):
    monkeypatch.setattr(main, "extract_pages_from_pdf", lambda path: ["\n", " "])
    response = upload(client)
    assert response.status_code == 400
    assert "No text found" in response.json()["detail"]


@pytest.mark.parametrize("session_id", ["", "default", "session-"])
def test_invalid_session_ids_are_rejected(client, session_id):
    assert upload(client, session_id=session_id).status_code == 422
    assert ask(client, session_id=session_id).status_code == 422


def test_chat_returns_only_cited_passages_in_full(client, store):
    body = ask(client).json()
    assert body["answer"] == "Rent is 1,200 euros [2]."
    assert [s["id"] for s in body["sources"]] == [2]
    assert body["sources"][0]["content"] == "First part."
    assert body["follow_ups"] == ["What if rent is late?", "Who pays for repairs?"]
    assert store.searches == [(SESSION, QUESTION, main.QUESTION_PASSAGES)]


def test_long_passages_are_not_cut(client, monkeypatch):
    use_llm(monkeypatch, QUESTION, "Yes [1, Source 2].")
    assert [len(s["content"]) for s in ask(client).json()["sources"]] == [len(DOCS[0].page_content), len("First part.")]


def test_whole_document_questions_read_in_document_order(client, store, monkeypatch):
    use_llm(monkeypatch, ANSWER)
    body = ask(client, whole_document=True).json()
    assert body["sources"][0]["content"].startswith("Second part.")
    assert store.searches[0][2] == main.WHOLE_DOCUMENT_PASSAGES


def test_follow_up_is_rewritten_before_searching(client, store, monkeypatch):
    use_llm(monkeypatch, "When is rent due?", ANSWER)
    history = [{"role": "user", "content": "Rent?"}, {"role": "ai", "content": "1,200 euros"}]
    assert ask(client, history=history).status_code == 200
    assert store.searches[0][1] == "When is rent due?"


def test_typed_summary_reads_the_whole_document(client, store, monkeypatch):
    use_llm(monkeypatch, "WHOLE_DOCUMENT", ANSWER)
    assert ask(client).status_code == 200
    assert store.searches == [(SESSION, QUESTION, main.WHOLE_DOCUMENT_PASSAGES)]


def test_chunks_record_their_pages():
    def pages_of(*pages):
        return [(c.metadata["page"], c.metadata["end_page"]) for c in main.chunk_pages(list(pages))]
    assert pages_of("one", "two", "three") == [(1, 3)]
    assert pages_of("", "a" * 1500, "", "b" * 1500, "c" * 1500) == [(2, 2), (4, 4), (5, 5)]


def test_sources_have_whole_page_numbers(client, monkeypatch):
    monkeypatch.setattr(FakeStore, "docs", [Document(page_content="A", metadata={"page": 4.0, "end_page": 5.0}), DOCS[1]])
    use_llm(monkeypatch, QUESTION, "Yes [1][2].")
    response = ask(client)
    assert '"page":4,"end_page":5' in response.text
    assert response.json()["sources"][1]["page"] is None


def test_upload_suggests_questions(client, monkeypatch):
    monkeypatch.setattr(main, "extract_pages_from_pdf", lambda path: ["Some text"])
    use_llm(monkeypatch, "1. How long is the lease?\n\n- Who fixes leaks?\nIs there parking?\nToo many?")
    assert upload(client).json()["questions"] == ["How long is the lease?", "Who fixes leaks?", "Is there parking?"]


def test_upload_works_without_suggestions(client, monkeypatch):
    def broken(text):
        raise RuntimeError("quota")
    monkeypatch.setattr(main, "extract_pages_from_pdf", lambda path: ["Some text"])
    monkeypatch.setattr(main, "suggest_questions", broken)
    response = upload(client)
    assert response.status_code == 200
    assert response.json()["questions"] == []


def test_only_sessions_past_their_lifetime_are_deleted(monkeypatch):
    def session(hours):
        return f"session-{int((time.time() - hours * 3600) * 1000)}-{hours}"
    deleted = []

    class FakeIndex:
        def describe_index_stats(self):
            return SimpleNamespace(namespaces=dict.fromkeys([session(25), session(23), session(900), "", "other", "session-1-abc"]))

        def delete(self, delete_all, namespace):
            deleted.append(namespace.rpartition("-")[2])

    monkeypatch.setattr(main, "Pinecone", lambda api_key: SimpleNamespace(Index=lambda name: FakeIndex()))
    DELETE_OLD_SESSIONS()
    assert deleted == ["25", "900"]


def test_chat_without_a_document_is_404(client, monkeypatch):
    monkeypatch.setattr(FakeStore, "docs", [])
    assert ask(client).status_code == 404
    assert ask(client, "/chat/stream").status_code == 404


def test_stream_matches_chat_and_hides_the_marker(client):
    events = read_events(ask(client, "/chat/stream"))
    assert events[-1] == "[DONE]"
    payloads = [json.loads(e) for e in events[:-1]]
    text = "".join(p.get("delta", "") for p in payloads)
    assert len(payloads) > 3
    assert text.strip() == "Rent is 1,200 euros [2]."
    assert [s["id"] for s in payloads[-1]["sources"]] == [2]
    assert len(payloads[-1]["follow_ups"]) == 2


def test_stream_reports_a_failure_part_way(client, monkeypatch):
    def broken(request, docs):
        yield "A long enough start to be sent before it fails"
        raise RuntimeError("secret detail")
    monkeypatch.setattr(main, "stream_answer", broken)
    events = read_events(ask(client, "/chat/stream"))
    assert "delta" in json.loads(events[0])
    assert json.loads(events[-1]) == {"error": "The answer could not be completed."}


def test_delete_session(client, store):
    assert client.delete(f"/session/{SESSION}").status_code == 200
    assert store.deleted == [SESSION]
    assert client.delete("/session/session-missing").status_code == 404
    assert client.delete("/session/default").status_code == 422


def test_slow_chat_does_not_block_other_requests(monkeypatch):
    started, release = threading.Event(), threading.Event()
    def slow(request):
        started.set()
        release.wait(5)
        return DOCS
    monkeypatch.setattr(main, "retrieve_passages", slow)
    with TestClient(main.app) as client:
        chat = threading.Thread(target=ask, args=(client,))
        chat.start()
        try:
            assert started.wait(5)
            before = time.monotonic()
            assert client.get("/wakeup").status_code == 200
            assert time.monotonic() - before < 2
        finally:
            release.set()
            chat.join()
