import sqlite3
from contextlib import closing

import pytest
from fastapi.testclient import TestClient

from server.app import create_app
from server.config import Settings
from server.storage.db import connect
from test_sources import write_pdf

ORIGIN = "http://127.0.0.1:8000"
VERSIONS = "/api/resume-versions"


@pytest.fixture
def workspace(tmp_path):
    root = tmp_path / "sources"
    root.mkdir()
    data = tmp_path / "data"
    app = create_app(Settings(source_dir=root, data_dir=data))
    with TestClient(app, base_url=ORIGIN, headers={"Origin": ORIGIN}, raise_server_exceptions=False) as client:
        yield root, data, client


def register(client, name):
    response = client.post("/api/documents", json={"relative_path": name})
    assert response.status_code == 200
    return response.json()["id"]


def version(client, label, **source):
    response = client.post(VERSIONS, json={"label": label, **source})
    assert response.status_code == 200, response.text
    result = response.json()
    assert "snapshot_path" not in result
    return result


def job_path(client, status="to_apply"):
    response = client.post("/api/jobs", json={"company": "Example", "title": "Engineer", "status": status})
    assert response.status_code == 200
    return "/api/jobs/" + response.json()["id"]


def submit(client, job, resume_id, date="2026-11-23T20:00:00+08:00"):
    return client.post(job + "/applications", json={
        "resume_version_id": resume_id, "submitted_at": date, "notes": "Direct application",
    })


@pytest.mark.parametrize("name,original,revised", [
    ("resume.md", b"\xef\xbb\xbf# Resume A\r\n", b"# Resume B\n"),
    ("resume.pdf", None, None),
])
def test_history_preserves_original_bytes_across_versions(workspace, name, original, revised):
    root, _, client = workspace
    source = root / name
    if original is None:
        write_pdf(source, text=True)
        original = source.read_bytes()
    else:
        source.write_bytes(original)
    doc = register(client, name)
    first = version(client, "Resume A", document_id=doc)
    job = job_path(client)
    result = submit(client, job, first["id"])
    assert result.status_code == 200, result.text
    assert client.get(job).json()["status"] == "applied"
    assert client.delete(f"{VERSIONS}/{first['id']}").status_code == 409
    assert client.get(VERSIONS).json()["items"][0]["application_count"] == 1

    if revised is None:
        assert client.get(f"{VERSIONS}/{first['id']}/preview").json() == {"text": "Acceptance PDF", "truncated": False}
        info = client.get(f"{VERSIONS}/{first['id']}/info").json()
        assert info == {"bytes": len(original), "pages": 1}
        write_pdf(source, pages=2)
        revised = source.read_bytes()
    else:
        source.write_bytes(revised)
    second = version(client, "Resume B", document_id=doc)
    source.unlink()
    client.patch(job, json={"status": "interviewing"})
    assert submit(client, job, second["id"], "2026-11-23T07:00:00-05:00").status_code == 200

    detail = client.get(job).json()
    assert detail["status"] == "interviewing"
    history = {item["resume_version_id"]: item for item in detail["applications"]}
    assert len(history) == 2
    assert history[first["id"]]["submitted_at"] == history[second["id"]]["submitted_at"] == "2026-11-23T12:00:00.000000+00:00"
    for item, expected in ((first, original), (second, revised)):
        entry = history[item["id"]]
        assert entry["resume_label"] == item["label"]
        response = client.get(entry["file_url"])
        assert response.content == expected
        assert response.headers["content-disposition"].startswith("attachment;")
        assert response.headers["x-content-type-options"] == "nosniff"
        assert response.headers["content-type"].startswith("application/pdf" if name.endswith(".pdf") else "text/markdown")


def test_validation_preview_and_snapshot_paths(workspace):
    root, data, client = workspace
    (root / "resume.md").write_text("x" * 4001)
    doc = register(client, "resume.md")
    base = version(client, "Base", document_id=doc)
    assert client.get(f"{VERSIONS}/{base['id']}/preview").json() == {"text": "x" * 4000, "truncated": True}
    child = version(client, "Derived", markdown="# Updated", parent_version_id=base["id"])
    assert child["parent_version_id"] == base["id"]
    assert client.get(f"{VERSIONS}/{child['id']}/preview").json() == {"text": "# Updated", "truncated": False}
    for source, expected in [
        ({"markdown": "x", "parent_version_id": "missing"}, 404),
        ({"document_id": "missing"}, 404),
        ({"document_id": doc, "markdown": "x", "parent_version_id": base["id"]}, 422),
        ({"markdown": "x"}, 422),
        ({"markdown": "x" * 32001, "parent_version_id": base["id"]}, 422),
    ]:
        assert client.post(VERSIONS, json={"label": "Rejected", **source}).status_code == expected

    assert client.get(VERSIONS + "/missing/file").status_code == 404
    job = job_path(client)
    assert submit(client, job, "missing").status_code == 404
    assert submit(client, job, base["id"], "2026-11-23T12:00:00").status_code == 422
    assert submit(client, job, base["id"], 1795435200).status_code == 422
    assert submit(client, job, base["id"], "1795435200").status_code == 422
    assert client.get(job).json()["status"] == "to_apply"

    with (root / "resume.md").open("r+b") as file:
        file.truncate(10 * 1024 * 1024 + 1)
    too_large = client.post(VERSIONS, json={"label": "Too large", "document_id": doc})
    assert too_large.status_code == 422
    assert too_large.json()["error"]["code"] == "source_too_large"

    with closing(connect(data / "mini-paw.sqlite3")) as connection, connection:
        connection.execute("UPDATE documents SET relative_path='../resume.md' WHERE id=?", (doc,))
        relative = connection.execute("SELECT snapshot_path FROM resume_versions WHERE id=?", (base["id"],)).fetchone()[0]
    assert client.post(VERSIONS, json={"label": "Invalid", "document_id": doc}).status_code == 422
    snapshot = data / relative
    snapshot.unlink()
    snapshot.symlink_to(root / "resume.md")
    assert client.get(base["file_url"]).status_code == 422
    assert client.get(f"{VERSIONS}/{base['id']}/preview").status_code == 422
    with closing(connect(data / "mini-paw.sqlite3")) as connection, connection:
        connection.execute("UPDATE resume_versions SET snapshot_path='../sources/resume.md' WHERE id=?", (base["id"],))
    assert client.get(base["file_url"]).status_code == 422


@pytest.mark.parametrize("failure", ["write", "publish", "commit"])
def test_snapshot_failure_cleans_up_and_preserves_history(workspace, monkeypatch, failure):
    from server.careers import resumes

    root, data, client = workspace
    (root / "resume.md").write_text("Original")
    original = version(client, "Original", document_id=register(client, "resume.md"))
    snapshots = set((data / "resumes").iterdir())

    fsync = resumes.os.fsync
    calls = 0

    def fail_write(fd):
        nonlocal calls
        calls += 1
        if failure == "write" or calls == 2:
            raise OSError("simulated snapshot sync failure")
        fsync(fd)

    class FailingCommit(sqlite3.Connection):
        def __exit__(self, *exc):
            self.rollback()
            raise sqlite3.OperationalError("simulated commit failure")

    def fail_commit(path):
        connection = sqlite3.connect(path, factory=FailingCommit)
        connection.row_factory = sqlite3.Row
        return connection

    with monkeypatch.context() as patch:
        if failure in {"write", "publish"}:
            patch.setattr(resumes.os, "fsync", fail_write)
        else:
            patch.setattr(resumes, "connect", fail_commit)
        response = client.post(VERSIONS, json={
            "label": "Broken", "parent_version_id": original["id"], "markdown": "New text",
        })
        assert response.status_code == 500
        assert "error" in response.json()
    assert client.get(VERSIONS).json()["items"] == [original]
    assert set((data / "resumes").iterdir()) == snapshots
    assert client.get(original["file_url"]).content == b"Original"


def test_application_and_status_update_roll_back_together(workspace):
    root, data, client = workspace
    (root / "resume.md").write_text("Original")
    saved = version(client, "Resume", document_id=register(client, "resume.md"))
    job = job_path(client)
    with closing(connect(data / "mini-paw.sqlite3")) as connection, connection:
        connection.execute("""
            CREATE TRIGGER fail_status BEFORE UPDATE ON jobs
            BEGIN SELECT RAISE(ABORT, 'simulated status failure'); END
        """)
    assert submit(client, job, saved["id"]).status_code == 500
    assert client.get(job).json()["status"] == "to_apply"
    assert client.get(job).json()["applications"] == []


def test_preview_distinguishes_missing_snapshot_from_invalid_pdf(workspace):
    root, data, client = workspace
    (root / "broken.pdf").write_bytes(b"Not a PDF")
    saved = version(client, "Broken PDF", document_id=register(client, "broken.pdf"))
    preview_url = f"{VERSIONS}/{saved['id']}/preview"
    response = client.get(preview_url)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "pdf_invalid"

    (data / "resumes" / f"{saved['id']}.pdf").unlink()
    assert client.get(saved["file_url"]).status_code == 404
    assert client.get(preview_url).status_code == 404


def test_resume_library_upload_preview_and_default(workspace):
    import json

    _, _, client = workspace

    def upload(filename, content, **metadata):
        header = json.dumps({"filename": filename, "label": filename, **metadata}).encode()
        return client.post(f"{VERSIONS}/upload", content=header + b"\n" + content)

    html = upload("layout.html", b"<h1>Resume</h1><script>private()</script>", is_default=True, direction="FDE")
    assert html.status_code == 200
    first = html.json()
    assert first["format"] == "html" and first["is_default"] and first["direction"] == "FDE"
    url = f"{VERSIONS}/{first['id']}"
    assert client.get(f"{url}/preview").json()["text"] == "Resume"
    assert "default-src 'none'" in client.get(f"{url}/print-view").headers["content-security-policy"]
    assert "attachment" in client.get(f"{url}/file").headers["content-disposition"]
    second = upload("resume.md", b"# Resume", is_default=True).json()
    assert [item["is_default"] for item in client.get(VERSIONS).json()["items"]] == [True, False]
    assert client.put(f"{url}/default").status_code == 200
    assert client.get(VERSIONS).json()["items"][0]["id"] == first["id"]
    assert upload("invalid.html", b"\xff").status_code == 422
    assert client.delete(f"{VERSIONS}/{second['id']}").status_code == 200
    assert client.get(f"{VERSIONS}/{second['id']}/file").status_code == 404


def test_resume_library_migration_preserves_linked_snapshots(tmp_path):
    from server.storage.db import MIGRATIONS, migrate

    db = tmp_path / "legacy.sqlite3"
    with closing(connect(db)) as connection, connection:
        for migration in sorted(MIGRATIONS.glob("00[1-8]_*.sql")):
            connection.executescript(migration.read_text())
        connection.execute("PRAGMA user_version=8")
        connection.execute("INSERT INTO jobs(id,company,title) VALUES ('job','Company','Role')")
        connection.execute("INSERT INTO resume_versions VALUES ('root','Root','root.md','md','2026-01-01',NULL,NULL)")
        connection.execute("INSERT INTO resume_versions VALUES ('child','Child','child.md','md','2026-01-02','root',NULL)")
        connection.execute("INSERT INTO applications VALUES ('app','job','child','2026-01-02','')")
    migrate(db)
    with closing(connect(db)) as connection:
        assert connection.execute("PRAGMA foreign_key_check").fetchall() == []
        assert connection.execute("SELECT resume_version_id FROM applications").fetchone()[0] == "child"
        assert connection.execute("SELECT parent_version_id FROM resume_versions WHERE id='child'").fetchone()[0] == "root"
