from contextlib import closing

from fastapi.testclient import TestClient

from server.app import create_app
from server.briefs.repository import create_run, finish_run
from server.config import Settings
from server.storage.db import connect

ORIGIN = "http://127.0.0.1:8000"


def test_completed_brief_survives_restart(tmp_path):
    source = tmp_path / "source"
    source.mkdir()
    settings = Settings(source_dir=source, data_dir=tmp_path / "data")
    app = create_app(settings)
    with TestClient(app, base_url=ORIGIN):
        refs = [{"source_id": "S2", "name": "historic.md"}]
        create_run(app.state.db_path, "completed", "Persistent", refs, "test-model")
        markdown = "# 正文\n\n内容 [S2]\n\n## 来源\n\n- [S2] historic.md\n"
        finish_run(app.state.db_path, "completed", "completed", result_markdown=markdown)
        create_run(app.state.db_path, "failed", "Failure", refs, "test-model")
        finish_run(app.state.db_path, "failed", "failed", error_code="model_failed")

    for _ in range(2):
        with TestClient(create_app(settings), base_url=ORIGIN) as client:
            items = client.get("/api/briefs").json()["items"]
            assert {item["id"] for item in items} == {"completed", "failed"}
            assert items[0]["id"] == "failed"
            assert "result_markdown" not in items[0]
            for _ in range(2):
                run = client.get("/api/briefs/completed").json()
                assert run["result_markdown"] == markdown
                assert run["sources"] == refs
                assert "export_path" not in run
            assert client.get("/api/briefs/unknown").status_code == 404
    assert not (tmp_path / "output").exists()


def test_startup_requires_only_two_directories(tmp_path, monkeypatch):
    source = tmp_path / "source"
    source.mkdir()
    monkeypatch.setenv("MINI_PAW_SOURCE_DIR", str(source))
    monkeypatch.setenv("MINI_PAW_DATA_DIR", str(tmp_path / "data"))
    monkeypatch.delenv("MINI_PAW_OUTPUT_DIR", raising=False)
    settings = Settings.from_env()
    with TestClient(create_app(settings), base_url=ORIGIN) as client:
        assert client.get("/api/health").json() == {"status": "ok"}
    with closing(connect(settings.data_dir / "mini-paw.sqlite3")) as connection:
        assert connection.execute("PRAGMA user_version").fetchone()[0] == 26


def test_save_chat_reply_as_brief(tmp_path):
    from server.chat.repository import create_session, create_turn, finish_turn

    source = tmp_path / "source"
    source.mkdir()
    app = create_app(Settings(source_dir=source, data_dir=tmp_path / "data"))
    with TestClient(app, base_url=ORIGIN, headers={"Origin": ORIGIN}) as client:
        db = app.state.db_path
        session = create_session(db)
        turn = create_turn(db, session["id"], "request", "核对验收进度", "test-model", ["验收.md"])
        payload = {"kind": "chat", "id": turn["id"]}
        assert client.post("/api/briefs/from-assistant", json=payload).status_code == 404
        finish_turn(db, turn["id"], "completed", assistant_text="已完成核对")
        saved = client.post("/api/briefs/from-assistant", json=payload)
        assert saved.status_code == 200
        brief = client.get(f"/api/briefs/{saved.json()['id']}").json()
        assert (brief["topic"], brief["result_markdown"]) == ("核对验收进度", "已完成核对")
        assert brief["sources"] == [{"source_id": "S1", "name": "验收.md"}]


def test_delete_finished_brief_leaves_running_brief(tmp_path):
    source = tmp_path / "source"
    source.mkdir()
    app = create_app(Settings(source_dir=source, data_dir=tmp_path / "data"))
    with TestClient(app, base_url=ORIGIN, headers={"Origin": ORIGIN}) as client:
        create_run(app.state.db_path, "running", "Running", [], "test")
        create_run(app.state.db_path, "finished", "Finished", [], "test")
        finish_run(app.state.db_path, "finished", "completed", result_markdown="Done")
        assert client.delete("/api/briefs/running").status_code == 409
        assert client.delete("/api/briefs/finished").status_code == 204
        assert client.get("/api/briefs/finished").status_code == 404
        assert [row["id"] for row in client.get("/api/briefs").json()["items"]] == ["running"]
