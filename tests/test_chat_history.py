import json
import sqlite3
from contextlib import closing
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from server import chat  # noqa: F401  确认模块路径存在
from server.app import create_app
from server.chat import repository as repo
from server.config import Settings
from server.storage.db import migrate

ORIGIN = "http://127.0.0.1:8000"


def make_settings(tmp_path):
    (tmp_path / "source").mkdir()
    (tmp_path / "data").mkdir()
    return Settings(source_dir=tmp_path / "source", data_dir=tmp_path / "data")


def test_migration_preserves_v2_data(tmp_path):
    path = tmp_path / "mini-paw.sqlite3"
    with sqlite3.connect(path) as connection:
        connection.executescript(Path("server/storage/migrations/001_briefs.sql").read_text())
        connection.executescript(Path("server/storage/migrations/002_careers.sql").read_text())
        connection.execute("PRAGMA user_version=2")
        connection.execute(
            "INSERT INTO brief_runs (id,topic,status,sources,model_id,result_markdown,created_at) "
            "VALUES ('old','topic','completed','[]','test','historic body','2026-11-22')"
        )
    migrate(path)
    migrate(path)  # 幂等
    with closing(sqlite3.connect(path)) as connection:
        assert connection.execute("PRAGMA user_version").fetchone()[0] == 22
        assert connection.execute("SELECT result_markdown FROM brief_runs").fetchone()[0] == "historic body"


def test_session_and_turn_roundtrip(tmp_path):
    db = make_settings(tmp_path).data_dir / "mini-paw.sqlite3"
    migrate(db)
    session = repo.create_session(db)
    assert session["title"] == "新对话"
    repo.rename_session(db, session["id"], "求职周报")
    turn = repo.create_turn(db, session["id"], "req-1", "第一问", "test-model", ["a.md"])
    repo.finish_turn(db, turn["id"], "completed", assistant_text="第一答")
    detail = repo.get_session(db, session["id"])
    assert detail["title"] == "求职周报"
    assert [t["status"] for t in detail["turns"]] == ["completed"]
    assert detail["turns"][0]["source_names"] == ["a.md"]
    assert repo.get_turn_by_request(db, session["id"], "req-1")["id"] == turn["id"]
    assert repo.get_session(db, "missing") is None


def test_duplicate_request_id_rejected_by_schema(tmp_path):
    db = make_settings(tmp_path).data_dir / "mini-paw.sqlite3"
    migrate(db)
    session = repo.create_session(db)
    repo.create_turn(db, session["id"], "req-1", "问", "m", [])
    with pytest.raises(sqlite3.IntegrityError):
        repo.create_turn(db, session["id"], "req-1", "再问", "m", [])
    # 不同会话允许同 request_id
    other = repo.create_session(db)
    repo.create_turn(db, other["id"], "req-1", "问", "m", [])


def test_startup_interrupts_legacy_running_turns(tmp_path):
    settings = make_settings(tmp_path)
    db = settings.data_dir / "mini-paw.sqlite3"
    migrate(db)
    session = repo.create_session(db, "遗留")
    repo.create_turn(db, session["id"], "req-x", "未完成", "m", [])
    app = create_app(settings)
    with TestClient(app, base_url=ORIGIN):
        detail = repo.get_session(db, session["id"])
        assert detail["turns"][0]["status"] == "failed"
        assert detail["turns"][0]["error_code"] == "interrupted"


def test_session_routes_validation(tmp_path):
    app = create_app(make_settings(tmp_path))
    with TestClient(app, base_url=ORIGIN) as client:
        response = client.post("/api/chat/sessions", json={}, headers={"Origin": ORIGIN})
        assert response.status_code == 200
        session = response.json()
        assert session["title"] == "新对话"
        assert client.get("/api/chat/sessions", headers={"Origin": ORIGIN}).json()["items"] == [session]
        assert client.get(f"/api/chat/sessions/{session['id']}", headers={"Origin": ORIGIN}).json()["turns"] == []
        assert client.get("/api/chat/sessions/nope", headers={"Origin": ORIGIN}).status_code == 404
        assert client.patch("/api/chat/sessions/nope", json={"title": "x"}, headers={"Origin": ORIGIN}).status_code == 404
        for bad in ("", " ", "x" * 121):
            assert client.post("/api/chat/sessions", json={"title": bad}, headers={"Origin": ORIGIN}).status_code == 422
        renamed = client.patch(f"/api/chat/sessions/{session['id']}", json={"title": "改名"}, headers={"Origin": ORIGIN})
        assert renamed.json()["title"] == "改名"
        assert renamed.json()["turns"] == []


def test_delete_session_removes_its_turns_only_and_rejects_active_generation(tmp_path):
    app = create_app(make_settings(tmp_path))
    headers = {"Origin": ORIGIN}
    with TestClient(app, base_url=ORIGIN) as client:
        db = app.state.db_path
        target = repo.create_session(db)["id"]
        other = repo.create_session(db)["id"]
        turn = repo.create_turn(db, target, "request", "问题", "test", [])
        other_turn = repo.create_turn(db, other, "request", "独立会话", "test", [])
        url = f"/api/chat/sessions/{target}"
        assert client.delete(url, headers=headers).status_code == 409
        assert repo.get_turn(db, turn["id"]) is not None
        repo.finish_turn(db, turn["id"], "completed", assistant_text="回复")
        assert client.delete(url).status_code == 403
        assert client.delete(url, headers=headers).status_code == 204
        assert client.get(url).status_code == 404
        assert client.delete(url, headers=headers).status_code == 404
        assert repo.get_turn(db, turn["id"]) is None
        assert repo.get_turn(db, other_turn["id"]) is not None
        assert [item["id"] for item in client.get("/api/chat/sessions").json()["items"]] == [other]
