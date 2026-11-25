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


def test_tracking_metadata_updates_reminders_and_preserves_legacy_closed(workspace):
    _, client = workspace
    payload = {
        "company": "Acme", "title": "Agent Engineer", "channel": "官网",
        "tags": ["AI Agent", "AI Agent"], "submitted_at": "2026-11-25T10:00:00+08:00",
        "interview_at": "2026-11-26T10:00:00+08:00",
    }
    response = client.post("/api/jobs", json=payload)
    assert response.status_code == 200
    job = response.json()
    assert job["status"] == "applied"
    assert job["tags"] == ["AI Agent"]
    url = f"/api/jobs/{job['id']}"
    assert client.patch(url, json={"status": "rejected", "interview_at": "2026-11-27T10:00:00+08:00"}).status_code == 200
    assert len(client.get("/api/reminders").json()["items"]) == 1
    assert client.get("/api/jobs?status=rejected").json()["items"][0]["id"] == job["id"]
    assert client.get("/api/jobs?status=closed").json()["items"] == []
    assert client.patch(url, json={"tracked_resume_id": "missing"}).status_code == 404
    assert client.delete(url).status_code == 200
    assert client.get(url).status_code == 404
    assert client.get("/api/reminders").json()["items"] == []


def test_changing_tracked_resume_keeps_original_application_snapshot(workspace):
    root, client = workspace
    (root / "second.md").write_text("# Second resume")
    first, second = [
        client.post("/api/resume-versions", json={"label": name, "document_id":
            client.post("/api/documents", json={"relative_path": name}).json()["id"]}).json()
        for name in ("resume.md", "second.md")
    ]
    job = client.post("/api/jobs", json={"company": "Acme", "title": "Engineer"}).json()
    url = f"/api/jobs/{job['id']}"
    response = client.patch(url, json={"tracked_resume_id": first["id"], "submitted_at": "2026-11-25T12:00:00+08:00"})
    assert response.json()["status"] == "applied"
    assert client.patch(url, json={"tracked_resume_id": second["id"]}).status_code == 200
    detail = client.get(url).json()
    assert detail["tracked_resume_id"] == second["id"]
    assert [item["resume_version_id"] for item in detail["applications"]] == [first["id"]]
    assert client.delete(f"/api/resume-versions/{second['id']}").status_code == 200
    assert client.get(url).json()["resume_label"] == first["label"]
