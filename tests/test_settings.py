import json
import os
import stat

import pytest
from fastapi.testclient import TestClient

from server.app import create_app
from server.config import Settings

ORIGIN = {"Origin": "http://127.0.0.1:5173"}
BASE = "https://models.example/v1"
KEY = "test-secret-do-not-return"


@pytest.fixture
def config(tmp_path):
    source = tmp_path / "source"
    source.mkdir()
    return Settings(source_dir=source, data_dir=tmp_path / "data", model_base_url=BASE,
                    model_id="original", model_api_key=KEY)


def client_for(config):
    return TestClient(create_app(config), base_url="http://127.0.0.1:8000")


def fields(**changes):
    return {"base_url": BASE, "model_id": "updated", "api_key": "", **changes}


def test_settings_read_redacts_key(config):
    with client_for(config) as client:
        response = client.get("/api/settings")
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        assert response.json()["model"] == {"base_url": BASE, "model_id": "original", "key_configured": True,
                                             "supports_reasoning": False}
        assert KEY not in response.text
        assert response.json()["workspace"]["source_dir"] == str(config.source_dir)


def test_settings_save_preserve_replace_and_restart(config):
    app = create_app(config)
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        old_snapshot = app.state.settings
        response = client.put("/api/settings/model", headers=ORIGIN, json=fields())
        assert response.status_code == 200
        assert KEY not in response.text
        assert app.state.settings.model_api_key == KEY
        assert old_snapshot.model_id == "original"
        assert app.state.settings.model_id == "updated"
        path = config.data_dir / "model-settings.json"
        assert stat.S_IMODE(path.stat().st_mode) == 0o600
        response = client.put("/api/settings/model", headers=ORIGIN, json=fields(api_key="replacement"))
        assert response.status_code == 200
        assert "replacement" not in response.text
    with client_for(config) as client:
        assert client.app.state.settings.model_api_key == "replacement"
        assert client.get("/api/settings").json()["model"]["model_id"] == "updated"


def test_reasoning_support_flag_persists_and_round_trips(config):
    with client_for(config) as client:
        response = client.put("/api/settings/model", headers=ORIGIN, json=fields(supports_reasoning=True))
        assert response.status_code == 200
        assert response.json()["model"]["supports_reasoning"] is True
        payload = json.loads((config.data_dir / "model-settings.json").read_text())
        assert payload["supports_reasoning"] is True
    with client_for(config) as client:
        assert client.get("/api/settings").json()["model"]["supports_reasoning"] is True


def test_reasoning_support_defaults_false_for_legacy_files(config):
    config.data_dir.mkdir()
    (config.data_dir / "model-settings.json").write_text(json.dumps(
        {"base_url": BASE, "model_id": "legacy", "api_key": KEY}))
    (config.data_dir / "chat-models.json").write_text(json.dumps(
        {"p1": {"base_url": BASE, "model_id": "chat", "api_key": KEY}}))
    with client_for(config) as client:
        data = client.get("/api/settings").json()
        assert data["model"]["supports_reasoning"] is False
        assert data["models"][0]["supports_reasoning"] is False


def test_imported_models_default_reasoning_false(config):
    with client_for(config) as client:
        response = client.post("/api/settings/model/import", headers=ORIGIN,
                               json={"base_url": BASE, "api_key": KEY, "model_ids": ["imported"]})
        assert response.status_code == 200
        assert response.json()["items"][0]["supports_reasoning"] is False


def test_settings_failed_write_keeps_disk_and_memory(config, monkeypatch):
    with client_for(config) as client:
        assert client.put("/api/settings/model", headers=ORIGIN, json=fields()).status_code == 200
        before = (config.data_dir / "model-settings.json").read_bytes()
        def fail(*args):
            raise OSError("private filesystem detail")
        monkeypatch.setattr(os, "replace", fail)
        response = client.put("/api/settings/model", headers=ORIGIN, json=fields(model_id="lost", api_key="lost-key"))
        assert response.status_code == 503
        assert "private filesystem" not in response.text
        assert client.app.state.settings.model_id == "updated"
        assert (config.data_dir / "model-settings.json").read_bytes() == before
        assert list(config.data_dir.glob(".model-settings-*")) == []


@pytest.mark.parametrize("url", ["ftp://host/v1", "http://remote.example/v1", "https://u:p@host/v1", "https://host/v1?token=hidden", "https://host/v1#part", "https://host:wrong/v1", "https://host/\npath"])
def test_settings_invalid_addresses(config, url):
    with client_for(config) as client:
        response = client.put("/api/settings/model", headers=ORIGIN, json=fields(base_url=url, api_key="new-secret"))
        assert response.status_code == 422
        assert "new-secret" not in response.text
        assert client.app.state.settings.model_id == "original"


def test_settings_origin_change_requires_new_key(config):
    with client_for(config) as client:
        assert client.put("/api/settings/model", headers=ORIGIN, json=fields(base_url="https://new.example/v1")).status_code == 422
        assert client.put("/api/settings/model", headers=ORIGIN, json=fields(base_url="http://127.0.0.1:9999/v1", api_key="local")).status_code == 200
        assert client.put("/api/settings/model", json=fields()).status_code == 403


def test_settings_initial_key_required(config):
    with client_for(config.model_copy(update={"model_api_key": None})) as client:
        assert client.put("/api/settings/model", headers=ORIGIN, json=fields()).status_code == 422


def test_corrupt_saved_settings_do_not_silently_fallback(config):
    config.data_dir.mkdir()
    (config.data_dir / "model-settings.json").write_text('{"api_key":"private"}')
    with pytest.raises(ValueError, match="无法读取已保存的模型配置"):
        with client_for(config):
            pass


def test_suggestions_hold_settings_snapshot(config):
    import asyncio
    from types import SimpleNamespace
    from server.careers.suggestions import SuggestionInput, suggestions
    seen = []
    async def model(settings, messages, effort):
        seen.append(settings.model_id)
        yield "建议"
    async def run():
        state = SimpleNamespace(settings=config, model_stream=model)
        data = SuggestionInput(resume_version_id="r", job_id="j", resume_excerpt="简历", job_excerpt="职位")
        output = suggestions("test", state, data, state.settings)
        state.settings = config.model_copy(update={"model_id": "new"})
        return [chunk async for chunk in output]
    assert asyncio.run(run())
    assert seen == ["original"]


@pytest.mark.parametrize("status,expected", [(200,200),(401,401),(403,401),(404,404),(429,429),(500,502),(302,502)])
def test_connection_probe_fixed_payload_and_safe_errors(config, monkeypatch, status, expected):
    import httpx
    import openai
    import server.settings as module
    requests = []
    def respond(request):
        requests.append(request)
        if status == 200:
            return httpx.Response(200, json={"id":"test", "choices":[{"message":{"role":"assistant","content":"OK"},"finish_reason":"stop","index":0}]})
        return httpx.Response(status, headers={"Location":"https://other.example/steal"}, json={"error":{"message": KEY, "code":"private"}})
    factory = openai.AsyncOpenAI
    def client(**kwargs):
        kwargs["http_client"] = httpx.AsyncClient(transport=httpx.MockTransport(respond), follow_redirects=False)
        return factory(**kwargs)
    monkeypatch.setattr(module, "AsyncOpenAI", client)
    with client_for(config) as browser:
        result = browser.post("/api/settings/model/test", headers=ORIGIN, json=fields(model_id="candidate"))
        assert result.status_code == expected
        assert result.headers["cache-control"] == "no-store"
        assert KEY not in result.text
        assert browser.app.state.settings.model_id == "original"
        assert not (config.data_dir / "model-settings.json").exists()
    assert len(requests) == 1
    payload = json.loads(requests[0].content)
    assert payload["model"] == "candidate"
    assert payload["max_tokens"] == 32
    assert payload["messages"] == [{"role":"user", "content":"Reply with OK."}]
    assert str(config.source_dir) not in requests[0].content.decode()


def test_connection_timeout_is_sanitized(config, monkeypatch):
    import httpx
    import openai
    import server.settings as module
    factory = openai.AsyncOpenAI
    def timeout(request):
        raise httpx.ReadTimeout(KEY)
    def client(**kwargs):
        kwargs["http_client"] = httpx.AsyncClient(transport=httpx.MockTransport(timeout))
        return factory(**kwargs)
    monkeypatch.setattr(module, "AsyncOpenAI", client)
    with client_for(config) as browser:
        response = browser.post("/api/settings/model/test", headers=ORIGIN, json=fields())
        assert response.status_code == 504
        assert response.json()["error"]["code"] == "model_timeout"
        assert KEY not in response.text


@pytest.mark.parametrize("url", ["https://💩.example/v1", "https://a\u200db.example/v1"])
def test_invalid_idna_address_rejected_before_save_or_test(config, url):
    with client_for(config) as client:
        for path, method in [("/api/settings/model", client.put), ("/api/settings/model/test", client.post)]:
            response = method(path, headers=ORIGIN, json=fields(base_url=url, api_key="candidate-key"))
            assert response.status_code == 422
            assert response.headers["cache-control"] == "no-store"
        assert not (config.data_dir / "model-settings.json").exists()


def test_saved_configuration_cannot_exceed_load_limit(config):
    with client_for(config) as client:
        response = client.put("/api/settings/model", headers=ORIGIN, json=fields(
            base_url="https://example.com/"+"材"*1900, model_id="模"*200, api_key="密"*4096,
        ))
        assert response.status_code == 422
        assert client.app.state.settings.model_id == "original"
        assert not (config.data_dir / "model-settings.json").exists()


def test_probe_has_total_deadline(config, monkeypatch):
    import asyncio
    import server.settings as module
    async def slow_probe(settings):
        await asyncio.sleep(.1)
    monkeypatch.setattr(module, "probe_model", slow_probe)
    monkeypatch.setattr(module, "PROBE_TIMEOUT", .01, raising=False)
    with client_for(config) as client:
        response = client.post("/api/settings/model/test", headers=ORIGIN, json=fields())
        assert response.status_code == 504
        assert response.json()["error"]["code"] == "model_timeout"


def test_chat_model_keys_are_isolated_for_add_edit_and_probe(config, monkeypatch):
    import server.settings as module

    seen = []

    async def capture(candidate):
        seen.append(candidate.model_api_key)

    monkeypatch.setattr(module, "probe_model", capture)
    with client_for(config) as client:
        assert client.post("/api/settings/models", headers=ORIGIN, json=fields()).status_code == 422
        saved = client.post("/api/settings/models", headers=ORIGIN, json=fields(api_key="alternate-secret"))
        assert saved.status_code == 200
        assert "alternate-secret" not in saved.text
        profile_id = saved.json()["id"]
        assert stat.S_IMODE((config.data_dir / "chat-models.json").stat().st_mode) == 0o600
        assert client.put(f"/api/settings/models/{profile_id}", headers=ORIGIN, json=fields()).status_code == 200
        assert client.post("/api/settings/model/test?profile_id=new", headers=ORIGIN, json=fields()).status_code == 422
        assert client.post(f"/api/settings/model/test?profile_id={profile_id}", headers=ORIGIN, json=fields()).status_code == 200
        assert client.post("/api/settings/model/test", headers=ORIGIN, json=fields()).status_code == 200
    assert seen == ["alternate-secret", KEY]


def test_model_discovery_uses_base_url_and_scoped_key_without_model_name(config, monkeypatch):
    import httpx
    import openai
    import server.settings as module

    def provider(request):
        assert request.method == "GET"
        assert str(request.url) == f"{BASE}/models"
        assert request.headers["Authorization"] == f"Bearer {KEY}"
        return httpx.Response(200, json={"data": [
            {"id": name, "created": 0, "object": "model", "owned_by": "test"}
            for name in ["beta", "alpha", "beta"]
        ]})

    factory = openai.AsyncOpenAI

    def client(**kwargs):
        kwargs["http_client"] = httpx.AsyncClient(transport=httpx.MockTransport(provider), follow_redirects=False)
        return factory(**kwargs)

    monkeypatch.setattr(module, "AsyncOpenAI", client)
    with client_for(config) as client:
        endpoint = "/api/settings/model/list"
        response = client.post(endpoint, headers=ORIGIN, json={"base_url": BASE})
        assert response.status_code == 200
        assert response.json() == {"items": ["alpha", "beta"]}
        assert response.headers["cache-control"] == "no-store"
        assert client.post(endpoint, headers=ORIGIN, json={"base_url": "https://other.example/v1"}).status_code == 422
        assert client.post(endpoint + "?profile_id=new", headers=ORIGIN, json={"base_url": BASE}).status_code == 422
        assert not (config.data_dir / "model-settings.json").exists()


def test_unsupported_model_discovery_returns_safe_error(config, monkeypatch):
    import httpx
    import openai
    import server.settings as module

    factory = openai.AsyncOpenAI

    def client(**kwargs):
        transport = httpx.MockTransport(lambda request: httpx.Response(404, json={"error": {"message": KEY}}))
        kwargs["http_client"] = httpx.AsyncClient(transport=transport)
        return factory(**kwargs)

    monkeypatch.setattr(module, "AsyncOpenAI", client)
    with client_for(config) as client:
        response = client.post("/api/settings/model/list", headers=ORIGIN, json={"base_url": BASE})
        assert response.status_code == 404
        assert KEY not in response.text
        assert "手动填写" in response.json()["error"]["message"]


def test_import_selected_models_is_atomic_and_skips_existing(config, monkeypatch):
    import server.settings as module

    path = "/api/settings/model/import"
    selection = {"base_url": BASE, "model_ids": ["original", "beta", "gamma", "beta"]}
    with client_for(config) as client:
        response = client.post(path, headers=ORIGIN, json=selection)
        assert response.status_code == 200
        assert [item["model_id"] for item in response.json()["items"]] == ["beta", "gamma"]
        assert KEY not in response.text
        assert client.post(path, headers=ORIGIN, json=selection).json()["items"] == []
        assert client.post(path + "?profile_id=new", headers=ORIGIN, json=selection).status_code == 422

        monkeypatch.setattr(module, "MAX_CHAT_MODELS", 3)
        too_many = {"base_url": BASE, "model_ids": ["delta", "epsilon"]}
        assert client.post(path, headers=ORIGIN, json=too_many).status_code == 422

        def write_failure(*args):
            raise OSError("simulated write failure")

        monkeypatch.setattr(module, "write_settings", write_failure)
        assert client.post(path, headers=ORIGIN, json={
            **too_many, "model_ids": ["delta"],
        }).status_code == 503
        assert [item["model_id"] for item in client.get("/api/settings").json()["models"]] == ["beta", "gamma"]

    with client_for(config) as client:
        settings = client.get("/api/settings").json()
        assert settings["model"]["model_id"] == "original"
        assert [item["model_id"] for item in settings["models"]] == ["beta", "gamma"]


def test_scene_routing_persists_and_protects_selected_models(config):
    from starlette.requests import Request
    from server.settings import resolve_chat_model, resolve_global_model

    app = create_app(config)
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        profile = client.post("/api/settings/models", headers=ORIGIN,
                              json=fields(model_id="scene", api_key=KEY)).json()["id"]
        selection = {"global_profile": profile, "assistant_profile": "global"}
        assert client.put("/api/settings/routing", headers=ORIGIN, json=selection).status_code == 200
        request = Request({"type": "http", "app": app})
        assert resolve_global_model(request).model_id == "scene"
        assert resolve_chat_model(request, None).model_id == "scene"
        assert resolve_chat_model(request, "default").model_id == "original"
        assert client.delete(f"/api/settings/models/{profile}", headers=ORIGIN).status_code == 409
        assert client.delete("/api/settings/models/default", headers=ORIGIN).status_code == 409
        assert client.put("/api/settings/routing", headers=ORIGIN,
                          json={"global_profile": "missing", "assistant_profile": "global"}).status_code == 422
        assert client.get("/api/settings").json()["routing"] == selection
    with client_for(config) as client:
        assert client.get("/api/settings").json()["routing"] == selection
        assert client.put("/api/settings/routing", headers=ORIGIN,
                          json={"global_profile": "default", "assistant_profile": "global"}).status_code == 200
        assert client.delete(f"/api/settings/models/{profile}", headers=ORIGIN).status_code == 200
    with client_for(config) as client:
        assert client.get("/api/settings").json()["models"] == []


def test_workspace_backup_contains_consistent_database_and_snapshots(config):
    import io
    import sqlite3
    import zipfile

    app = create_app(config)
    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        client.put("/api/settings/model", headers=ORIGIN, json=fields())
        resumes = config.data_dir / "resumes"
        resumes.mkdir(exist_ok=True)
        (resumes / "sample.md").write_text("snapshot")
        (resumes / "alias.md").symlink_to(config.source_dir / "private.md")
        result = client.post("/api/settings/workspace/backup", headers=ORIGIN)
        assert result.status_code == 200
        assert "attachment" in result.headers["content-disposition"]
        with zipfile.ZipFile(io.BytesIO(result.content)) as archive:
            assert archive.read("resumes/sample.md") == b"snapshot"
            assert "resumes/alias.md" not in archive.namelist()
            assert json.loads(archive.read("model-settings.json"))["api_key"] == KEY
            database = config.data_dir / "check.sqlite3"
            database.write_bytes(archive.read("mini-paw.sqlite3"))
            with sqlite3.connect(database) as connection:
                assert connection.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        app.state.generation_busy = True
        assert client.post("/api/settings/workspace/backup", headers=ORIGIN).status_code == 409


def test_open_workspace_only_allows_configured_paths(config, monkeypatch):
    calls = []
    monkeypatch.setattr("subprocess.run", lambda args, **kwargs: calls.append(args))
    with client_for(config) as client:
        assert client.post("/api/settings/workspace/open", headers=ORIGIN,
                           json={"directory": "/tmp"}).status_code == 422
        assert client.post("/api/settings/workspace/open", headers=ORIGIN,
                           json={"directory": "source"}).status_code == 200
        assert calls == [["open", str(config.source_dir)]]


def test_routed_generation_uses_scene_models_and_task_keeps_planning_profile(config):
    app = create_app(config)
    called = []
    async def model_stream(settings, messages, effort):
        called.append(settings.model_id)
        if "规划" in messages[0]["content"] or "JSON" in messages[0]["content"]:
            yield '[{"title":"总结","description":"生成总结"}]'
        else:
            yield "测试结果"

    with TestClient(app, base_url="http://127.0.0.1:8000") as client:
        profile = client.post("/api/settings/models", headers=ORIGIN,
                              json=fields(model_id="scene", api_key=KEY)).json()["id"]
        client.put("/api/settings/routing", headers=ORIGIN,
                   json={"global_profile": profile, "assistant_profile": "default"})
        app.state.model_stream = model_stream
        (config.source_dir / "note.md").write_text("test")
        response = client.post("/api/briefs/stream", headers=ORIGIN,
                               json={"topic":"测试", "sources":[{"source_id":"S1","name":"note.md","text":"test"}]})
        assert response.status_code == 200
        assert called[-1] == "scene"
        session = client.post("/api/chat/sessions", headers=ORIGIN, json={"title":"test"}).json()["id"]
        response = client.post(f"/api/chat/sessions/{session}/stream", headers=ORIGIN,
                               json={"request_id":"scene-chat","text":"hello","sources":[]})
        assert response.status_code == 200
        assert called[-1] == "original"
        response = client.post("/api/tasks/plan/stream", headers=ORIGIN,
                               json={"request_id":"scene-task","goal":"总结资料"})
        assert response.status_code == 200
        task = client.get("/api/tasks").json()["items"][0]
        assert client.get(f"/api/tasks/{task['id']}").json()["model_profile_id"] == "default"
        client.put("/api/settings/routing", headers=ORIGIN,
                   json={"global_profile": profile, "assistant_profile": profile})
        response = client.post(f"/api/tasks/{task['id']}/run/stream", headers=ORIGIN,
                               json={"sources":[{"source_id":"S1","name":"note.md","text":"test"}]})
        assert response.status_code == 200
        assert called[-1] == "original"
