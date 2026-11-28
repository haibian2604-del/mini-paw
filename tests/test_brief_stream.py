import asyncio
import json
from contextlib import closing

import pytest
from fastapi.testclient import TestClient

from server.app import create_app
from server.config import Settings
from server.storage.db import connect

ORIGIN = "http://127.0.0.1:8000"


@pytest.fixture
def settings(tmp_path):
    root = tmp_path / "source"
    root.mkdir()
    (root / "private.md").write_text("ORIGINAL NEVER SENT", encoding="utf-8")
    return Settings(source_dir=root, data_dir=tmp_path / "data",
                    model_base_url="https://model.example/v1", model_id="test-model", model_api_key="secret")


def payload():
    return {"topic": "Summary", "sources": [{"source_id": "S2", "name": "private.md", "text": "CONFIRMED"}]}


class StreamConnection:
    def __init__(self, app, body, path="/api/briefs/stream"):
        self.app = app
        self.path = path
        self.body = body
        self.incoming = asyncio.Queue()
        self.outgoing = asyncio.Queue()
        self.pending = ""

    async def __aenter__(self):
        data = json.dumps(self.body).encode()
        await self.incoming.put({"type": "http.request", "body": data})
        scope = {
            "type": "http", "asgi": {"version": "3.0", "spec_version": "2.0"},
            "http_version": "1.1", "method": "POST", "scheme": "http", "path": self.path,
            "raw_path": self.path.encode(), "query_string": b"",
            "headers": [(b"host", b"127.0.0.1:8000"), (b"origin", ORIGIN.encode()),
                        (b"content-type", b"application/json")],
            "server": ("127.0.0.1", 8000), "client": ("127.0.0.1", 12345),
        }
        self.task = asyncio.create_task(self.app(scope, self.incoming.get, self.outgoing.put))
        response = await asyncio.wait_for(self.outgoing.get(), 2)
        assert response["type"] == "http.response.start"
        self.status = response["status"]
        return self

    async def event(self):
        while "\n\n" not in self.pending:
            message = await asyncio.wait_for(self.outgoing.get(), 2)
            self.pending += message.get("body", b"").decode()
        frame, self.pending = self.pending.split("\n\n", 1)
        lines = frame.splitlines()
        return lines[0].removeprefix("event: "), json.loads(lines[1].removeprefix("data: "))

    async def disconnect(self):
        await self.incoming.put({"type": "http.disconnect"})
        await asyncio.wait_for(self.task, 2)

    async def __aexit__(self, *args):
        if not self.task.done():
            await self.disconnect()
        await self.task


def test_model_receives_only_confirmed_payload(settings):
    seen = []
    async def fake(config, messages, effort):
        seen.extend(messages)
        yield "Result [S2]"

    app = create_app(settings)
    with TestClient(app, base_url=ORIGIN) as client:
        app.state.model_stream = fake
        response = client.post("/api/briefs/stream", json=payload(), headers={"Origin": ORIGIN})
        assert response.status_code == 200
        assert "completed" in response.text
        sent = json.dumps(seen)
        assert "CONFIRMED" in sent and "Summary" in sent and "S2" in sent
        for forbidden in ("private.md", "ORIGINAL NEVER SENT", str(settings.source_dir), "secret"):
            assert forbidden not in sent
        with closing(connect(app.state.db_path)) as connection:
            row = connection.execute("SELECT * FROM brief_runs").fetchone()
            assert row["status"] == "completed"
            assert "[S2] private.md" in row["result_markdown"]
            assert json.loads(row["sources"]) == [
                {"source_id": "S2", "name": "private.md", "format": "md", "excerpt": "CONFIRMED"}
            ]
            assert "ORIGINAL NEVER SENT" not in row["sources"]
        listing = client.get("/api/briefs").json()["items"][0]
        assert listing["summary"].startswith("Result [S2]")
        assert "excerpt" not in listing["sources"][0]
        assert client.get(f"/api/briefs/{listing['id']}").json()["sources"][0]["excerpt"] == "CONFIRMED"


@pytest.mark.parametrize("change", [
    {"topic": " "}, {"topic": "x" * 201}, {"sources": []},
    {"sources": [{"source_id": "S2", "name": "fake.md", "text": "X"}]},
    {"sources": [{"source_id": "S5", "name": "private.md", "text": "X"}]},
    {"sources": [{"source_id": "S1", "name": "private.md", "text": ""}]},
    {"sources": [{"source_id": "S1", "name": "private.md", "text": " "}]},
    {"sources": [{"source_id": "S1", "name": "private.md", "text": "x" * 4001}]},
    {"sources": payload()["sources"] * 2},
])
def test_invalid_input_never_calls_model(settings, change):
    async def forbidden(*args):
        pytest.fail("Invalid input reached model")
        yield ""
    app = create_app(settings)
    with TestClient(app, base_url=ORIGIN) as client:
        app.state.model_stream = forbidden
        response = client.post("/api/briefs/stream", json=payload() | change, headers={"Origin": ORIGIN})
        assert response.status_code == 422
        with closing(connect(app.state.db_path)) as connection:
            assert connection.execute("SELECT count(*) FROM brief_runs").fetchone()[0] == 0


def test_missing_model_config_does_not_create_run(settings):
    app = create_app(settings.model_copy(update={"model_api_key": None}))
    with TestClient(app, base_url=ORIGIN) as client:
        response = client.post("/api/briefs/stream", json=payload(), headers={"Origin": ORIGIN})
        assert response.status_code == 503
        assert response.json()["error"]["code"] == "model_not_configured"
        with closing(connect(app.state.db_path)) as connection:
            assert connection.execute("SELECT count(*) FROM brief_runs").fetchone()[0] == 0


def test_stream_delta_completion_and_concurrent_rejection(settings):
    from server.briefs.repository import get_run
    async def scenario():
        released = asyncio.Event()
        async def fake(*args):
            yield "First"
            await released.wait()
            yield " Last"
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = fake
            async with StreamConnection(app, payload()) as first:
                assert first.status == 200
                started, data = await first.event()
                assert started == "started"
                assert await first.event() == ("delta", {"text": "First"})
                async with StreamConnection(app, payload()) as second:
                    assert second.status == 409
                assert get_run(app.state.db_path, data["id"])["status"] == "running"
                released.set()
                assert await first.event() == ("delta", {"text": " Last"})
                assert await first.event() == ("completed", {"id": data["id"]})
                run = get_run(app.state.db_path, data["id"])
                assert run["status"] == "completed"
                assert run["result_markdown"].startswith("First Last")
                assert "[S2] private.md" in run["result_markdown"]
    asyncio.run(scenario())


def test_disconnect_closes_model_and_releases_slot(settings):
    from server.briefs.repository import get_run
    async def scenario():
        closed = asyncio.Event()
        async def fake(*args):
            try:
                yield "First"
                await asyncio.Event().wait()
            finally:
                closed.set()
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = fake
            async with StreamConnection(app, payload()) as stream:
                _, data = await stream.event()
                await stream.event()
                await stream.disconnect()
                assert closed.is_set()
                assert get_run(app.state.db_path, data["id"])["status"] == "cancelled"
            async with StreamConnection(app, payload()) as retry:
                assert retry.status == 200
                await retry.event()
    asyncio.run(scenario())


@pytest.mark.parametrize("mode,code", [
    ("error", "model_failed"), ("timeout", "model_timeout"),
    ("oversize", "output_too_large"), ("empty", "empty_output"), ("sdk_timeout", "model_timeout"),
])
def test_model_errors_and_limits_release_slot(settings, monkeypatch, mode, code):
    from server.briefs import service
    from server.briefs.repository import get_run
    monkeypatch.setattr(service, "MODEL_TIMEOUT", 0.05)
    async def scenario():
        async def fake(*args):
            if mode == "timeout":
                await asyncio.Event().wait()
            if mode == "sdk_timeout":
                import httpx2
                from openai import APITimeoutError
                raise APITimeoutError(request=httpx2.Request("POST", "https://model.example/v1"))
            if mode == "error":
                raise RuntimeError("SECRET FAILURE")
            if mode == "oversize":
                yield "x" * 32001
            if mode == "empty":
                yield " "
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = fake
            async with StreamConnection(app, payload()) as stream:
                _, data = await stream.event()
                event, failure = await stream.event()
                if event == "delta":
                    event, failure = await stream.event()
                assert event == "error" and failure["code"] == code
                assert "SECRET" not in failure["message"]
                assert get_run(app.state.db_path, data["id"])["status"] == "failed"
            async with StreamConnection(app, payload()) as retry:
                assert retry.status == 200
                await retry.event()
    asyncio.run(scenario())


def test_restart_marks_interrupted_runs_failed(settings):
    from server.briefs.repository import create_run, finish_run, get_run
    app = create_app(settings)
    with TestClient(app, base_url=ORIGIN):
        create_run(app.state.db_path, "unfinished", "topic", [], "test")
        create_run(app.state.db_path, "finished", "topic", [], "test")
        finish_run(app.state.db_path, "finished", "completed", result_markdown="keep")
        finish_run(app.state.db_path, "finished", "cancelled")
    with TestClient(create_app(settings), base_url=ORIGIN):
        assert get_run(app.state.db_path, "unfinished")["error_code"] == "interrupted"
        assert get_run(app.state.db_path, "finished")["result_markdown"] == "keep"
        assert get_run(app.state.db_path, "finished")["status"] == "completed"


def test_model_adapter_stream_and_close(settings, monkeypatch):
    import httpx2
    from openai import AsyncOpenAI
    from server.models import client as adapter

    async def scenario():
        seen = []
        async def respond(request):
            seen.append(json.loads(request.content))
            return httpx2.Response(200, headers={"content-type": "text/event-stream"}, content=(
                'data: {"id":"t","object":"chat.completion.chunk","created":1,"model":"test","choices":[{"index":0,"delta":{"content":"正文"},"finish_reason":null}]}\n\n'
                'data: {"id":"t","object":"chat.completion.chunk","created":1,"model":"test","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\n'
                'data: [DONE]\n\n'
            ).encode())
        transport = httpx2.MockTransport(respond)
        http = httpx2.AsyncClient(transport=transport)
        monkeypatch.setattr(adapter, "AsyncOpenAI", lambda **kwargs: AsyncOpenAI(http_client=http, **kwargs))
        text = "".join([delta async for delta in adapter.stream_model(settings, [{"role": "user", "content": "confirmed"}])])
        assert text == "正文"
        assert seen[0]["stream"] is True and seen[0]["model"] == "test-model"
        assert http.is_closed
    asyncio.run(scenario())


def test_model_adapter_rejects_premature_eof(settings, monkeypatch):
    import httpx2
    from openai import AsyncOpenAI
    from server.models import client as adapter

    async def scenario():
        async def respond(request):
            return httpx2.Response(200, headers={"content-type": "text/event-stream"}, content=(
                'data: {"id":"t","object":"chat.completion.chunk","created":1,"model":"test","choices":[{"index":0,"delta":{"content":"TRUNCATED"},"finish_reason":null}]}\n\n'
            ).encode())
        http = httpx2.AsyncClient(transport=httpx2.MockTransport(respond))
        monkeypatch.setattr(adapter, "AsyncOpenAI", lambda **kwargs: AsyncOpenAI(http_client=http, **kwargs))
        with pytest.raises(ValueError, match="incomplete"):
            async for _ in adapter.stream_model(settings, [{"role": "user", "content": "confirmed"}]):
                pass
        assert http.is_closed
    asyncio.run(scenario())
