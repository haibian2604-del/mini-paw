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
        output_dir=tmp_path / "output",
    )


def test_health_without_model_config(settings):
    for _ in range(2):
        app = create_app(settings)
        with TestClient(app, base_url="http://127.0.0.1:8000") as client:
            assert client.get("/api/health").json() == {"status": "ok"}
            assert client.get("/api/missing").status_code == 404
            with closing(db.connect(app.state.db_path)) as connection:
                assert connection.execute("PRAGMA user_version").fetchone()[0] == 1
                assert connection.execute("PRAGMA foreign_keys").fetchone()[0] == 1
                assert connection.execute("SELECT * FROM brief_runs").fetchall() == []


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
    output = {
        "same": settings.source_dir,
        "nested": settings.source_dir / "output",
        "parent": tmp_path,
        "symlink": alias,
    }[variant]
    with pytest.raises(ValueError, match="overlap"):
        with TestClient(create_app(settings.model_copy(update={"output_dir": output}))):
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
    output = settings.data_dir.with_name("DATA") / "output"
    with pytest.raises(ValueError, match="overlap"):
        settings.model_copy(update={"output_dir": output}).prepare_directories()
    assert not output.exists()
