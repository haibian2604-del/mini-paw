import pytest
from fastapi.testclient import TestClient

from server.app import create_app
from server.config import Settings

ORIGIN = "http://127.0.0.1:8000"


@pytest.fixture
def workspace(tmp_path):
    root = tmp_path / "sources"
    root.mkdir()
    (root / "resume.md").write_text("# Resume")
    (root / "job.md").write_text("# Job")
    app = create_app(Settings(source_dir=root, data_dir=tmp_path / "data"))
    with TestClient(app, base_url=ORIGIN, headers={"Origin": ORIGIN}) as client:
        yield root, client


def test_catalog_search_missing_and_relink(workspace):
    root, client = workspace
    first = client.post("/api/documents", json={"relative_path": "resume.md", "tags": ["CV", "CV"]})
    assert first.status_code == 200
    doc = first.json()
    assert doc["tags"] == ["CV"] and doc["available"]
    assert client.post("/api/documents", json={"relative_path": "resume.md"}).status_code == 409
    assert len(client.get("/api/documents", params={"q": "RESUME", "tag": "CV"}).json()["items"]) == 1
    assert client.get("/api/documents", params={"tag": "JD"}).json()["items"] == []
    (root / "resume.md").rename(root / "moved.md")
    assert not client.get("/api/documents").json()["items"][0]["available"]
    changed = client.patch("/api/documents/" + doc["id"], json={"relative_path": "moved.md", "tags": ["renamed"]}).json()
    assert changed["id"] == doc["id"] and changed["available"] and changed["tags"] == ["renamed"]
    (root / "alias.md").symlink_to(root / "moved.md")
    for name in ("../outside.md", str(root / "moved.md"), "alias.md"):
        assert client.post("/api/documents", json={"relative_path": name}).status_code == 422


def test_jobs_persist_filter_and_replace_relations_atomically(workspace):
    root, client = workspace
    doc = client.post("/api/documents", json={"relative_path": "job.md"}).json()
    job = client.post("/api/jobs", json={"company": "Example", "title": "Engineer"}).json()
    assert job["status"] == "to_apply"
    path = "/api/jobs/" + job["id"]
    assert client.put(path + "/documents", json={"document_ids": [doc["id"]]}).status_code == 200
    assert client.put(path + "/documents", json={"document_ids": ["missing"]}).status_code == 404
    assert client.get(path).json()["documents"][0]["id"] == doc["id"]
    assert client.patch(path, json={"status": "closed"}).json()["status"] == "closed"
    assert client.get("/api/jobs?status=closed").json()["items"][0]["id"] == job["id"]
    assert client.get("/api/jobs?status=applied").json()["items"] == []
    assert client.patch(path, json={"status": "not-valid"}).status_code == 422
    assert client.post("/api/jobs", json={"company": "", "title": "Engineer"}).status_code == 422
    assert client.patch(path, json={"url": "javascript:alert(1)"}).status_code == 422
    assert client.patch(path, json={"id": "changed"}).status_code == 422
    assert client.get("/api/jobs/missing").status_code == 404


def test_document_patch_preserves_concurrent_fields(workspace, monkeypatch):
    from server.documents import catalog
    from server.storage.db import connect
    from contextlib import closing
    root, client = workspace
    doc = client.post("/api/documents", json={"relative_path": "resume.md"}).json()
    old = catalog.get_document
    changed = False
    def concurrent(db_path, id):
        nonlocal changed
        result = old(db_path, id)
        if not changed:
            changed = True
            with closing(connect(db_path)) as connection, connection:
                connection.execute("UPDATE documents SET relative_path='job.md' WHERE id=?", (id,))
        return result
    monkeypatch.setattr(catalog, "get_document", concurrent)
    client.patch("/api/documents/" + doc["id"], json={"tags": ["CV"]})
    result = client.get("/api/documents").json()["items"][0]
    assert result["relative_path"] == "job.md" and result["tags"] == ["CV"]
