import json

import httpx
import pytest
from fastapi import HTTPException
from openai import AsyncOpenAI

from server.config import Settings
from server.models import client as adapter
from server.models.reasoning import with_reasoning


@pytest.mark.parametrize("effort,expected", [
    ("off", {"thinking": {"type": "disabled"}}),
    ("high", {"thinking": {"type": "enabled"}, "reasoning_effort": "high"}),
    ("low", {"thinking": {"type": "enabled"}, "reasoning_effort": "low"}),
    ("default", {}),
])
def test_reasoning_reaches_provider_payload(tmp_path, monkeypatch, effort, expected):
    import asyncio

    settings = with_reasoning(Settings(source_dir=tmp_path, data_dir=tmp_path,
                                       model_base_url="https://api.example.com/v1", model_id="test",
                                       model_api_key="test", model_supports_reasoning=True), effort)
    seen = []

    def handler(request):
        seen.append(json.loads(request.content))
        return httpx.Response(200, headers={"content-type": "text/event-stream"}, content=(
            'data: {"id":"1","object":"chat.completion.chunk","created":1,"model":"test",'
            '"choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\n'
            'data: [DONE]\n\n'))

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            monkeypatch.setattr(adapter, "AsyncOpenAI", lambda **kwargs: AsyncOpenAI(http_client=http, **kwargs))
            assert "".join([text async for text in adapter.stream_model(
                settings, [{"role": "user", "content": "hello"}], effort)]) == "ok"
    asyncio.run(run())
    assert {key: seen[0][key] for key in ("thinking", "reasoning_effort") if key in seen[0]} == expected


def test_reasoning_flag_gates_efforts(tmp_path):
    enabled = Settings(source_dir=tmp_path, data_dir=tmp_path, model_base_url="https://api.example.com/v1",
                       model_id="test", model_api_key="test", model_supports_reasoning=True)
    for effort in ("default", "off", "low", "high", "max"):
        assert with_reasoning(enabled, effort) is enabled
    legacy = Settings(source_dir=tmp_path, data_dir=tmp_path,
                      model_base_url="https://api.example.com/v1", model_id="test", model_api_key="test")
    assert with_reasoning(legacy, "default") is legacy
    for effort in ("high", "off"):
        with pytest.raises(HTTPException, match="该模型尚未支持思考模式"):
            with_reasoning(legacy, effort)


def test_chat_and_agent_apply_selected_effort_and_agent_keeps_it(tmp_path):
    from fastapi.testclient import TestClient
    from server.app import create_app
    from server.chat.repository import create_session

    source = tmp_path / "source"
    source.mkdir()
    settings = Settings(source_dir=source, data_dir=tmp_path / "data",
                        model_base_url="https://api.example.com", model_id="deepseek-flash", model_api_key="test",
                        model_supports_reasoning=True)
    seen = []

    async def model(config, messages, effort):
        seen.append(effort)
        yield '[{"title":"核对","description":"核对资料"}]' if len(seen) == 2 else "已核对"

    with TestClient(create_app(settings), base_url="http://127.0.0.1:8000",
                    headers={"Origin": "http://127.0.0.1:8000"}) as client:
        client.app.state.model_stream = model
        session = create_session(client.app.state.db_path)
        assert client.post(f"/api/chat/sessions/{session['id']}/stream", json={
            "request_id": "chat", "text": "问候", "reasoning_effort": "off",
        }).status_code == 200
        assert client.post("/api/tasks/plan/stream", json={
            "request_id": "plan", "goal": "核对", "reasoning_effort": "max",
        }).status_code == 200
        task = client.get("/api/tasks").json()["items"][0]
        assert task["reasoning_effort"] == "max"
        assert client.post(f"/api/tasks/{task['id']}/run/stream", json={
            "sources": [{"source_id": "S1", "name": "资料.md", "text": "确认文字"}],
        }).status_code == 200
        assert seen == ["off", "max", "max"]
