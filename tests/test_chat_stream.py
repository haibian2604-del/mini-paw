import asyncio
import json
from contextlib import closing

import pytest
from fastapi.testclient import TestClient

from server.app import create_app
from server.briefs.service import GenerationError
from server.chat import repository as repo
from server.config import Settings
from server.storage.db import connect, migrate

ORIGIN = "http://127.0.0.1:8000"


def make_settings(tmp_path):
    (tmp_path / "source").mkdir()
    (tmp_path / "data").mkdir()
    return Settings(source_dir=tmp_path / "source", data_dir=tmp_path / "data",
                    model_base_url="https://model.example/v1", model_id="test-model", model_api_key="secret")


def payload(request_id="req-1", text="第一问", sources=None):
    body = {"request_id": request_id, "text": text}
    if sources is not None:
        body["sources"] = sources
    return body


def prepare(tmp_path):
    """预建会话：migrate + create_session，均不走 HTTP。"""
    settings = make_settings(tmp_path)
    db = settings.data_dir / "mini-paw.sqlite3"
    migrate(db)
    session = repo.create_session(db)
    path = f"/api/chat/sessions/{session['id']}/stream"
    return settings, db, session["id"], path


class StreamConnection:
    def __init__(self, app, body, path):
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


async def drain(stream):
    event, data = await stream.event()
    while event != "completed":
        event, data = await stream.event()
    return data


def test_second_turn_receives_prior_pair(tmp_path):
    settings, db, session_id, path = prepare(tmp_path)

    async def scenario():
        seen = []
        async def fake(config, messages, effort):
            seen.append(list(messages))
            yield "第一答"
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = fake
            async with StreamConnection(app, payload(), path) as first:
                assert first.status == 200
                started, data = await first.event()
                assert started == "started"
                assert await first.event() == ("delta", {"text": "第一答"})
                assert await first.event() == ("completed", {"id": data["id"]})
            assert repo.get_turn(db, data["id"])["status"] == "completed"
            async with StreamConnection(app, payload(request_id="req-2", text="第二问"), path) as second:
                assert second.status == 200
                await drain(second)
        assert len(seen) == 2
        messages = seen[1]
        assert messages[0]["role"] == "system"
        assert {"role": "user", "content": "第一问"} in messages
        assert {"role": "assistant", "content": "第一答"} in messages
        assert messages[-1] == {"role": "user", "content": "第二问"}
        completed = [t for t in repo.get_session(db, session_id)["turns"] if t["status"] == "completed"]
        assert [t["user_text"] for t in completed] == ["第一问", "第二问"]
    asyncio.run(scenario())


def test_context_window_keeps_last_ten_turns(tmp_path):
    settings, db, session_id, path = prepare(tmp_path)
    for i in range(11):
        turn = repo.create_turn(db, session_id, f"req-{i}", f"旧问{i}", "test-model", [])
        repo.finish_turn(db, turn["id"], "completed", assistant_text=f"旧答{i}")

    async def scenario():
        seen = []
        async def fake(config, messages, effort):
            seen.append(list(messages))
            yield "新答"
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = fake
            async with StreamConnection(app, payload(request_id="req-new", text="新问"), path) as stream:
                assert stream.status == 200
                await drain(stream)
        contents = [m["content"] for m in seen[0]]
        history_users = [m["content"] for m in seen[0] if m["role"] == "user"][:-1]
        assert len(history_users) == 10
        assert "旧问0" not in contents and "旧答0" not in contents
        assert "旧问1" in contents and "旧问10" in contents
        assert contents[-1] == "新问"
    asyncio.run(scenario())


def test_failed_and_cancelled_turns_excluded_from_context(tmp_path):
    settings, db, session_id, path = prepare(tmp_path)
    done = repo.create_turn(db, session_id, "req-ok", "完成问", "test-model", [])
    repo.finish_turn(db, done["id"], "completed", assistant_text="完成答")
    failed = repo.create_turn(db, session_id, "req-bad", "失败问", "test-model", [])
    repo.finish_turn(db, failed["id"], "failed", error_code="model_failed")
    cancelled = repo.create_turn(db, session_id, "req-stop", "取消问", "test-model", [])
    repo.finish_turn(db, cancelled["id"], "cancelled")

    async def scenario():
        seen = []
        async def fake(config, messages, effort):
            seen.append(list(messages))
            yield "回答"
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = fake
            async with StreamConnection(app, payload(request_id="req-new", text="新问"), path) as stream:
                assert stream.status == 200
                await drain(stream)
        contents = [m["content"] for m in seen[0]]
        assert "完成问" in contents and "完成答" in contents
        assert "失败问" not in contents and "取消问" not in contents
    asyncio.run(scenario())


def test_sources_scoped_to_current_turn(tmp_path):
    settings, db, session_id, path = prepare(tmp_path)
    sources = [{"source_id": "S1", "name": "note.md", "text": "CONFIRMED"}]

    async def scenario():
        seen = []
        async def fake(config, messages, effort):
            seen.append(list(messages))
            yield "回答引用 [S1]"
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = fake
            async with StreamConnection(app, payload(sources=sources), path) as first:
                assert first.status == 200
                await drain(first)
            async with StreamConnection(app, payload(request_id="req-2", text="第二问"), path) as second:
                assert second.status == 200
                await drain(second)
        first_messages = seen[0]
        assert "CONFIRMED" in first_messages[-1]["content"]
        assert "仅本轮有效" in first_messages[-1]["content"]
        assert all("CONFIRMED" not in m["content"] for m in first_messages[:-1])
        assert all("CONFIRMED" not in m["content"] for m in seen[1])
        turn = repo.get_turn_by_request(db, session_id, "req-1")
        assert turn["source_names"] == ["note.md"]
        assert turn["assistant_text"] == "回答引用 [S1]"
        with closing(connect(db)) as connection:
            row = connection.execute("SELECT * FROM chat_turns WHERE id=?", (turn["id"],)).fetchone()
            assert row["source_names_json"] == json.dumps(["note.md"], ensure_ascii=False)
            for value in dict(row).values():
                assert "CONFIRMED" not in str(value)
    asyncio.run(scenario())


def test_duplicate_request_id_returns_existing_turn(tmp_path):
    settings, db, session_id, path = prepare(tmp_path)
    calls = []
    async def fake(config, messages, effort):
        calls.append(messages)
        yield "第一答"
    app = create_app(settings)
    with TestClient(app, base_url=ORIGIN) as client:
        app.state.model_stream = fake
        first = client.post(path, json=payload(), headers={"Origin": ORIGIN})
        assert first.status_code == 200
        existing = repo.get_turn_by_request(db, session_id, "req-1")
        second = client.post(path, json=payload(), headers={"Origin": ORIGIN})
        assert second.status_code == 409
        assert second.json()["error"]["code"] == "request_exists"
        assert second.json()["turn_id"] == existing["id"]
        assert len(calls) == 1


def test_generation_error_marks_failed_and_releases_slot(tmp_path):
    settings, db, session_id, path = prepare(tmp_path)

    async def scenario():
        async def fake(config, messages, effort):
            raise GenerationError("model_timeout", "模型响应超时，请重试。")
            yield ""
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = fake
            async with StreamConnection(app, payload(), path) as stream:
                assert stream.status == 200
                _, data = await stream.event()
                event, failure = await stream.event()
                assert event == "error" and failure["code"] == "model_timeout"
                assert repo.get_turn(db, data["id"])["status"] == "failed"
                assert repo.get_turn(db, data["id"])["error_code"] == "model_timeout"
            async with StreamConnection(app, payload(request_id="req-2", text="再问"), path) as retry:
                assert retry.status == 200
                assert (await retry.event())[0] == "started"
                event, failure = await retry.event()
                assert event == "error" and failure["code"] == "model_timeout"
    asyncio.run(scenario())


def test_disconnect_cancels_turn_and_releases_slot(tmp_path):
    settings, db, session_id, path = prepare(tmp_path)

    async def scenario():
        closed = asyncio.Event()
        async def fake(config, messages, effort):
            try:
                yield "第一"
                await asyncio.Event().wait()
            finally:
                closed.set()
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = fake
            async with StreamConnection(app, payload(), path) as stream:
                assert stream.status == 200
                _, data = await stream.event()
                await stream.event()
                await stream.disconnect()
                assert closed.is_set()
                assert repo.get_turn(db, data["id"])["status"] == "cancelled"
            async with StreamConnection(app, payload(request_id="req-2", text="再问"), path) as retry:
                assert retry.status == 200
                await retry.event()
    asyncio.run(scenario())


@pytest.mark.parametrize("change", [
    {"text": " "},
    {"text": "x" * 4001},
    {"request_id": "x" * 101},
    {"sources": [{"source_id": "S1", "name": "a.md", "text": "X"},
                 {"source_id": "S2", "name": "b.md", "text": "X"},
                 {"source_id": "S3", "name": "c.md", "text": "X"},
                 {"source_id": "S4", "name": "d.md", "text": "X"},
                 {"source_id": "S1", "name": "e.md", "text": "X"}]},
    {"sources": [{"source_id": "S1", "name": "a.md", "text": "X"},
                 {"source_id": "S1", "name": "b.md", "text": "X"}]},
    {"sources": [{"source_id": "S1", "name": "a.md", "text": " "}]},
    {"sources": [{"source_id": "S1", "name": "a.md", "text": "x" * 4001}]},
])
def test_invalid_input_never_calls_model(tmp_path, change):
    settings, db, session_id, path = prepare(tmp_path)

    async def forbidden(*args):
        pytest.fail("Invalid input reached model")
        yield ""
    app = create_app(settings)
    with TestClient(app, base_url=ORIGIN) as client:
        app.state.model_stream = forbidden
        response = client.post(path, json=payload() | change, headers={"Origin": ORIGIN})
        assert response.status_code == 422
        with closing(connect(db)) as connection:
            assert connection.execute("SELECT count(*) FROM chat_turns").fetchone()[0] == 0


def test_missing_model_config_does_not_create_turn(tmp_path):
    settings, db, session_id, path = prepare(tmp_path)
    app = create_app(settings.model_copy(update={"model_api_key": None}))
    with TestClient(app, base_url=ORIGIN) as client:
        assert client.post("/api/chat/sessions/nope/stream", json=payload(),
                           headers={"Origin": ORIGIN}).status_code == 404
        response = client.post(path, json=payload(), headers={"Origin": ORIGIN})
        assert response.status_code == 503
        assert response.json()["error"]["code"] == "model_not_configured"
        with closing(connect(db)) as connection:
            assert connection.execute("SELECT count(*) FROM chat_turns").fetchone()[0] == 0


def test_saved_model_selection_survives_restart_and_routes_only_selected_turn(tmp_path):
    settings, db, session_id, path = prepare(tmp_path)
    headers = {"Origin": ORIGIN}
    profile = {"base_url": "https://alternate.example/v1", "model_id": "alternate", "api_key": "alternate-key"}
    with TestClient(create_app(settings), base_url=ORIGIN) as client:
        assert client.post("/api/settings/models", json=profile, headers=headers).status_code == 200
        saved = client.get("/api/settings").json()
        assert saved["model"]["model_id"] == "test-model"
        profile_id = saved["models"][0]["id"]
        assert "alternate-key" not in json.dumps(saved)
        assert client.put(f"/api/settings/models/{profile_id}", headers=headers, json={
            **profile, "base_url": "https://other.example/v1", "api_key": "",
        }).status_code == 422

    app = create_app(settings)
    seen = []

    async def fake_stream(config, messages, effort):
        seen.append((config.model_id, config.model_base_url, config.model_api_key))
        yield "答复"

    with TestClient(app, base_url=ORIGIN) as client:
        app.state.model_stream = fake_stream
        invalid = client.post(path, headers=headers, json={**payload("missing"), "model_profile_id": "missing"})
        assert invalid.status_code == 422
        assert not seen and not repo.get_session(db, session_id)["turns"]
        chosen = client.post(path, headers=headers, json={**payload("alternate"), "model_profile_id": profile_id})
        assert chosen.status_code == 200 and "event: completed" in chosen.text
        default = client.post(path, headers=headers, json=payload("default"))
        assert default.status_code == 200 and "event: completed" in default.text
    assert seen == [("alternate", profile["base_url"], "alternate-key"),
                    ("test-model", settings.model_base_url, settings.model_api_key)]
    assert repo.get_turn_by_request(db, session_id, "alternate")["model_id"] == "alternate"
