import io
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
from pypdf import PdfWriter

import main

DELETE_OLD_SESSIONS = main.delete_old_sessions  # The fixture below turns it off for the other tests
SESSION = "session-1700000000000-abc"
ANSWER = "Rent is 1,200 euros [2a].\n---FOLLOW_UPS---\n- What if rent is late?\n- Who pays for repairs"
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
    stored = []
    deleted = []

    def __init__(self, namespace, **kwargs):
        self.namespace = namespace

    def similarity_search_with_score(self, query, k):
        self.searches.append((self.namespace, query, k))
        return [(doc, 0.8 - i / 100) for i, doc in enumerate(self.docs)]

    def delete(self, delete_all):
        if self.namespace.endswith("-missing"):
            raise NotFoundException(status=404, reason="Not Found")
        self.deleted.append(self.namespace)

    def add_documents(self, docs):
        self.stored.append((self.namespace, docs))


@pytest.fixture(autouse=True)
def store(monkeypatch, tmp_path):
    monkeypatch.setattr(FakeStore, "docs", DOCS)
    monkeypatch.setattr(FakeStore, "searches", [])
    monkeypatch.setattr(FakeStore, "stored", [])
    monkeypatch.setattr(FakeStore, "deleted", [])
    monkeypatch.setattr(main, "PineconeVectorStore", FakeStore)
    monkeypatch.setattr(main, "get_index", lambda: None)
    monkeypatch.setattr(main, "UPLOAD_FOLDER", str(tmp_path / "uploads"))
    os.makedirs(main.UPLOAD_FOLDER)
    monkeypatch.setattr(main, "delete_old_sessions", lambda: None)
    main.upload_limit.counts.clear()
    main.question_limit.counts.clear()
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
    ("broken.pdf", b"%PDF-1.4 nonsense", 400),
])
def test_upload_rejects_bad_files(client, name, content, status):
    assert upload(client, name, content).status_code == status
    assert os.listdir(main.UPLOAD_FOLDER) == []


@pytest.mark.parametrize("password, detail", [
    ("secret", "needs a password"),
    ("", "No text found"),  # Encrypted, but it opens without a password, so it was read
])
def test_upload_of_an_encrypted_pdf(client, password, detail):
    writer = PdfWriter()
    writer.add_blank_page(100, 100)
    writer.encrypt(password, "owner", algorithm="AES-256")
    content = io.BytesIO()
    writer.write(content)
    response = upload(client, content=content.getvalue())
    assert response.status_code == 400
    assert detail in response.json()["detail"]


def test_unexpected_errors_are_not_shown(client, monkeypatch):
    def fail(session_id):
        raise RuntimeError("secret detail")
    monkeypatch.setattr(main, "extract_pages_from_pdf", lambda path: ["Some text"])
    monkeypatch.setattr(main, "get_vectorstore", fail)
    for response in (upload(client), ask(client), client.delete(f"/session/{SESSION}")):
        assert response.status_code == 500
        assert "secret" not in response.text


def test_upload_stores_the_text_under_its_session(client, store, monkeypatch):
    monkeypatch.setattr(main, "extract_pages_from_pdf", lambda path: ["Some text"])
    assert upload(client).json()["total_chunks"] == 1
    assert [(namespace, [doc.page_content for doc in docs]) for namespace, docs in store.stored] == [(SESSION, ["Some text"])]


def test_upload_rejects_a_pdf_without_text(client, monkeypatch):
    monkeypatch.setattr(main, "extract_pages_from_pdf", lambda path: ["\n", " "])
    response = upload(client)
    assert response.status_code == 400
    assert "No text found" in response.json()["detail"]


def test_upload_rejects_more_text_than_the_quota_allows(client, monkeypatch):
    pages = ["x" * 1000] * (main.MAX_TEXT_LENGTH // 1000)
    monkeypatch.setattr(main, "extract_pages_from_pdf", lambda path: pages)
    assert upload(client).status_code == 200
    pages.append("one more")
    response = upload(client)
    assert response.status_code == 413
    assert "about 30 pages" in response.json()["detail"]


@pytest.mark.parametrize("session_id", ["", "default", "session-"])
def test_invalid_session_ids_are_rejected(client, session_id):
    assert upload(client, session_id=session_id).status_code == 422
    assert ask(client, session_id=session_id).status_code == 422


def test_the_sample_can_only_be_read(client, store):
    assert ask(client, session_id="session-sample").status_code == 200
    assert upload(client, session_id="session-sample").status_code == 422
    assert client.delete("/session/session-sample").status_code == 422
    assert store.deleted == []


def test_chat_returns_only_cited_passages_in_full(client, store):
    body = ask(client).json()
    assert body["answer"] == "Rent is 1,200 euros [2a]."
    assert [s["id"] for s in body["sources"]] == [2]
    assert body["sources"][0]["content"] == "First part."
    assert body["sources"][0]["sentences"] == {"a": "First part."}
    assert body["follow_ups"] == ["What if rent is late?", "Who pays for repairs?"]
    assert store.searches == [(SESSION, QUESTION, main.QUESTION_PASSAGES)]


def test_chat_tells_how_the_passages_were_found(client, monkeypatch):
    pages = {"page": 4.0, "end_page": 5.0}  # As Pinecone returns them
    monkeypatch.setattr(FakeStore, "docs", [Document(page_content="Rent", metadata=pages), DOCS[1]])
    use_llm(monkeypatch, "What is the monthly rent?", ANSWER)
    search = ask(client).json()["search"]
    assert search.pop("seconds") >= 0
    assert search == {
        "query": "What is the monthly rent?",
        "whole_document": False,
        "passages": [
            {"id": 1, "page": 4, "end_page": 5, "score": 0.8},
            {"id": 2, "page": None, "end_page": None, "score": 0.79},
        ],
    }


def test_long_passages_are_not_cut(client, monkeypatch):
    use_llm(monkeypatch, QUESTION, "Yes [1, Source 2].")
    assert [len(s["content"]) for s in ask(client).json()["sources"]] == [len(DOCS[0].page_content), len("First part.")]


def test_passages_are_split_into_sentences():
    text = (
        "3. Deposit\nThe deposit is 2,400 euros. Dr. Vale (see No. 5) keeps it, e.g. in a bank, for the whole of\n"
        "the lease. 3.1 It is paid back within 30 days.\nItem Due Amount\nRent Monthly 1,200 euros\n"
        "Pets are welcome:\n• one cat\n• two dogs, if they are small"
    )
    parts = list(main.label_sentences(text).values())
    assert "".join(parts) == text
    assert [part.strip() for part in parts] == [
        "3. Deposit",
        "The deposit is 2,400 euros.",
        "Dr. Vale (see No. 5) keeps it, e.g. in a bank, for the whole of\nthe lease.",
        "3.1 It is paid back within 30 days.",
        "Item Due Amount",
        "Rent Monthly 1,200 euros",
        "Pets are welcome:",
        "• one cat",
        "• two dogs, if they are small",
    ]


def test_very_long_sentences_are_split_by_lines():
    text = "\n".join(f"line {i} of a sentence that goes on and on without any full stop at all" for i in range(20))
    parts = list(main.label_sentences(text).values())
    assert "".join(parts) == text
    assert [part.count("\n") for part in parts] == [3, 3, 3, 3, 3, 3, 1]


def test_every_sentence_has_a_label():
    labels = list(main.label_sentences("This is a full sentence. " * 28))
    assert labels[:2] + labels[-3:] == ["a", "b", "z", "aa", "bb"]


def test_the_model_sees_each_sentence_once_with_its_tag():
    docs = [
        Document(page_content="The rent is 1,200\neuros. It is due on the first."),
        Document(page_content="It is due on the first. Pets are welcome."),
    ]
    assert main.format_docs(docs) == "[1a] The rent is 1,200 euros.\n[1b] It is due on the first.\n\n[2b] Pets are welcome."


@pytest.mark.parametrize("citations, sentences", [
    ("[1a]", {"a": "The rent is 1,200 euros."}),
    ("[1a, 1b][2a]", {"a": "The rent is 1,200 euros.", "b": "It is due monthly."}),
    ("[1a-1b]", {"a": "The rent is 1,200 euros.", "b": "It is due monthly."}),
    ("[1]", {}),
    ("[1z]", {}),
])
def test_sources_include_the_cited_sentences(client, monkeypatch, citations, sentences):
    monkeypatch.setattr(FakeStore, "docs", [Document(page_content="The rent is 1,200 euros. It is due monthly."), DOCS[1]])
    use_llm(monkeypatch, QUESTION, f"1,200 euros {citations}.")
    assert ask(client).json()["sources"][0]["sentences"] == sentences


def test_whole_document_questions_read_in_document_order(client, store, monkeypatch):
    use_llm(monkeypatch, ANSWER)
    body = ask(client, whole_document=True).json()
    assert body["sources"][0]["content"].startswith("Second part.")
    assert store.searches[0][2] == main.WHOLE_DOCUMENT_PASSAGES


def test_follow_up_is_rewritten_before_searching(client, store, monkeypatch):
    use_llm(monkeypatch, "When is rent due?", ANSWER)
    history = [{"role": "user", "content": "Rent?"}, {"role": "ai", "content": "1,200 euros"}]
    assert ask(client, history=history).status_code == 200
    assert store.searches[-1][1] == "When is rent due?"


def test_typed_summary_reads_the_whole_document(client, store, monkeypatch):
    use_llm(monkeypatch, "WHOLE_DOCUMENT", ANSWER)
    assert ask(client).status_code == 200
    assert store.searches[-1] == (SESSION, QUESTION, main.WHOLE_DOCUMENT_PASSAGES)


def test_chunks_record_their_pages():
    def pages_of(*pages):
        return [(c.metadata["page"], c.metadata["end_page"]) for c in main.chunk_pages(list(pages))]
    assert pages_of("one", "two", "three") == [(1, 3)]
    assert pages_of("", "a" * 1500, "", "b" * 1500, "c" * 1500) == [(2, 2), (4, 4), (5, 5)]


def test_sources_tell_which_pages_the_sentences_are_on():
    pages = ["The rent is 1,200 euros.\nIt is due on the first of", "each month. Pets are welcome.", "", "Smoking is not allowed."]
    [chunk] = main.chunk_pages(pages)
    chunk.metadata["page"] = float(chunk.metadata["page"])  # As Pinecone returns it
    [source] = main.parse_answer("Yes [1a, 1c].", [chunk])["sources"]
    assert source["sentences"] == {"a": "The rent is 1,200 euros.", "c": "Pets are welcome."}
    assert source["pages"] == [1, 2]
    assert main.parse_answer("No [1d].", [chunk])["sources"][0]["pages"] == [4]
    assert source["content"] == (
        "The rent is 1,200 euros.\nIt is due on the first of each month. Pets are welcome.\nSmoking is not allowed."
    )
    whole = main.parse_answer("Yes [1].", [chunk])["sources"][0]
    assert (whole["pages"], whole["page"], whole["end_page"]) == ([], 1, 4)


def test_sources_have_whole_page_numbers(client, monkeypatch):
    monkeypatch.setattr(FakeStore, "docs", [Document(page_content="A", metadata={"page": 4.0, "end_page": 5.0}), DOCS[1]])
    use_llm(monkeypatch, QUESTION, "Yes [1][2].")
    response = ask(client)
    assert '"page":4,"end_page":5' in response.text
    assert response.json()["sources"][1]["page"] is None


def test_upload_introduces_the_document(client, monkeypatch):
    monkeypatch.setattr(main, "extract_pages_from_pdf", lambda path: ["Lease of flat 3B.\nThe rent is 1,200 euros."])
    use_llm(monkeypatch, (
        "A lease of flat 3B [1a]\n\n- **Rent:** 1,200 euros [1b]\n---FOLLOW_UPS---\n"
        "1. How long is the lease?\n\n- Who fixes leaks?\nIs there parking\n- Too many?"
    ))
    body = upload(client).json()
    assert body["overview"]["text"] == "A lease of flat 3B [1a]\n\n- **Rent:** 1,200 euros [1b]"
    [source] = body["overview"]["sources"]
    assert source["sentences"] == {"a": "Lease of flat 3B.", "b": "The rent is 1,200 euros."}
    assert source["pages"] == [1]
    assert body["questions"] == ["How long is the lease?", "Who fixes leaks?", "Is there parking?"]


def test_upload_works_without_an_introduction(client, monkeypatch):
    def broken(docs):
        raise RuntimeError("quota")
    monkeypatch.setattr(main, "extract_pages_from_pdf", lambda path: ["Some text"])
    monkeypatch.setattr(main, "introduce_document", broken)
    response = upload(client)
    assert response.status_code == 200
    assert (response.json()["overview"], response.json()["questions"]) == (None, [])


def test_only_sessions_past_their_lifetime_are_deleted(monkeypatch):
    def session(hours):
        return f"session-{int((time.time() - hours * 3600) * 1000)}-{hours}"
    deleted = []

    class FakeIndex:
        def describe_index_stats(self):
            return SimpleNamespace(namespaces=dict.fromkeys([session(25), session(23), session(900), "", "other", "session-1-abc"]))

        def delete(self, delete_all, namespace):
            deleted.append(namespace.rpartition("-")[2])

    monkeypatch.setattr(main, "get_index", FakeIndex)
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
    assert text.strip() == "Rent is 1,200 euros [2a]."
    assert [s["id"] for s in payloads[-1]["sources"]] == [2]
    assert len(payloads[-1]["follow_ups"]) == 2
    assert [passage["id"] for passage in payloads[-1]["search"]["passages"]] == [1, 2]


def test_stream_reports_a_failure_part_way(client, monkeypatch):
    def broken(request, docs):
        yield "A long enough start to be sent before it fails"
        raise RuntimeError("secret detail")
    monkeypatch.setattr(main, "stream_answer", broken)
    events = read_events(ask(client, "/chat/stream"))
    assert "delta" in json.loads(events[0])
    assert json.loads(events[-1]) == {"error": "The answer could not be completed."}


def test_visitors_have_an_hourly_limit(client, monkeypatch):
    monkeypatch.setattr(main.question_limit, "limit", 2)
    assert [ask(client, path).status_code for path in ("/chat", "/chat/stream", "/chat")] == [200, 200, 429]
    assert "limit of 2 questions an hour" in ask(client).json()["detail"]
    client.headers["cf-connecting-ip"] = "203.0.113.7"
    assert ask(client).status_code == 200
    next_hour = time.time() + 3600
    monkeypatch.setattr(main.time, "time", lambda: next_hour)
    del client.headers["cf-connecting-ip"]
    assert ask(client).status_code == 200


@pytest.mark.parametrize("step", ["retrieve_passages", "stream_answer"])
@pytest.mark.parametrize("path", ["/chat", "/chat/stream"])
def test_a_used_up_quota_is_explained(client, monkeypatch, step, path):
    def refuse(*args):
        raise RuntimeError("429 RESOURCE_EXHAUSTED: secret detail")
        yield
    monkeypatch.setattr(main, step, lambda *args: next(refuse()) if step == "retrieve_passages" else refuse())
    response = ask(client, path)
    assert response.status_code == 429
    assert "Wait a minute" in response.json()["detail"]
    assert "secret" not in response.text


def test_delete_session(client, store):
    assert client.delete(f"/session/{SESSION}").status_code == 200
    assert store.deleted == [SESSION]
    assert client.delete("/session/session-1700000000000-missing").status_code == 404
    assert client.delete("/session/default").status_code == 422


def test_slow_chat_does_not_block_other_requests(monkeypatch):
    started, release = threading.Event(), threading.Event()
    def slow(request):
        started.set()
        release.wait(5)
        return DOCS, {}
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
