from contextlib import closing

import pytest
from fastapi import Request
from fastapi.testclient import TestClient

from server.app import create_app
from server.config import Settings
from server.storage import db


@pytest.fixture
def settings(tmp_path):
    source = tmp_path / "source"
    source.mkdir()
    return Settings(
        source_dir=source,
        data_dir=tmp_path / "data",
    )


def test_health_without_model_config(settings):
    for _ in range(2):
        app = create_app(settings)
        with TestClient(app, base_url="http://127.0.0.1:8000") as client:
            assert client.get("/api/health").json() == {"status": "ok"}
            assert client.get("/api/missing").status_code == 404
            with closing(db.connect(app.state.db_path)) as connection:
                assert connection.execute("PRAGMA user_version").fetchone()[0] == 28
                assert connection.execute("PRAGMA foreign_keys").fetchone()[0] == 1
                assert connection.execute("SELECT * FROM brief_runs").fetchall() == []


@pytest.mark.parametrize(
    "path",
    [
        "/api/github",
        "/api/github-trending",
        "/api/github-tracking",
        "/api/articles",
        "/api/ai-daily/latest",
        "/api/collections",
        "/api/snippets",
        "/api/daily-todos",
        "/api/jobs",
        "/api/reminders",
        "/api/resume-versions",
    ],
)
def test_sunset_module_apis_are_gone(settings, path):
    with TestClient(create_app(settings), base_url="http://127.0.0.1:8000") as client:
        response = client.get(path)
        assert response.status_code == 404
        assert response.headers.get("cache-control") != "no-store"


def test_kept_module_apis_still_serve(settings):
    with TestClient(create_app(settings), base_url="http://127.0.0.1:8000") as client:
        assert client.get("/api/settings").headers["cache-control"] == "no-store"
        for path in (
            "/api/sources",
            "/api/documents",
            "/api/document-folders",
            "/api/briefs",
            "/api/chat/sessions",
            "/api/tasks",
            "/api/notes",
            "/api/prompts",
            "/api/skills",
        ):
            assert client.get(path).status_code == 200, path


def test_failed_migration_rolls_back(settings, tmp_path, monkeypatch):
    migrations = tmp_path / "migrations"
    migrations.mkdir()
    (migrations / "001_test.sql").write_text("CREATE TABLE probe (id INTEGER); INVALID SQL;")
    monkeypatch.setattr(db, "MIGRATIONS", migrations)
    path = tmp_path / "test.sqlite3"
    with pytest.raises(db.sqlite3.OperationalError):
        db.migrate(path)
    with closing(db.connect(path)) as connection:
        assert connection.execute("PRAGMA user_version").fetchone()[0] == 0
        assert connection.execute("SELECT name FROM sqlite_master WHERE name = 'probe'").fetchone() is None


@pytest.mark.parametrize("variant", ["same", "nested", "parent", "symlink"])
def test_reject_overlapping_directories(settings, tmp_path, variant):
    alias = tmp_path / "alias"
    alias.symlink_to(settings.source_dir, target_is_directory=True)
    data = {
        "same": settings.source_dir,
        "nested": settings.source_dir / "data",
        "parent": tmp_path,
        "symlink": alias,
    }[variant]
    with pytest.raises(ValueError, match="overlap"):
        with TestClient(create_app(settings.model_copy(update={"data_dir": data}))):
            pytest.fail("Overlapping configuration started")


def test_request_boundaries(settings):
    app = create_app(settings)

    @app.post("/api/probe")
    async def probe(request: Request):
        return {"size": len(await request.body())}

    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        assert client.get("/api/health", headers={"Host": "other.example"}).status_code == 400
        assert client.get("/api/health", headers={"Host": "127.0.0.1:9000"}).status_code == 400
        assert client.post("/api/probe").status_code == 403
        assert client.post("/api/probe", headers={"Origin": "https://other.example"}).status_code == 403
        for port in (5173, 8000):
            headers = {"Origin": f"http://127.0.0.1:{port}"}
            assert client.post("/api/probe", headers=headers, content=b"ok").json() == {"size": 2}
        chunks = iter((b"x" * 131072, b"x"))
        assert client.post("/api/probe", headers=headers, content=chunks).status_code == 413


def test_rejects_new_directories_with_case_aliases(settings):
    if not settings.source_dir.with_name("SOURCE").exists():
        pytest.skip("Case-sensitive filesystem")
    data = settings.source_dir.with_name("SOURCE") / "data"
    with pytest.raises(ValueError, match="overlap"):
        settings.model_copy(update={"data_dir": data}).prepare_directories()
    assert not data.exists()


def test_built_web_public_assets_are_served(settings, tmp_path, monkeypatch):
    import server.app as module
    build = tmp_path / "web"
    build.mkdir()
    (build / "index.html").write_text("<html>mini-paw</html>")
    (build / "logo.svg").write_text('<svg xmlns="http://www.w3.org/2000/svg"/>')
    monkeypatch.setattr(module, "WEB_DIST", build)
    with TestClient(create_app(settings), base_url="http://127.0.0.1:8000") as client:
        assert client.get("/logo.svg").status_code == 200
        assert client.get("/api/settings").status_code == 200
        assert client.get("/api/missing").status_code == 404
