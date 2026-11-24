import asyncio
import json
import sqlite3
from contextlib import AsyncExitStack, closing
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from server.app import create_app
from server.chat import repository as chat_repo
from server.config import Settings
from server.storage.db import connect, migrate
from server.tasks import repository as repo
from server.tasks.repository import list_tasks

ORIGIN = "http://127.0.0.1:8000"
PLAN_PATH = "/api/tasks/plan/stream"
PLAN_JSON = json.dumps([{"title": "提炼要点", "description": "从材料中归纳核心事实。"},
                        {"title": "整理行动清单", "description": "给出可执行的下一步。"}], ensure_ascii=False)
PLAN_BODY = {"request_id": "req-1", "goal": "把周报整理成行动清单"}
STEP = {"index": 1, "title": "标题", "description": "描述"}


def prepare(tmp_path):
    root = tmp_path / "source"; root.mkdir()
    (tmp_path / "data").mkdir()
    settings = Settings(source_dir=root, data_dir=tmp_path / "data",
                        model_base_url="https://model.example/v1", model_id="test-model", model_api_key="secret")
    db = settings.data_dir / "mini-paw.sqlite3"
    migrate(db)
    return settings, db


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

    async def json(self):
        """读取被拒绝请求的 JSON 响应体。"""
        while True:
            message = await asyncio.wait_for(self.outgoing.get(), 2)
            self.pending += message.get("body", b"").decode()
            if not message.get("more_body", False):
                return json.loads(self.pending)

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


def test_upgrade_from_v4_preserves_existing_data(tmp_path):
    path = tmp_path / "mini-paw.sqlite3"
    old = ("old", "topic", "completed", "[]", "test", "historic body", None, "2026-11-22", "2026-11-23")
    with sqlite3.connect(path) as connection:
        for name in ("001_briefs", "002_careers", "003_chat", "004_prompts"):
            connection.executescript(Path(f"server/storage/migrations/{name}.sql").read_text())
        connection.execute("PRAGMA user_version=4")
        connection.execute(
            "INSERT INTO brief_runs (id,topic,status,sources,model_id,result_markdown,error_code,created_at,finished_at) "
            "VALUES (?,?,?,?,?,?,?,?,?)", old,
        )
    migrate(path)
    migrate(path)  # 幂等
    with closing(connect(path)) as connection:
        assert connection.execute("PRAGMA user_version").fetchone()[0] == 5
        assert tuple(connection.execute("SELECT * FROM brief_runs").fetchone()) == old
        tables = {row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    assert {"tasks", "task_steps"} <= tables


def test_plan_stream_persists_awaiting_task(tmp_path):
    settings, db = prepare(tmp_path)
    half = len(PLAN_JSON) // 2

    async def scenario():
        seen = []
        async def fake(config, messages):
            seen.append(list(messages))
            yield PLAN_JSON[:half]
            yield PLAN_JSON[half:]
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = fake
            async with StreamConnection(app, PLAN_BODY, PLAN_PATH) as stream:
                assert stream.status == 200
                started, data = await stream.event()
                assert started == "started"
                assert await stream.event() == ("delta", {"text": PLAN_JSON[:half]})
                assert await stream.event() == ("delta", {"text": PLAN_JSON[half:]})
                assert await stream.event() == ("completed", {"id": data["id"]})
            task = repo.get_task(db, data["id"])
        assert len(seen) == 1
        assert [message["role"] for message in seen[0]] == ["system", "user"]
        assert seen[0][1] == {"role": "user", "content": PLAN_BODY["goal"]}
        assert "source" not in json.dumps(seen[0], ensure_ascii=False)
        assert task["status"] == "awaiting_confirmation"
        assert task["model_id"] == "test-model"
        assert [(step["step_index"], step["title"]) for step in task["steps"]] == [(1, "提炼要点"), (2, "整理行动清单")]
        assert task["steps"][1]["description"] == "给出可执行的下一步。"
        assert all(step["status"] == "pending" for step in task["steps"])
    asyncio.run(scenario())


def test_plan_ignores_fenced_json(tmp_path):
    settings, db = prepare(tmp_path)

    async def scenario():
        async def fake(config, messages):
            yield f"```json\n{PLAN_JSON}\n```"
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = fake
            async with StreamConnection(app, PLAN_BODY, PLAN_PATH) as stream:
                assert stream.status == 200
                data = await drain(stream)
            task = repo.get_task(db, data["id"])
        assert task["status"] == "awaiting_confirmation"
        assert [step["title"] for step in task["steps"]] == ["提炼要点", "整理行动清单"]
    asyncio.run(scenario())


@pytest.mark.parametrize("output", [
    "[]",
    json.dumps([{"title": f"步骤{i}", "description": "描述"} for i in range(4)]),
    json.dumps([{"description": "缺标题"}]),
    json.dumps([{"title": "  ", "description": "描述"}]),
    json.dumps([{"title": "标题", "description": "描" * 2001}]),
    "not json",
    json.dumps({"steps": []}),
])
def test_plan_invalid_rejected(tmp_path, output):
    settings, db = prepare(tmp_path)

    async def scenario():
        async def fake(config, messages):
            yield output
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = fake
            async with StreamConnection(app, PLAN_BODY, PLAN_PATH) as stream:
                assert stream.status == 200
                _, data = await stream.event()
                event, payload = await stream.event()
                while event != "error":
                    event, payload = await stream.event()
                assert payload["id"] == data["id"] and payload["code"] == "plan_invalid"
                task = repo.get_task(db, data["id"])
            assert task["status"] == "failed" and task["error_code"] == "plan_invalid"
            assert task["steps"] == []
            async with StreamConnection(app, PLAN_BODY | {"request_id": "req-2"}, PLAN_PATH) as retry:
                assert retry.status == 200
    asyncio.run(scenario())


def test_duplicate_request_id_returns_existing_task(tmp_path):
    settings, db = prepare(tmp_path)
    calls = []
    async def fake(config, messages):
        calls.append(messages)
        yield PLAN_JSON
    app = create_app(settings)
    with TestClient(app, base_url=ORIGIN) as client:
        app.state.model_stream = fake
        first = client.post(PLAN_PATH, json=PLAN_BODY, headers={"Origin": ORIGIN})
        assert first.status_code == 200 and "event: completed" in first.text
        existing = repo.get_task_by_request(db, "req-1")
        assert existing["status"] == "awaiting_confirmation"
        second = client.post(PLAN_PATH, json=PLAN_BODY, headers={"Origin": ORIGIN})
        assert second.status_code == 409
        assert second.json()["error"]["code"] == "request_exists"
        assert second.json()["task_id"] == existing["id"]
        assert len(calls) == 1


@pytest.mark.parametrize("change, unconfigured, chat_busy, status, code", [
    ({"goal": " "}, False, False, 422, "invalid_request"),
    ({"goal": "x" * 4001}, False, False, 422, "invalid_request"),
    ({"model_profile_id": "missing"}, False, False, 422, "http_422"),
    ({}, True, False, 503, "model_not_configured"),
    ({}, False, True, 409, "generation_busy"),
])
def test_plan_preconditions(tmp_path, change, unconfigured, chat_busy, status, code):
    settings, db = prepare(tmp_path)
    if unconfigured:
        settings = settings.model_copy(update={"model_api_key": None})

    async def scenario():
        async def forbidden(*args):
            pytest.fail("Rejected request reached model")
            yield ""
        async def chatting(config, messages):
            yield "回答中"
            await asyncio.Event().wait()
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = chatting if chat_busy else forbidden
            async with AsyncExitStack() as stack:
                if chat_busy:
                    chat_path = f"/api/chat/sessions/{chat_repo.create_session(db)['id']}/stream"
                    chat = await stack.enter_async_context(
                        StreamConnection(app, {"request_id": "chat-1", "text": "你好"}, chat_path))
                    assert chat.status == 200
                    await chat.event()
                    assert await chat.event() == ("delta", {"text": "回答中"})
                stream = await stack.enter_async_context(StreamConnection(app, PLAN_BODY | change, PLAN_PATH))
                assert stream.status == status
                assert (await stream.json())["error"]["code"] == code
        assert list_tasks(db) == []
    asyncio.run(scenario())


def test_plan_stream_disconnect_marks_cancelled_and_releases_slot(tmp_path):
    settings, db = prepare(tmp_path)

    async def scenario():
        closed = asyncio.Event()
        async def fake(config, messages):
            try:
                yield PLAN_JSON[:10]
                await asyncio.Event().wait()
            finally:
                closed.set()
        app = create_app(settings)
        async with app.router.lifespan_context(app):
            app.state.model_stream = fake
            async with StreamConnection(app, PLAN_BODY, PLAN_PATH) as stream:
                assert stream.status == 200
                _, data = await stream.event()
                await stream.event()
                await stream.disconnect()
                assert closed.is_set()
                task = repo.get_task(db, data["id"])
            assert task["status"] == "cancelled" and task["steps"] == []
            async with StreamConnection(app, PLAN_BODY | {"request_id": "req-2"}, PLAN_PATH) as retry:
                assert retry.status == 200
                await retry.event()
    asyncio.run(scenario())


def test_unknown_task_is_404_and_list_excludes_steps(tmp_path):
    settings, db = prepare(tmp_path)
    created = {"task0": "2026-01-01", "task1": "2026-01-03", "task2": "2026-01-02"}
    with TestClient(create_app(settings), base_url=ORIGIN) as client:
        for task_id, timestamp in created.items():
            repo.create_task(db, task_id, f"req-{task_id}", "目标", "test-model")
            with closing(connect(db)) as connection, connection:
                connection.execute("UPDATE tasks SET created_at=? WHERE id=?", (timestamp, task_id))
        repo.save_plan(db, "task1", [STEP])
        assert client.get("/api/tasks/nope").status_code == 404
        items = client.get("/api/tasks").json()["items"]
        assert client.get(f"/api/tasks/task1").json()["steps"][0]["title"] == STEP["title"]
    assert [item["id"] for item in items] == ["task1", "task2", "task0"]
    assert all("steps" not in item for item in items)


def test_startup_marks_interrupted(tmp_path):
    settings, db = prepare(tmp_path)
    for task_id in ("planning", "running", "review"):
        repo.create_task(db, task_id, f"req-{task_id}", "目标", "test-model")
    for task_id in ("running", "review"):
        repo.save_plan(db, task_id, [STEP])
    assert repo.start_run(db, "running", ["note.md"]) == "started"
    with TestClient(create_app(settings), base_url=ORIGIN):
        pass
    assert {task["id"]: (task["status"], task["error_code"]) for task in repo.list_tasks(db)} == {
        "planning": ("failed", "interrupted"), "running": ("failed", "interrupted"),
        "review": ("awaiting_confirmation", None),
    }
    running = repo.get_task(db, "running")
    assert [step["title"] for step in running["steps"]] == ["标题"] and running["source_names"] == ["note.md"]
