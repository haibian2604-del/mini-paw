from fastapi.testclient import TestClient

from server.app import create_app
from server.chat import repository as chat_repo
from server.config import Settings
from server.prompts import repository as repo
from server.storage.db import migrate

ORIGIN = "http://127.0.0.1:8000"


def make_settings(tmp_path):
    (tmp_path / "source").mkdir()
    (tmp_path / "data").mkdir()
    return Settings(source_dir=tmp_path / "source", data_dir=tmp_path / "data",
                    model_base_url="https://model.example/v1", model_id="test-model", model_api_key="secret")


def test_prompt_crud_search_and_normalization(tmp_path):
    db = make_settings(tmp_path).data_dir / "mini-paw.sqlite3"
    migrate(db)
    first = repo.create_prompt(db, "周报模板", "请总结本周工作进展", [" 工作 ", "工作", "周报"])
    assert first["tags"] == ["工作", "周报"]
    assert first["content"] == "请总结本周工作进展"
    assert repo.get_prompt(db, first["id"])["name"] == "周报模板"
    repo.create_prompt(db, "面试准备", "请模拟一场面试", ["求职"])
    assert [p["name"] for p in repo.list_prompts(db, "周报")] == ["周报模板"]
    assert repo.list_prompts(db, "求职")[0]["name"] == "面试准备"
    assert len(repo.list_prompts(db)) == 2
    assert repo.list_prompts(db, "") == repo.list_prompts(db)
    updated = repo.update_prompt(db, first["id"], content="新正文")
    assert updated["name"] == "周报模板" and updated["content"] == "新正文"
    assert updated["tags"] == ["工作", "周报"]
    assert updated["updated_at"] >= first["updated_at"]
    assert repo.update_prompt(db, "missing", name="x") is None
    assert repo.delete_prompt(db, first["id"])
    assert repo.delete_prompt(db, first["id"]) is False
    assert repo.get_prompt(db, first["id"]) is None
    many = repo.create_prompt(db, "很多标签", "x", [f"标签{i}" for i in range(12)])
    assert many["tags"] == [f"标签{i}" for i in range(10)]
    assert repo.create_prompt(db, "空标签", "x", ["", "工作", " "])["tags"] == ["工作"]


def test_prompt_routes_validation(tmp_path):
    app = create_app(make_settings(tmp_path))
    with TestClient(app, base_url=ORIGIN) as client:
        created = client.post("/api/prompts", json={
            "name": " 周报模板 ", "content": "请总结本周工作", "tags": ["工作", " 工作 ", "周报"],
        }, headers={"Origin": ORIGIN})
        assert created.status_code == 200
        prompt = created.json()
        assert prompt["name"] == "周报模板"
        assert prompt["tags"] == ["工作", "周报"]

        items = client.get("/api/prompts", headers={"Origin": ORIGIN}).json()["items"]
        assert [item["name"] for item in items] == ["周报模板"]
        assert client.get("/api/prompts", params={"q": ""}, headers={"Origin": ORIGIN}).json()["items"] == items
        assert [p["name"] for p in client.get("/api/prompts", params={"q": "面试"}, headers={"Origin": ORIGIN}).json()["items"]] == []

        patched = client.patch(f"/api/prompts/{prompt['id']}", json={"name": "改名后"}, headers={"Origin": ORIGIN})
        assert patched.status_code == 200
        assert patched.json()["name"] == "改名后"
        assert patched.json()["content"] == "请总结本周工作"
        assert patched.json()["tags"] == ["工作", "周报"]
        assert client.patch("/api/prompts/nope", json={"name": "x"}, headers={"Origin": ORIGIN}).status_code == 404
        assert client.delete("/api/prompts/nope", headers={"Origin": ORIGIN}).status_code == 404
        assert client.delete(f"/api/prompts/{prompt['id']}", headers={"Origin": ORIGIN}).status_code == 200
        assert client.delete(f"/api/prompts/{prompt['id']}", headers={"Origin": ORIGIN}).status_code == 404

        for body in (
            {"name": "", "content": "x"},
            {"name": " ", "content": "x"},
            {"name": "字" * 121, "content": "x"},
            {"name": "ok", "content": ""},
            {"name": "ok", "content": "字" * 4001},
            {"name": "ok", "content": "x", "tags": [f"标签{i}" for i in range(11)]},
            {"name": "ok", "content": "x", "tags": ["字" * 31]},
            {"name": "ok", "content": "x", "tags": [""]},
            {"name": "ok", "content": "x", "tags": [" "]},
        ):
            assert client.post("/api/prompts", json=body, headers={"Origin": ORIGIN}).status_code == 422
        assert client.patch(f"/api/prompts/{prompt['id']}", json={"name": "ok", "content": ""},
                            headers={"Origin": ORIGIN}).status_code == 422


def test_template_edit_and_delete_leave_sent_messages_intact(tmp_path):
    settings = make_settings(tmp_path)
    db = settings.data_dir / "mini-paw.sqlite3"
    migrate(db)
    template = repo.create_prompt(db, "周报模板", "请帮我总结本周的工作进展。", ["周报"])
    session = chat_repo.create_session(db)
    path = f"/api/chat/sessions/{session['id']}/stream"

    async def fake(config, messages, effort):
        yield "已收到"
    app = create_app(settings)
    with TestClient(app, base_url=ORIGIN) as client:
        app.state.model_stream = fake
        response = client.post(path, json={"request_id": "req-1", "text": template["content"]},
                               headers={"Origin": ORIGIN})
        assert response.status_code == 200

    assert repo.update_prompt(db, template["id"], content="模板已被改写")["content"] == "模板已被改写"
    assert repo.delete_prompt(db, template["id"])
    detail = chat_repo.get_session(db, session["id"])
    assert detail["turns"][0]["user_text"] == "请帮我总结本周的工作进展。"
    assert detail["turns"][0]["status"] == "completed"


def test_example_import_and_pins_are_persistent_and_search_content(tmp_path):
    from server.config import Settings
    from server.app import create_app
    from fastapi.testclient import TestClient

    source = tmp_path / "source"
    source.mkdir()
    settings = Settings(source_dir=source, data_dir=tmp_path / "data")
    headers = {"Origin": "http://127.0.0.1:8000"}
    with TestClient(create_app(settings), base_url="http://127.0.0.1:8000") as client:
        assert client.post("/api/prompts/import-examples", headers=headers).json()["added"] == 3
        assert client.post("/api/prompts/import-examples", headers=headers).json()["added"] == 0
        items = client.get("/api/prompts").json()["items"]
        target = items[-1]
        assert client.patch(f"/api/prompts/{target['id']}", headers=headers, json={"pinned": True}).json()["pinned"] is True
        assert client.get("/api/prompts").json()["items"][0]["id"] == target["id"]
        assert len(client.get("/api/prompts", params={"q": "仓库地址"}).json()["items"]) == 1
    with TestClient(create_app(settings), base_url="http://127.0.0.1:8000") as client:
        assert client.get("/api/prompts").json()["items"][0]["id"] == target["id"]
        assert client.delete(f"/api/prompts/{target['id']}", headers=headers).status_code == 200
        assert client.post("/api/prompts/import-examples", headers=headers).json()["added"] == 1
