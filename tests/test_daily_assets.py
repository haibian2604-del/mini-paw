from contextlib import closing
from datetime import datetime, timezone

from fastapi.testclient import TestClient

from server.app import create_app
from server.config import Settings
from server.storage.db import connect

ORIGIN = {"Origin": "http://127.0.0.1:8000"}


def test_news_assets_persist_and_completed_chat_transfers_once(tmp_path):
    root = tmp_path / "sources"
    root.mkdir()
    config = Settings(source_dir=root, data_dir=tmp_path / "data", model_base_url="https://test.example/v1",
                      model_id="test", model_api_key="test-secret")
    app = create_app(config)
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        news = {"title": "News", "summary": "A report", "source": "Publisher", "url": "https://example.com/news"}
        key = client.put("/api/collections", headers=ORIGIN, json=news).json()["key"]
        assert client.put("/api/collections", headers=ORIGIN, json=news).json()["key"] == key
        assert len(client.get("/api/collections").json()["items"]) == 1
        assert client.put("/api/collections", headers=ORIGIN, json=news | {"url": "javascript:alert(1)"}).status_code == 422
        todo = client.post("/api/daily-todos", headers=ORIGIN, json={
            "request_id": "7da284e8-12b6-4c0d-b494-45b5605a51ed",
            "title": "研究这条新闻", "context": "News", "due_at": datetime.now(timezone.utc).isoformat(),
        }).json()
        client.post("/api/daily-todos", headers=ORIGIN, json={
            "request_id": "7da284e8-12b6-4c0d-b494-45b5605a51ed",
            "title": "研究这条新闻", "context": "News", "due_at": datetime.now(timezone.utc).isoformat(),
        })
        assert len(client.get("/api/daily-todos").json()["items"]) == 1
        assert client.patch(f"/api/daily-todos/{todo['id']}", headers=ORIGIN, json={"completed": True}).status_code == 200
        assert client.get("/api/daily-todos").json()["items"] == []
        assert client.post("/api/daily-todos", headers=ORIGIN, json={
            "title":" ", "context":"test", "due_at":"2026-11-24",
        }).status_code == 422
        session = client.post("/api/chat/sessions", headers=ORIGIN, json={}).json()["id"]
        body = {"session_id": session, "date": "2026-11-24"}
        assert client.post("/api/ai-daily/brief", headers=ORIGIN, json=body).status_code == 409

        async def model_stream(settings, messages):
            yield "三条趋势与来源"
        app.state.model_stream = model_stream
        assert client.post(f"/api/chat/sessions/{session}/stream", headers=ORIGIN, json={
            "request_id": "daily-summary", "text": "总结日报", "sources": [],
        }).status_code == 200
        first = client.post("/api/ai-daily/brief", headers=ORIGIN, json=body)
        assert first.status_code == 200
        id = first.json()["id"]
        assert client.post("/api/ai-daily/brief", headers=ORIGIN, json=body).json()["id"] == id
        assert client.get(f"/api/briefs/{id}").json()["result_markdown"] == "三条趋势与来源"
        assert client.post("/api/ai-daily/brief", headers=ORIGIN, json=body | {"date":"2026-02-31"}).status_code == 422
        with closing(connect(app.state.db_path)) as db:
            assert db.execute("SELECT count(*) FROM brief_runs").fetchone()[0] == 1
    with TestClient(create_app(config), base_url="http://127.0.0.1:8000") as client:
        assert client.get("/api/collections").json()["items"][0]["key"] == key
        assert client.delete(f"/api/collections/{key}", headers=ORIGIN).status_code == 200
        assert client.get("/api/collections").json()["items"] == []
