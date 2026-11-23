import json
import os
import stat
from pathlib import Path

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
        assert response.json()["model"] == {"base_url": BASE, "model_id": "original", "key_configured": True}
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
    async def model(settings, messages):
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
